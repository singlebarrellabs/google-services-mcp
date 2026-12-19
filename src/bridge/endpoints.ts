// Google Workspace MCP endpoints and their variants. Google's surface moves:
// the Drive endpoint grew from 15 tools to 18 between 2026-11-27 and
// 2026-12-10. Nothing here hard-codes a tool count; call `tools/list`.

export type McpVariant = "v1" | "v1self";

export type BridgeDomain =
  | "gmail"
  | "drive"
  | "calendar"
  | "chat"
  | "sheets"
  | "slides"
  | "docs"
  | "tasks"
  | "contacts"
  | "workspace";

export const BRIDGE_DOMAINS = [
  "gmail",
  "drive",
  "calendar",
  "chat",
  "sheets",
  "slides",
  "docs",
  "tasks",
  "contacts",
  "workspace",
] as const satisfies readonly BridgeDomain[];

const HOSTS: Record<BridgeDomain, string> = {
  gmail: "gmailmcp.googleapis.com",
  drive: "drivemcp.googleapis.com",
  calendar: "calendarmcp.googleapis.com",
  chat: "chatmcp.googleapis.com",
  sheets: "sheetsmcp.googleapis.com",
  slides: "slidesmcp.googleapis.com",
  docs: "docsmcp.googleapis.com",
  tasks: "tasksmcp.googleapis.com",
  // People exposes its MCP endpoint on the API's own host and has no v1self.
  contacts: "people.googleapis.com",
  workspace: "workspacemcp.googleapis.com",
};

/** JSON object mapping a BridgeDomain to a full endpoint URL. */
export const OVERRIDES_ENV = "GOOGLE_MCP_ENDPOINT_OVERRIDES";

export interface EndpointOptions {
  endpointOverrides?: Partial<Record<BridgeDomain, string>>;
}

function readEnvOverrides(): Partial<Record<BridgeDomain, string>> {
  const raw = process.env[OVERRIDES_ENV];
  if (raw === undefined || raw.length === 0) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `${OVERRIDES_ENV} is not valid JSON. Expected an object mapping a domain to a URL, e.g. {"gmail":"http://127.0.0.1:9000/mcp/v1"}.`,
    );
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `${OVERRIDES_ENV} must be a JSON object, not ${Array.isArray(parsed) ? "an array" : typeof parsed}.`,
    );
  }

  const overrides: Partial<Record<BridgeDomain, string>> = {};
  for (const [domain, value] of Object.entries(parsed)) {
    if (!(BRIDGE_DOMAINS as readonly string[]).includes(domain)) {
      throw new Error(
        `${OVERRIDES_ENV} names an unknown domain "${domain}". Valid domains: ${BRIDGE_DOMAINS.join(", ")}.`,
      );
    }
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`${OVERRIDES_ENV} must map "${domain}" to a URL string.`);
    }
    overrides[domain as BridgeDomain] = value;
  }
  return overrides;
}

/**
 * The full endpoint URL for a domain and variant. An explicit override wins
 * over `GOOGLE_MCP_ENDPOINT_OVERRIDES`, which wins over Google's host. An
 * override replaces the whole URL, including the path, so a test can point at
 * a local server without reconstructing the shape.
 */
export function getEndpointUrl(
  domain: BridgeDomain,
  variant: McpVariant,
  options: EndpointOptions = {},
): string {
  if (domain === "contacts" && variant === "v1self") {
    throw new Error(
      "Google exposes no contacts v1self endpoint (people.googleapis.com/mcp/v1self returns 404). Use variant v1 for contacts.",
    );
  }

  const override = options.endpointOverrides?.[domain] ?? readEnvOverrides()[domain];
  if (override !== undefined) return override;

  return `https://${HOSTS[domain]}/mcp/${variant}`;
}
