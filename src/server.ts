import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BridgeClientPool } from "./bridge/client.js";
import type { McpVariant, ServerMode } from "./mode.js";
import type { ServiceName } from "./tool-filter.js";
import { registerTools } from "./tools/index.js";

/**
 * Read the package version at runtime instead of hardcoding it, so the
 * server-info version always matches the actually-published version (the
 * publish workflow bumps package.json before packing, so a hardcoded string
 * would drift). Resolves relative to this module — works from src/ (tsx dev) and
 * dist/ (compiled) alike.
 */
const VERSION = ((): string => {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version?: string;
    };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

export interface CreateServerOptions {
  /** Restrict registration to these tool families. Omitted means all of them. */
  services?: ReadonlySet<ServiceName>;
  /** Tool backend. Defaults to `auto`, the REST and Google MCP union; `rest` keeps the pre-bridge surface. */
  mode?: ServerMode;
  /** Google MCP endpoint variant; only meaningful when `mode` is `auto` or `google-mcp`. */
  mcpVariant?: McpVariant;
  /** Caller-owned pool, so shutdown can close it. One is created when omitted. */
  bridgePool?: BridgeClientPool;
  /** Receives the pool when this call creates it, so shutdown can close it. */
  onBridgePool?: (pool: BridgeClientPool) => void;
}

export function createServer(options: CreateServerOptions = {}): McpServer {
  const server = new McpServer({
    name: "google-services-mcp",
    version: VERSION,
  });
  // `mode` and `mcpVariant` choose the tool backend. `auto` is the default and
  // registers the REST and Google MCP union; `--mode rest` keeps the
  // pre-bridge surface byte for byte.
  registerTools(server, {
    services: options.services,
    mode: options.mode,
    mcpVariant: options.mcpVariant,
    bridgePool: options.bridgePool,
    onBridgePool: options.onBridgePool,
  });
  return server;
}
