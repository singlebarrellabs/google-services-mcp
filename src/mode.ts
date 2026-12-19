/**
 * Serve-mode plumbing for the MCP server.
 *
 * `--mode` picks the tool backend; `--mcp-variant` picks which Google MCP
 * endpoint variant that backend talks to. Mode selection is deliberately a
 * flag, never persisted in config.json: a saved default would silently change
 * what a client sees when the flag is absent.
 */

import type { McpVariant } from "./bridge/endpoints.js";
import type { ServiceName } from "./tool-filter.js";
import { parseServices } from "./tool-filter.js";

export type { McpVariant };

export const VALID_MODES = ["rest", "auto", "google-mcp"] as const;

export type ServerMode = (typeof VALID_MODES)[number];

/**
 * Pre-bridge behavior; keeping it the default is a compatibility guarantee.
 * `auto` registers the union of REST-backed tools and Google MCP tools and
 * routes every overlap to Google MCP.
 */
export const DEFAULT_MODE: ServerMode = "rest";

export const VALID_MCP_VARIANTS = ["v1", "v1self"] as const satisfies readonly McpVariant[];

/**
 * `/mcp/v1` carries the full Google MCP tool surface, including the
 * approval-gated tools absent from `/mcp/v1self`, so it is the default for
 * `auto` and `google-mcp`. Pass `--mcp-variant v1self` for the self-mode
 * subset, which drops those tools (and People, which has no v1self endpoint).
 */
export const DEFAULT_MCP_VARIANT: McpVariant = "v1";

export interface ServeArgs {
  services?: ReadonlySet<ServiceName>;
  mode: ServerMode;
  /** Only set for `google-mcp`; REST has no endpoint variant. */
  mcpVariant?: McpVariant;
}

function parseChoice<T extends string>(
  raw: string,
  valid: readonly T[],
  label: "mode" | "MCP variant",
): T {
  const value = raw.trim().toLowerCase();
  if (!(valid as readonly string[]).includes(value)) {
    const shown = value.length > 0 ? value : "(empty)";
    throw new Error(`Unknown ${label}: ${shown}. Valid ${label}s: ${valid.join(", ")}`);
  }
  return value as T;
}

/** Case-insensitive, whitespace-tolerant mode parsing with actionable errors. */
export function parseMode(raw: string): ServerMode {
  return parseChoice(raw, VALID_MODES, "mode");
}

/** Case-insensitive, whitespace-tolerant MCP variant parsing. */
export function parseMcpVariant(raw: string): McpVariant {
  return parseChoice(raw, VALID_MCP_VARIANTS, "MCP variant");
}

interface RawServeFlags {
  services?: string;
  mode?: string;
  mcpVariant?: string;
}

function readServeFlags(args: readonly string[]): RawServeFlags {
  const flags: RawServeFlags = {};

  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag !== "--services" && flag !== "--mode" && flag !== "--mcp-variant") {
      throw new Error(
        `Unknown serve option: ${flag}. Valid options: --services, --mode, --mcp-variant`,
      );
    }

    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${flag} needs a value`);
    }
    index += 1;

    if (flag === "--services") flags.services = value;
    else if (flag === "--mode") flags.mode = value;
    else flags.mcpVariant = value;
  }

  return flags;
}

/**
 * Parse the flags accepted by `serve`, in any order. Unknown flags and missing
 * values throw; `main()` turns the message into exit code 1.
 */
export function parseServeArgs(args: readonly string[] = []): ServeArgs {
  const flags = readServeFlags(args);
  const mode = flags.mode === undefined ? DEFAULT_MODE : parseMode(flags.mode);

  if (mode === "rest" && flags.mcpVariant !== undefined) {
    throw new Error(
      "--mcp-variant only applies to --mode auto or --mode google-mcp: it selects Google's MCP endpoint variant and does not change --mode rest behavior. Remove --mcp-variant or pass --mode auto.",
    );
  }

  let mcpVariant: McpVariant | undefined;
  if (mode !== "rest") {
    mcpVariant =
      flags.mcpVariant === undefined ? DEFAULT_MCP_VARIANT : parseMcpVariant(flags.mcpVariant);
  }

  return {
    services: flags.services === undefined ? undefined : parseServices(flags.services),
    mode,
    mcpVariant,
  };
}
