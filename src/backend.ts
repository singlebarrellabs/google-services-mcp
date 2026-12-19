// Which backend serves a tool, derived from the adapter registry.
//
// `rest` keeps every REST-backed tool on the Google APIs. `auto` registers the
// union of REST-backed tools and every Google MCP tool, and routes every
// overlapping or Google-only tool to Google MCP; tools with no Google MCP
// equivalent stay on REST. `google-mcp` is the strict surface: only tools
// backed by a Google MCP tool (plus local account management) register.

import { getBridgedAdapter } from "./bridge/registry.js";
import type { McpVariant, ServerMode } from "./mode.js";

export type ToolBackend = "rest" | "google-mcp" | "absent";

/** Google serves no v1self endpoint for People and omits v1-only tools. */
function unavailableOnVariant(
  adapter: { v1Only?: boolean; domain: string },
  mcpVariant: McpVariant,
): boolean {
  return mcpVariant === "v1self" && (adapter.v1Only === true || adapter.domain === "contacts");
}

export function backendFor(name: string, mode: ServerMode, mcpVariant: McpVariant): ToolBackend {
  if (name.startsWith("google_account_")) return "rest";

  const adapter = getBridgedAdapter(name);
  if (mode === "rest") return adapter?.googleOnly === true ? "absent" : "rest";
  if (adapter === undefined) return mode === "auto" ? "rest" : "absent";

  if (unavailableOnVariant(adapter, mcpVariant)) {
    // A REST-backed tool can still run locally in auto; a Google-only tool has
    // no REST handler and is absent on a variant Google does not serve it on.
    return mode === "auto" && adapter.googleOnly !== true ? "rest" : "absent";
  }

  return "google-mcp";
}
