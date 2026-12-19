// The bridge's tool registry. Domain modules and the generated Google-only
// manifest register adapters at import time; `google-mcp` and `auto` consult
// this map to pick the backend for each tool.

import type { BridgedToolAdapter } from "./adapter.js";

const adapters = new Map<string, BridgedToolAdapter>();

export function registerBridgeAdapter(adapter: BridgedToolAdapter): void {
  if (adapters.has(adapter.localName)) {
    throw new Error(`Bridge adapter "${adapter.localName}" is already registered.`);
  }
  adapters.set(adapter.localName, adapter);
}

export function getBridgedAdapter(localName: string): BridgedToolAdapter | undefined {
  return adapters.get(localName);
}

export function listBridgedToolNames(): string[] {
  return [...adapters.keys()].sort();
}

/** Test-only: empty the registry between cases. */
export function resetBridgeRegistry(): void {
  adapters.clear();
}
