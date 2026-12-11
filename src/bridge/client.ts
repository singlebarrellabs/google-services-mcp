// Thin wrapper over the MCP SDK's Streamable HTTP client.
//
// Google's endpoints are stateless: every request carries the bearer token and
// no session id. That means a token refresh is enough to rebuild a client, and
// there is no session to resume.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  BridgeHttpError,
  BridgeJsonRpcError,
  BridgeTimeoutError,
  BridgeToolError,
} from "./errors.js";

const CLIENT_INFO = { name: "google-services-mcp-bridge", version: "1.0.0" } as const;
const DEFAULT_TIMEOUT_MS = 30_000;

export interface GoogleMcpClientOptions {
  url: string;
  accessToken: string;
  timeoutMs?: number;
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof McpError) return error.code === ErrorCode.RequestTimeout;
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  const code = (error as { code?: unknown }).code;
  return code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT";
}

function normalize(error: unknown): unknown {
  if (error instanceof StreamableHTTPError && error.code !== undefined) {
    return new BridgeHttpError(error.code, error.message);
  }
  if (
    error instanceof BridgeHttpError ||
    error instanceof BridgeTimeoutError ||
    error instanceof BridgeToolError
  ) {
    return error;
  }
  if (isTimeoutError(error)) return new BridgeTimeoutError();
  if (error instanceof McpError) return new BridgeJsonRpcError(error.code, error.message);
  return error;
}

function extractText(content: unknown): string {
  if (!Array.isArray(content)) return "no content";
  const parts = content
    .map((item) => {
      if (item !== null && typeof item === "object" && "text" in item) {
        const text = (item as { text?: unknown }).text;
        return typeof text === "string" ? text : undefined;
      }
      return undefined;
    })
    .filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join("\n") : "no content";
}

export class GoogleMcpClient {
  private readonly client: Client;
  private readonly timeoutMs: number;

  constructor(private readonly options: GoogleMcpClientOptions) {
    this.client = new Client(CLIENT_INFO, { capabilities: {} });
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async connect(): Promise<void> {
    const transport = new StreamableHTTPClientTransport(new URL(this.options.url), {
      requestInit: { headers: { Authorization: `Bearer ${this.options.accessToken}` } },
    });
    try {
      await this.client.connect(transport);
    } catch (error) {
      throw normalize(error);
    }
  }

  async listTools(): Promise<Tool[]> {
    try {
      const result = await this.client.listTools(undefined, { timeout: this.timeoutMs });
      return result.tools;
    } catch (error) {
      throw normalize(error);
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    let result: CallToolResult;
    try {
      result = (await this.client.callTool({ name, arguments: args }, undefined, {
        timeout: this.timeoutMs,
      })) as CallToolResult;
    } catch (error) {
      throw normalize(error);
    }
    if (result.isError === true) throw new BridgeToolError(extractText(result.content));
    return result;
  }

  async close(): Promise<void> {
    try {
      await this.client.close();
    } catch {
      // Closing an already-failed transport is not an error worth raising.
    }
  }
}

export interface BridgeClientPoolOptions {
  getAccessToken: (accountName: string, options?: { forceRefresh?: boolean }) => Promise<string>;
  timeoutMs?: number;
}

interface PoolEntry {
  client: GoogleMcpClient;
  token: string;
}

interface PendingEntry {
  promise: Promise<GoogleMcpClient>;
  token: string;
}

function isAuthFailure(error: unknown): boolean {
  // Transport 401s are normalized into BridgeHttpError before they reach here.
  // Matching on message text would let an upstream tool error that merely
  // mentions a 401 trigger a token refresh and a second call.
  return error instanceof BridgeHttpError && error.status === 401;
}

export class BridgeClientPool {
  private readonly entries = new Map<string, PoolEntry>();
  private readonly pending = new Map<string, PendingEntry>();

  constructor(private readonly options: BridgeClientPoolOptions) {}

  async listTools(accountName: string, url: string): Promise<Tool[]> {
    return this.withClient(accountName, url, (client) => client.listTools());
  }

  async callTool(
    accountName: string,
    url: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    return this.withClient(accountName, url, (client) => client.callTool(name, args));
  }

  async closeAll(): Promise<void> {
    // Let in-flight connections finish first; otherwise a pending connect can
    // install an entry after the map was cleared and leak the socket.
    await Promise.all(
      [...this.pending.values()].map((entry) => entry.promise.catch(() => undefined)),
    );
    await Promise.all([...this.entries.keys()].map((key) => this.drop(key)));
  }

  private async withClient<T>(
    accountName: string,
    url: string,
    fn: (client: GoogleMcpClient) => Promise<T>,
  ): Promise<T> {
    const token = await this.options.getAccessToken(accountName);
    const key = `${accountName}::${url}`;
    try {
      return await fn(await this.clientFor(key, url, token));
    } catch (error) {
      if (!isAuthFailure(error)) throw error;
      // One retry only: a second 401 after a forced refresh is a real problem
      // (wrong client, revoked grant) and belongs to the caller.
      await this.drop(key);
      const fresh = await this.options.getAccessToken(accountName, { forceRefresh: true });
      return fn(await this.clientFor(key, url, fresh));
    }
  }

  private async clientFor(key: string, url: string, token: string): Promise<GoogleMcpClient> {
    const existing = this.entries.get(key);
    if (existing !== undefined && existing.token === token) return existing.client;
    if (existing !== undefined) await this.drop(key);

    const inFlight = this.pending.get(key);
    if (inFlight !== undefined) {
      if (inFlight.token === token) return inFlight.promise;
      // A different token is being connected for this key. Wait for it, then
      // start again, so a caller never receives a client carrying the previous
      // token.
      await inFlight.promise.catch(() => undefined);
      return this.clientFor(key, url, token);
    }

    const created = (async () => {
      const client = new GoogleMcpClient({
        url,
        accessToken: token,
        timeoutMs: this.options.timeoutMs,
      });
      await client.connect();
      this.entries.set(key, { client, token });
      return client;
    })();
    this.pending.set(key, { promise: created, token });
    try {
      return await created;
    } finally {
      this.pending.delete(key);
    }
  }

  private async drop(key: string): Promise<void> {
    const entry = this.entries.get(key);
    this.entries.delete(key);
    if (entry !== undefined) await entry.client.close();
  }
}
