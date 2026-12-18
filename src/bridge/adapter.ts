// One adapter per read-only local tool. An adapter names the Google MCP tool
// it corresponds to, shapes the arguments it accepts, and optionally reshapes
// the result. Anything not listed here does not exist in google-mcp mode: a
// tool without an adapter is not registered, so an agent cannot fall back to
// REST by accident.

import { ok, text } from "../util/result.js";
import type { BridgeClientPool } from "./client.js";
import { type BridgeDomain, getEndpointUrl, type McpVariant } from "./endpoints.js";
import { toToolError } from "./errors.js";

/** Upstream read tools a result adapter may call around a write. */
export type BridgeFollowUpReadTool = "get_file_permissions" | "read_presentation";

const BRIDGE_FOLLOW_UP_READ_TOOLS: ReadonlySet<string> = new Set<BridgeFollowUpReadTool>([
  "get_file_permissions",
  "read_presentation",
]);

/** Extra upstream calls a result adapter may make against the same endpoint. */
export interface BridgeCallContext {
  /**
   * Call another upstream read tool and return its parsed content. Used before
   * a write to capture state a result needs, or after it to confirm the write.
   * Only the allowlisted read tools are permitted; any other name is refused
   * before the call.
   */
  callTool: (googleTool: BridgeFollowUpReadTool, args: Record<string, unknown>) => Promise<unknown>;
}

export interface BridgedToolAdapter {
  localName: string;
  domain: BridgeDomain;
  /** Upstream tool name, or a function when the name depends on the arguments. */
  googleTool: string | ((args: Record<string, unknown>) => string);
  readOnly: boolean;
  /** Google exposes this tool only on `/mcp/v1`, not `/mcp/v1self`. */
  v1Only?: boolean;
  /**
   * How closely the bridged result matches the REST one; the parity levels and
   * value-level audit are defined in docs/TOOLS.md under "Bridge status".
   *
   * `exact` returns the same keys and values as REST, `additive` returns them
   * plus extras, and `partial` cannot: a key is missing, renamed, a value
   * differs, or the arguments cannot be honored. Google-native `size` is
   * excluded from value comparison because Google varies it across reads.
   * `auto` mode routes only exact and additive adapters that are not held by
   * `holdFromAuto`; everything else keeps its REST handler there. The strict
   * `google-mcp` surface ignores this field, because its purpose is to avoid
   * REST entirely.
   */
  parity: "exact" | "additive" | "partial";
  /**
   * Keep this adapter on REST in `auto` even when its shape is exact or
   * additive: the tool has not passed its value-level audit, or, as a
   * precaution, its upstream tool may ask for a confirmation the connected
   * client cannot render (so a client without form elicitation would fail
   * where REST succeeds).
   */
  holdFromAuto?: boolean;
  /**
   * Shape the upstream arguments. The variant is supplied for the rare tool
   * whose upstream name exists on both surfaces but whose capability does not,
   * so the refusal can name the variant instead of failing upstream.
   */
  mapArgs: (
    args: Record<string, unknown>,
    context?: { variant: McpVariant },
  ) => Record<string, unknown>;
  /**
   * Optional read-only preparation before the upstream write, for tools whose
   * result can only be confirmed against pre-write state. Its return value is
   * passed to mapResult as the fourth argument.
   */
  beforeWrite?: (
    args: Record<string, unknown>,
    context: BridgeCallContext,
  ) => unknown | Promise<unknown>;
  mapResult?: (
    raw: unknown,
    args: Record<string, unknown>,
    context?: BridgeCallContext,
    prepared?: unknown,
  ) => unknown | Promise<unknown>;
}

export interface BridgeToolDeps {
  pool: BridgeClientPool;
  variant: McpVariant;
  /** Resolve the account named in `args.account`, or the default account. */
  resolveAccountName: (requested?: string) => Promise<string>;
}

function parseContent(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  const parts = content.map((item) => {
    if (item !== null && typeof item === "object" && "text" in item) {
      const raw = (item as { text?: unknown }).text;
      if (typeof raw !== "string") return raw;
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    }
    return item;
  });
  return parts.length === 1 ? parts[0] : parts;
}

/**
 * Run one bridged tool: resolve the account, call Google, reshape, wrap in the
 * project's `ok()` shape. Failures become the same `err()` result a REST tool
 * would return, with the bridge's normalizer explaining the cause.
 */
export async function executeBridgedTool(
  adapter: BridgedToolAdapter,
  args: Record<string, unknown>,
  deps: BridgeToolDeps,
): Promise<{ content: { type: "text"; text: string }[] }> {
  try {
    const requestedAccount = typeof args.account === "string" ? args.account : undefined;
    const accountName = await deps.resolveAccountName(requestedAccount);
    const endpointUrl = getEndpointUrl(adapter.domain, deps.variant);
    const upstreamName =
      typeof adapter.googleTool === "function" ? adapter.googleTool(args) : adapter.googleTool;
    const mappedArgs = adapter.mapArgs(args, { variant: deps.variant });
    const context: BridgeCallContext = {
      callTool: async (googleTool, toolArgs) => {
        if (!BRIDGE_FOLLOW_UP_READ_TOOLS.has(googleTool)) {
          throw new Error(
            `Bridge follow-up calls are limited to read tools (${[
              ...BRIDGE_FOLLOW_UP_READ_TOOLS,
            ].join(", ")}); ${googleTool} is not allowed.`,
          );
        }
        const result = await deps.pool.callTool(accountName, endpointUrl, googleTool, toolArgs);
        return parseContent(result.content);
      },
    };
    const prepared =
      adapter.beforeWrite === undefined ? undefined : await adapter.beforeWrite(args, context);
    const result = await deps.pool.callTool(accountName, endpointUrl, upstreamName, mappedArgs);
    const raw = parseContent(result.content);
    if (adapter.mapResult !== undefined) {
      return ok(await adapter.mapResult(raw, args, context, prepared));
    }
    if (typeof raw === "string") return text(raw);
    return ok(raw);
  } catch (error) {
    return toToolError(adapter.domain, error);
  }
}
