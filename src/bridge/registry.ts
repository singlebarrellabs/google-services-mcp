// The bridge's tool registry. Domain modules register adapters at import time;
// `google-mcp` mode consults this map and registers nothing else.

import type { BridgedToolAdapter } from "./adapter.js";

const adapters = new Map<string, BridgedToolAdapter>();

export function registerBridgeAdapter(adapter: BridgedToolAdapter): void {
  if (!adapter.readOnly) {
    throw new Error(
      `Bridge adapter "${adapter.localName}" must be readOnly; writes are not bridged yet.`,
    );
  }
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
