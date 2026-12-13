// In-process Google MCP stand-in for bridge tests. Speaks real Streamable HTTP
// over loopback, so the client under test uses the same transport it will use
// against Google.
//
// Google's endpoints answer statelessly: no `Mcp-Session-Id`, JSON responses
// rather than SSE (measured in docs/research/google-mcp-spike.md). The mock
// mirrors that by default so a test cannot pass against behaviour the live
// endpoints do not have.
//
// Elicitation is the exception: a server-initiated request needs a live SSE
// stream and the client capabilities from `initialize`, neither of which a
// stateless per-request server has. `stateful: true` switches to one session
// for the whole mock so elicitation tests can exercise the relay. Every other
// test keeps the stateless path.

import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { type ZodRawShape, z } from "zod";

export interface MockToolContext {
  /** The low-level server, so a tool can send `elicitation/create`. */
  server: McpServer;
  /** The call being served, so a tool can read its retry fields. */
  call: () => MockToolCall | undefined;
}

export interface MockToolCall {
  name: string;
  args: Record<string, unknown>;
  authHeader: string | undefined;
  /** Full request params, including the multi-round-trip fields. */
  params: Record<string, unknown>;
  requestState?: unknown;
  inputResponses?: unknown;
  /** Protocol headers the bridge must send on a modern request. */
  protocolVersion?: string;
  method?: string;
  toolName?: string;
  /** The `_meta` the bridge sent, captured before the harness strips it. */
  meta?: Record<string, unknown>;
}

export interface MockGoogleMcpTool {
  name: string;
  description?: string;
  inputSchema?: ZodRawShape;
  handler: (
    args: Record<string, unknown>,
    context: MockToolContext,
  ) => CallToolResult | Promise<CallToolResult>;
}

export interface MockGoogleMcpOptions {
  /** When set, requests must carry `Authorization: Bearer <token>`. */
  expectedToken?: string;
  tools?: MockGoogleMcpTool[];
  /** Answer every request with this HTTP status instead of speaking MCP. */
  forceHttpStatus?: number;
  /** Delay before answering, for timeout tests. */
  delayMs?: number;
  /** Answer every request with a JSON-RPC error object at HTTP 200. */
  forceJsonRpcError?: { code: number; message: string };
  /** One MCP session for all requests, required for server-initiated requests. */
  stateful?: boolean;
}

export interface MockGoogleMcp {
  url: string;
  calls: MockToolCall[];
  /** Protocol initializations seen, i.e. completed client connections. */
  connects: () => number;
  close: () => Promise<void>;
}

interface JsonRpcBody {
  method?: string;
  params?: {
    name?: string;
    arguments?: Record<string, unknown>;
    requestState?: unknown;
    inputResponses?: unknown;
    [key: string]: unknown;
  };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function writeJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

/** Register the mock tools on a server. Shared by both transport modes. */
function registerMockTools(
  server: McpServer,
  tools: MockGoogleMcpTool[],
  getCall: () => MockToolCall | undefined,
): void {
  for (const tool of tools) {
    // A declared shape validates; no shape accepts any argument, so a test
    // tool can echo whatever the caller sent.
    const inputSchema =
      tool.inputSchema === undefined ? z.looseObject({}) : z.object(tool.inputSchema);
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema },
      (args: Record<string, unknown>) => tool.handler(args, { server, call: getCall }),
    );
  }
}

