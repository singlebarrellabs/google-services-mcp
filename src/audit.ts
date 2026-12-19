// Audit Google's live tool surface against the compiled adapters.
//
// `tools/list` is open without credentials, so this needs no account. A new
// tool is a candidate for D9: add an adapter or a Google-only proxy, run the
// parity audit, and refresh the live surface. A missing tool means an adapter
// or proxy points at a name Google no longer serves.

import { registerAllBridgeAdapters } from "./bridge/adapters/index.js";
import {
  BRIDGE_DOMAINS,
  type BridgeDomain,
  getEndpointUrl,
  type McpVariant,
} from "./bridge/endpoints.js";
import { getBridgedAdapter, listBridgedToolNames } from "./bridge/registry.js";

const VARIANTS: readonly McpVariant[] = ["v1", "v1self"];
const TIMEOUT_MS = 15_000;

export interface EndpointReport {
  domain: BridgeDomain;
  variant: McpVariant;
  /** Upstream tool count, or null when the endpoint could not be read. */
  upstream: number | null;
  error?: string;
  /** Read-only tools no adapter names yet: candidates for D9. */
  addedReads: string[];
  /** Write tools no adapter names yet: Track D, not routing candidates. */
  addedWrites: number;
  /** Adapter names that no longer exist upstream. */
  missing: string[];
}

export interface AuditReport {
  endpoints: EndpointReport[];
}

export interface AuditOptions {
  fetchImpl?: typeof fetch;
  domains?: readonly BridgeDomain[];
}

/** Every upstream name the adapters for one domain and variant refer to. */
export function mappedToolNames(domain: BridgeDomain, variant: McpVariant = "v1"): Set<string> {
  registerAllBridgeAdapters();
  const names = new Set<string>();
  for (const localName of listBridgedToolNames()) {
    const adapter = getBridgedAdapter(localName);
    if (adapter === undefined || adapter.domain !== domain) continue;
    // `/mcp/v1self` omits some tools, and People has no v1self endpoint; the
    // adapters are absent by design, not because Google dropped the name.
    if (variant === "v1self" && (adapter.v1Only === true || adapter.domain === "contacts")) {
      continue;
    }
    if (typeof adapter.googleTool === "string") {
      names.add(adapter.googleTool);
      continue;
    }
    // A tool chosen from the arguments: probe each branch.
    for (const probe of [{}, { query: "x" }, { content: "x" }]) {
      try {
        names.add(adapter.googleTool(probe, { variant }));
      } catch {
        // A probe that needs more arguments adds nothing; the static set still
        // covers the other adapters.
      }
    }
  }
  return names;
}

interface UpstreamTool {
  name: string;
  readOnly: boolean;
}

async function listTools(url: string, fetchImpl: typeof fetch): Promise<UpstreamTool[]> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = (await response.json()) as {
    result?: { tools?: { name?: unknown; annotations?: { readOnlyHint?: unknown } }[] };
  };
  const tools = body.result?.tools;
  if (!Array.isArray(tools)) throw new Error("response has no result.tools array");
  return tools.flatMap((tool) =>
    typeof tool?.name === "string" && tool.name.length > 0
      ? [{ name: tool.name, readOnly: tool.annotations?.readOnlyHint === true }]
      : [],
  );
}

export async function auditEndpoints(options: AuditOptions = {}): Promise<AuditReport> {
  registerAllBridgeAdapters();
  const fetchImpl = options.fetchImpl ?? fetch;
  const domains = options.domains ?? BRIDGE_DOMAINS;
  const endpoints: EndpointReport[] = [];

  for (const domain of domains) {
    for (const variant of VARIANTS) {
      const mapped = mappedToolNames(domain, variant);
      try {
        const upstream = await listTools(getEndpointUrl(domain, variant), fetchImpl);
        const present = new Set(upstream.map((tool) => tool.name));
        const added = upstream.filter((tool) => !mapped.has(tool.name));
        endpoints.push({
          domain,
          variant,
          upstream: upstream.length,
          addedReads: added.filter((tool) => tool.readOnly).map((tool) => tool.name),
          addedWrites: added.filter((tool) => !tool.readOnly).length,
          missing: [...mapped].filter((name) => !present.has(name)),
        });
      } catch (error) {
        endpoints.push({
          domain,
          variant,
          upstream: null,
          error: error instanceof Error ? error.message : String(error),
          addedReads: [],
          addedWrites: 0,
          missing: [],
        });
      }
    }
  }

  return { endpoints };
}

export function formatAudit(report: AuditReport): string {
  const lines: string[] = [];
  let missing = 0;

  let addedReads = 0;
  let addedWrites = 0;

  for (const endpoint of report.endpoints) {
    const label = `${endpoint.domain} ${endpoint.variant}`;
    if (endpoint.upstream === null) {
      lines.push(`${label}: unreadable (${endpoint.error ?? "unknown error"})`);
      continue;
    }
    addedReads += endpoint.addedReads.length;
    addedWrites += endpoint.addedWrites;
    missing += endpoint.missing.length;
    const parts = [`${endpoint.upstream} tools`];
    parts.push(
      endpoint.addedReads.length > 0
        ? `${endpoint.addedReads.length} new read(s): ${endpoint.addedReads.join(", ")}`
        : "0 new reads",
    );
    if (endpoint.addedWrites > 0) parts.push(`${endpoint.addedWrites} new write(s)`);
    parts.push(
      endpoint.missing.length > 0
        ? `${endpoint.missing.length} missing: ${endpoint.missing.join(", ")}`
        : "0 missing",
    );
    lines.push(`${label}: ${parts.join(" | ")}`);
  }

  lines.push(
    "",
    `${addedReads} new read(s), ${addedWrites} new write(s), ${missing} missing tool(s).`,
  );
  if (missing > 0) {
    lines.push(
      "A missing tool means an adapter or proxy points at a name Google no longer serves.",
    );
  } else if (addedReads > 0) {
    lines.push(
      "New reads are candidates: add an adapter or a Google-only proxy, then run the parity audit (D9).",
    );
  }
  return `${lines.join("\n")}\n`;
}
