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
import type {
  CallToolResult,
  ElicitRequestFormParams,
  ElicitRequestURLParams,
  ElicitResult,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { ElicitRequestSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import {
  BridgeElicitationUnsupportedError,
  BridgeHttpError,
  BridgeJsonRpcError,
  BridgeTimeoutError,
  BridgeToolError,
} from "./errors.js";

const CLIENT_INFO = { name: "google-services-mcp-bridge", version: "1.0.0" } as const;
const DEFAULT_TIMEOUT_MS = 30_000;

/** Forward one elicitation request from Google to the downstream host. */
export type ElicitationHandler = (
  params: ElicitRequestFormParams | ElicitRequestURLParams,
) => Promise<ElicitResult>;

export interface GoogleMcpClientOptions {
  url: string;
  accessToken: string;
  timeoutMs?: number;
  /**
   * Relay Google's elicitation requests to the connected host. When omitted,
   * the client declares no elicitation capability, so Google cannot ask.
   */
  elicit?: ElicitationHandler;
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
  /**
   * Set by the relay when the host cannot render the request. Surfaced in
   * place of Google's follow-on error, which only reports that the call
   * failed. Cleared at the start of every call; concurrent calls on one
   * account and endpoint are rare and would at worst share this message.
   */
  private elicitationFailure: BridgeElicitationUnsupportedError | undefined;

  constructor(private readonly options: GoogleMcpClientOptions) {
    // Declaring form elicitation is honest for the bridge: it always registers
    // the relay below. Whether the downstream host can render the form is a
    // separate check, and failing it produces the actionable error.
    this.client = new Client(
      CLIENT_INFO,
      options.elicit === undefined
        ? { capabilities: {} }
        : { capabilities: { elicitation: { form: {} } } },
    );
    if (options.elicit !== undefined) {
      const elicit = options.elicit;
      this.client.setRequestHandler(ElicitRequestSchema, async (request) => {
        try {
          return await elicit(request.params);
        } catch (error) {
          if (error instanceof BridgeElicitationUnsupportedError) {
            this.elicitationFailure = error;
          }
          throw error;
        }
      });
    }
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
    this.elicitationFailure = undefined;
    let result: CallToolResult;
    try {
      result = (await this.client.callTool({ name, arguments: args }, undefined, {
        timeout: this.timeoutMs,
      })) as CallToolResult;
    } catch (error) {
      if (this.elicitationFailure !== undefined) throw this.elicitationFailure;
      throw normalize(error);
    }
    // Google can finish the call anyway after the relay refused; the refusal
    // remains the actionable cause.
    if (this.elicitationFailure !== undefined) throw this.elicitationFailure;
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
  /** Relayed to every client the pool opens; omitted when the host cannot ask. */
  elicit?: ElicitationHandler;
}

interface PoolEntry {
  client: GoogleMcpClient;
  token: string;
  inFlight: number;
  closeWhenIdle: boolean;
  retired: boolean;
}

interface PendingEntry {
  promise: Promise<PoolEntry>;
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
  private closed = false;

  constructor(private readonly options: BridgeClientPoolOptions) {}

  async callTool(
    accountName: string,
    url: string,
    name: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    return this.withClient(accountName, url, (client) => client.callTool(name, args));
  }

  async closeAll(): Promise<void> {
    // Refuse new work first, then close whatever is left. Without the flag a
    // call that starts during shutdown can install a connection after the last
    // pass and outlive it.
    this.closed = true;
    for (let pass = 0; pass < 10; pass += 1) {
      await Promise.all(
        [...this.pending.values()].map((entry) => entry.promise.catch(() => undefined)),
      );
      const keys = [...this.entries.keys()];
      if (keys.length === 0 && this.pending.size === 0) return;
      for (const key of keys) {
        const entry = this.entries.get(key);
        if (entry === undefined) continue;
        this.entries.delete(key);
        entry.retired = true;
        await entry.client.close();
      }
    }
  }

  private async withClient<T>(
    accountName: string,
    url: string,
    fn: (client: GoogleMcpClient) => Promise<T>,
  ): Promise<T> {
    const token = await this.options.getAccessToken(accountName);
    const key = `${accountName}::${url}`;
    let entry: PoolEntry | undefined;
    try {
      entry = await this.acquire(key, url, token);
      return await this.use(key, entry, fn);
    } catch (error) {
      if (!isAuthFailure(error)) throw error;
      // A connect-time 401 leaves no entry to retire.
      if (entry !== undefined) await this.drop(key, entry);
      // One retry only: a second 401 after a forced refresh is a real problem
      // (wrong client, revoked grant) and belongs to the caller.
      const fresh = await this.options.getAccessToken(accountName, { forceRefresh: true });
      return this.use(key, await this.acquire(key, url, fresh), fn);
    }
  }

  /**
   * Take a reference while the entry is still in hand. Incrementing later
   * would leave a window where another call's 401 drop could retire the client
   * this call is about to use.
   */
  private async acquire(key: string, url: string, token: string): Promise<PoolEntry> {
    for (;;) {
      // Re-checked every pass: a retirement can loop us back here after a
      // shutdown has already started.
      if (this.closed) {
        throw new Error(
          "The bridge connection pool is closed; start a new process to serve again.",
        );
      }
      const entry = await this.entryFor(key, url, token);
      entry.inFlight += 1;
      // A concurrent 401 drop can retire the entry between the await above and
      // this line. Taking the reference then checking it is what closes that
      // window: a retired entry is released and the caller gets a fresh one.
      if (!entry.retired) return entry;
      await this.release(key, entry);
    }
  }

  /** Run one call and close a retired client once its last call finishes. */
  private async use<T>(
    key: string,
    entry: PoolEntry,
    fn: (client: GoogleMcpClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await fn(entry.client);
    } finally {
      await this.release(key, entry);
    }
  }

  private async release(key: string, entry: PoolEntry): Promise<void> {
    entry.inFlight -= 1;
    if (entry.inFlight > 0 || !entry.closeWhenIdle) return;
    // Only remove this entry: a newer client may have replaced it under the
    // same key while this call was running.
    if (this.entries.get(key) === entry) this.entries.delete(key);
    await entry.client.close();
  }

  private async entryFor(key: string, url: string, token: string): Promise<PoolEntry> {
    const existing = this.entries.get(key);
    if (existing !== undefined && existing.token === token && !existing.closeWhenIdle)
      return existing;
    if (existing !== undefined) await this.drop(key, existing);

    const inFlight = this.pending.get(key);
    if (inFlight !== undefined) {
      if (inFlight.token === token) return inFlight.promise;
      // A different token is being connected for this key. Wait for it, then
      // start again, so a caller never receives a client carrying the previous
      // token.
      await inFlight.promise.catch(() => undefined);
      return this.entryFor(key, url, token);
    }

    const created = (async () => {
      if (this.closed) {
        throw new Error(
          "The bridge connection pool is closed; start a new process to serve again.",
        );
      }
      const client = new GoogleMcpClient({
        url,
        accessToken: token,
        timeoutMs: this.options.timeoutMs,
        elicit: this.options.elicit,
      });
      await client.connect();
      const entry: PoolEntry = { client, token, inFlight: 0, closeWhenIdle: false, retired: false };
      this.entries.set(key, entry);
      return entry;
    })();
    this.pending.set(key, { promise: created, token });
    try {
      return await created;
    } finally {
      this.pending.delete(key);
    }
  }

  /** Retire one entry. A newer client under the same key is left alone. */
  private async drop(key: string, expected: PoolEntry): Promise<void> {
    const entry = this.entries.get(key);
    if (entry !== expected) return;
    this.entries.delete(key);
    entry.retired = true;
    // Concurrent calls still hold this client; close it when the last one
    // returns rather than pulling the transport out from under them.
    if (entry.inFlight > 0) {
      entry.closeWhenIdle = true;
      return;
    }
    await entry.client.close();
  }
}
