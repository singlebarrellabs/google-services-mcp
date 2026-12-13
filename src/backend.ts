// Which backend serves a tool, derived from the adapter registry.
//
// `rest` keeps every tool on the Google APIs. `auto` registers every tool and
// sends a call to Google MCP only when its adapter is exact or additive and is
// not held from auto by a pending audit; everything else keeps its REST
// handler. `google-mcp` is the strict surface:
// anything without an adapter is absent rather than quietly served over REST.

import { getBridgedAdapter } from "./bridge/registry.js";
import type { McpVariant, ServerMode } from "./mode.js";

export type ToolBackend = "rest" | "google-mcp" | "absent";

export function backendFor(name: string, mode: ServerMode, mcpVariant: McpVariant): ToolBackend {
  if (mode === "rest") return "rest";
  // Account management never leaves the process.
  if (name.startsWith("google_account_")) return "rest";

  const adapter = getBridgedAdapter(name);
  if (adapter === undefined) return mode === "auto" ? "rest" : "absent";
  // `/mcp/v1self` omits a few tools entirely. Auto still serves them from
  // REST; the strict surface has no backend for them.
  if (adapter.v1Only === true && mcpVariant === "v1self") {
    return mode === "auto" ? "rest" : "absent";
  }
  // Auto keeps a tool on REST when the bridged result cannot stand in for the
  // REST one. The strict surface still bridges it: there, avoiding REST is the
  // point, and the adapter's own error messages explain what it cannot honor.
  if (mode === "auto" && (adapter.parity === "partial" || adapter.holdFromAuto === true)) {
    return "rest";
  }
  // people.googleapis.com has no /mcp/v1self, so Contacts needs the REST path
  // in auto mode and is unavailable on the strict v1self surface.
  if (adapter.domain === "contacts" && mcpVariant === "v1self") {
    return mode === "auto" ? "rest" : "absent";
  }
  return "google-mcp";
}
