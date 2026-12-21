// Adapters link local tool names to Google's MCP tools. A REST-overlap adapter
// shapes the arguments a local tool accepts and optionally reshapes the
// result; a Google-only adapter is a raw proxy. In `google-mcp` mode only
// adapter-backed tools and local account tools register; in `auto` mode
// every adapter routes to Google MCP and tools without one stay on REST.
// In `auto`, three allowlisted Gmail message writes replay Google MCP's Spam
// refusal through their REST handler and return only `{id, labelIds}`.

import { err, ok, text } from "../util/result.js";
import type { BridgeClientPool } from "./client.js";
import { type BridgeDomain, getEndpointUrl, type McpVariant } from "./endpoints.js";
import { isGmailSpamRefusal, redactText, toToolError } from "./errors.js";

/**
 * Gmail write tools allowed to replay a Google MCP Spam-message refusal on
 * their local REST handler in `auto` mode. Only message-targeted writes whose
 * result is `{id, labelIds}` are listed; reads, Google-only tools, and send-like
 * writes stay on the Google MCP refusal.
 */
export const GMAIL_SPAM_REST_FALLBACK_TOOLS: ReadonlySet<string> = new Set([
  "google_gmail_trash",
  "google_gmail_untrash",
  "google_gmail_modify",
]);

const GENERIC_SPAM_FALLBACK_ERROR = "The Gmail Spam write fallback returned an unexpected result.";

/** Whether a Gmail adapter and deps may replay the Google MCP Spam refusal on REST. */
export function isSpamRestFallbackEligible(
  adapter: Pick<BridgedToolAdapter, "localName" | "domain" | "readOnly" | "googleOnly">,
  deps: Pick<BridgeToolDeps, "spamRestFallbackEnabled" | "restFallback">,
): boolean {
  return (
    deps.spamRestFallbackEnabled === true &&
    deps.restFallback !== undefined &&
    adapter.domain === "gmail" &&
    adapter.readOnly === false &&
    adapter.googleOnly !== true &&
    GMAIL_SPAM_REST_FALLBACK_TOOLS.has(adapter.localName)
  );
}

function spamFallbackResult(result: { content?: unknown; isError?: unknown } | undefined): {
  content: { type: "text"; text: string }[];
} {
  const content = result?.content;
  if (result?.isError === true) {
    const raw =
      Array.isArray(content) && typeof content[0]?.text === "string" ? content[0].text : "";
    return err(redactText(raw));
  }
  if (!Array.isArray(content) || content.length !== 1) return err(GENERIC_SPAM_FALLBACK_ERROR);
  const block = content[0];
  if (
    block === null ||
    typeof block !== "object" ||
    block.type !== "text" ||
    typeof block.text !== "string"
  ) {
    return err(GENERIC_SPAM_FALLBACK_ERROR);
  }
  const value = block.text;
  if (/^Error:\s*/.test(value)) return err(redactText(value.replace(/^Error:\s*/, "")));
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return err(GENERIC_SPAM_FALLBACK_ERROR);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return err(GENERIC_SPAM_FALLBACK_ERROR);
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.id !== "string" || record.id.length === 0) {
    return err(GENERIC_SPAM_FALLBACK_ERROR);
  }
  const out: { id: string; labelIds?: string[] } = { id: record.id };
  if (Array.isArray(record.labelIds) && record.labelIds.every((v) => typeof v === "string")) {
    out.labelIds = record.labelIds as string[];
  }
  return ok(out);
}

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
  /**
   * Upstream tool name, or a function when the name depends on the arguments
   * or variant. Callers pass the active variant so a branch that exists only
   * on `v1` is not counted as a `v1self` tool.
   */
  googleTool:
    | string
    | ((args: Record<string, unknown>, context?: { variant: McpVariant }) => string);
  readOnly: boolean;
  /** Google exposes this tool only on `/mcp/v1`, not `/mcp/v1self`. */
  v1Only?: boolean;
  /** True for a raw proxy of a Google MCP tool with no local REST tool. */
  googleOnly?: boolean;
  /**
   * How closely a REST-overlap adapter matches the REST result; the parity
   * levels and value-level audit are defined in docs/TOOLS.md under "Bridge
   * status". Google-only proxies have no REST baseline and omit it.
   *
   * `exact` returns the same keys and values as REST, `additive` returns them
   * plus extras, and `partial` cannot: a key is missing, renamed, a value
   * differs, or the arguments cannot be honored. Google-native `size` is
   * excluded from value comparison because Google varies it across reads.
   * `auto` routes every bridged adapter to Google MCP; parity remains the
   * documentation of how faithful that adapter is.
   */
  parity?: "exact" | "additive" | "partial";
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
  /**
   * Auto mode only: the tool's local REST handler. Run when Google MCP refuses
   * an allowlisted Gmail write because the message is in Spam, which the
   * endpoint cannot act on but the Gmail REST API can.
   */
  restFallback?: (args: Record<string, unknown>) => Promise<{
    content?: unknown;
    isError?: unknown;
  }>;
  /** Parsed GOOGLE_MCP_SPAM_REST_FALLBACK setting; must be exactly true to fall back. */
  spamRestFallbackEnabled?: boolean;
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
      typeof adapter.googleTool === "function"
        ? adapter.googleTool(args, { variant: deps.variant })
        : adapter.googleTool;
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
    let result: Awaited<ReturnType<BridgeClientPool["callTool"]>>;
    try {
      result = await deps.pool.callTool(accountName, endpointUrl, upstreamName, mappedArgs);
    } catch (error) {
      if (isSpamRestFallbackEligible(adapter, deps) && isGmailSpamRefusal(error)) {
        return spamFallbackResult(await deps.restFallback?.(args));
      }
      throw error;
    }
    const raw = parseContent(result.content);
    if (adapter.mapResult !== undefined) {
      return ok(await adapter.mapResult(raw, args, context, prepared));
    }
    if (typeof raw === "string") return text(raw);
    return ok(raw);
  } catch (error) {
    return toToolError(adapter.domain, error, { googleOnly: adapter.googleOnly === true });
  }
}