export async function startMockGoogleMcp(
  options: MockGoogleMcpOptions = {},
): Promise<MockGoogleMcp> {
  const calls: MockToolCall[] = [];
  let connects = 0;
  let baseUrl = "";
  // The call currently being served. Tests drive requests one at a time, so a
  // single slot is enough for a tool handler to read its own retry fields.
  let currentCall: MockToolCall | undefined;

  // Stateful mode owns one server and transport for the whole mock, so the
  // client capabilities from `initialize` survive into later tool calls.
  const sessionServer = new McpServer({ name: "mock-google-mcp", version: "0.0.0" });
  let sessionTransport: StreamableHTTPServerTransport | undefined;
  if (options.stateful === true) {
    registerMockTools(sessionServer, options.tools ?? [], () => currentCall);
    sessionTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: false,
    });
    await sessionServer.connect(sessionTransport);
  }

  const httpServer = createServer((req, res) => {
    void (async () => {
      if (options.delayMs !== undefined && options.delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      }

      let parsedBody: unknown;
      try {
        const raw = await readBody(req);
        parsedBody = raw.length > 0 ? JSON.parse(raw) : undefined;
      } catch {
        writeJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "parse error" },
        });
        return;
      }

      const body = parsedBody as JsonRpcBody | undefined;
      // Captured before the harness strips them for its legacy SDK server.
      const protocolVersion =
        typeof req.headers["mcp-protocol-version"] === "string"
          ? req.headers["mcp-protocol-version"]
          : undefined;
      const methodHeader =
        typeof req.headers["mcp-method"] === "string" ? req.headers["mcp-method"] : undefined;
      const toolNameHeader =
        typeof req.headers["mcp-name"] === "string" ? req.headers["mcp-name"] : undefined;
      const sentMeta =
        body?.params?._meta === undefined ? undefined : { ...(body.params._meta as object) };
      // The bridge sends the modern protocol header Google requires; the SDK
      // server in the harness only knows the legacy version and rejects it.
      // The header is not part of what the bridge is being tested on.
      delete req.headers["mcp-protocol-version"];
      for (let index = req.rawHeaders.length - 2; index >= 0; index -= 2) {
        if (req.rawHeaders[index]?.toLowerCase() === "mcp-protocol-version") {
          req.rawHeaders.splice(index, 2);
        }
      }
      // The harness server only knows the legacy protocol; drop the modern
      // version metadata so it does not reject a request the bridge must send.
      const modernMeta = (
        parsedBody as { params?: { _meta?: Record<string, unknown> } } | undefined
      )?.params?._meta;
      if (modernMeta !== undefined) {
        delete modernMeta["io.modelcontextprotocol/protocolVersion"];
        delete modernMeta["io.modelcontextprotocol/clientInfo"];
      }
      // Count before any rejection so a refused connection is still visible.
      if (body?.method === "initialize") connects += 1;

      if (options.forceHttpStatus !== undefined) {
        writeJson(res, options.forceHttpStatus, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: `forced ${options.forceHttpStatus}` },
        });
        return;
      }

      if (options.expectedToken !== undefined) {
        const authHeader = req.headers.authorization;
        if (authHeader !== `Bearer ${options.expectedToken}`) {
          writeJson(
            res,
            401,
            { jsonrpc: "2.0", id: null, error: { code: -32001, message: "invalid token" } },
            {
              "www-authenticate": `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
            },
          );
          return;
        }
      }

      if (options.forceJsonRpcError !== undefined && body?.method === "tools/call") {
        writeJson(res, 200, {
          jsonrpc: "2.0",
          id: body?.id ?? 1,
          error: options.forceJsonRpcError,
        });
        return;
      }

      if (body?.method === "tools/call" && typeof body.params?.name === "string") {
        const record: MockToolCall = {
          name: body.params.name,
          args: body.params.arguments ?? {},
          authHeader: req.headers.authorization,
          params: body.params,
          requestState: body.params.requestState,
          inputResponses: body.params.inputResponses,
          protocolVersion,
          method: methodHeader,
          toolName: toolNameHeader,
          meta: sentMeta as Record<string, unknown> | undefined,
        };
        calls.push(record);
        currentCall = record;
      }

      if (sessionTransport !== undefined) {
        await sessionTransport.handleRequest(req, res, parsedBody);
        return;
      }

      // Stateless mode: one server and transport per request. A fresh instance
      // cannot leak state between tests, and it matches how the live endpoints
      // behave.
      const server = new McpServer({ name: "mock-google-mcp", version: "0.0.0" });
      registerMockTools(server, options.tools ?? [], () => currentCall);

      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });

      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    })().catch((error: unknown) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      writeJson(res, 500, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: error instanceof Error ? error.message : "internal error" },
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(0, "127.0.0.1", () => {
      httpServer.removeListener("error", reject);
      resolve();
    });
  });

  const address = httpServer.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    url: baseUrl,
    calls,
    connects: () => connects,
    close: async () => {
      httpServer.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      });
      if (options.stateful === true) await sessionServer.close();
    },
  };
}
