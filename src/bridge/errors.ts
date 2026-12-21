// Normalize bridge failures into one actionable line. The upstream text is
// sender- and Google-controlled, so it is redacted before it reaches a caller
// and never re-raised verbatim.

import { err } from "../util/result.js";
import type { BridgeDomain } from "./endpoints.js";

/** An HTTP status the endpoint answered with, before any MCP decoding. */
export class BridgeHttpError extends Error {
  readonly status: number;

  constructor(status: number, message?: string) {
    super(message ?? `Google MCP answered HTTP ${status}`);
    this.name = "BridgeHttpError";
    this.status = status;
  }
}

/** No answer within the configured timeout. */
export class BridgeTimeoutError extends Error {
  /** True when the call never reached the server, so no write can have run. */
  readonly notSent: boolean;

  constructor(message = "Google MCP did not answer before the timeout", notSent = false) {
    super(message);
    this.name = "BridgeTimeoutError";
    this.notSent = notSent;
  }
}

/** The endpoint answered with a JSON-RPC error object. */
export class BridgeJsonRpcError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = "BridgeJsonRpcError";
    this.code = code;
  }
}

/** An MCP tool result carried `isError: true`. */
export class BridgeToolError extends Error {
  readonly upstreamText: string;

  constructor(upstreamText: string) {
    super(upstreamText);
    this.name = "BridgeToolError";
    this.upstreamText = upstreamText;
  }
}

// Google's Gmail MCP endpoint answered a Spam-message call with this text
// (docs/research/gmail-spam-refusal-2026-12-21.md). It is a capability limit
// of the endpoint, not a confirmation gate, and the local REST handler can
// act on the message.
const GMAIL_SPAM_REFUSAL = /^i can['’]t use spam messages\.?$/i;

/** True when Google MCP refused the call because the message is in Spam. */
export function isGmailSpamRefusal(error: unknown): boolean {
  return error instanceof BridgeToolError && GMAIL_SPAM_REFUSAL.test(error.upstreamText.trim());
}

/**
 * Google asked for confirmation through MCP elicitation, but the connected
 * client cannot render the request. Raised before the request reaches the
 * client, so it is never mistaken for a declined prompt.
 */
export class BridgeElicitationUnsupportedError extends Error {
  /**
   * True when the refusal came from a request the server sent during a call
   * that was already in flight. The call's outcome is then unknown, so the
   * caller is told to check before retrying.
   */
  readonly indeterminate: boolean;

  constructor(indeterminate = false) {
    super("The connected client does not support MCP form elicitation");
    this.name = "BridgeElicitationUnsupportedError";
    this.indeterminate = indeterminate;
  }
}

const TOKEN_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bya29\.[A-Za-z0-9._-]+/g,
  /\b((?:access|refresh|id)_token=)[^&\s]+/gi,
  /\b(client_secret=)[^&\s]+/gi,
  /\b(key=)AIza[0-9A-Za-z_-]+/gi,
  /("(?:access|refresh|id)_token"\s*:\s*")[^"]*(")/gi,
  /("client_secret"\s*:\s*")[^"]*(")/gi,
  /("(?:accessToken|refreshToken|idToken|clientSecret)"\s*:\s*")[^"]*(")/g,
  /\b1\/\/[A-Za-z0-9._-]+/g,
  /\beyJ[A-Za-z0-9._-]{20,}/g,
];

function redact(text: string): string {
  let out = text;
  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, (match, first: string | undefined, second: string | undefined) => {
      if (typeof first === "string" && typeof second === "string")
        return `${first}[redacted]${second}`;
      if (typeof first === "string") return `${first}[redacted]`;
      // A bare bearer token has no prefix group; keep the scheme.
      return /^Bearer/i.test(match) ? "Bearer [redacted]" : "[redacted]";
    });
  }
  return out;
}

/** Redact token-shaped substrings from untrusted text. */
export function redactText(text: string): string {
  return redact(text);
}

function serviceName(domain: BridgeDomain): string {
  return domain === "contacts" ? "people.googleapis.com" : `${domain}mcp.googleapis.com`;
}

/** Google's JSON-RPC code when the client did not declare form elicitation. */
const MISSING_ELICITATION_CAPABILITY = -32021;

function elicitationUnsupported(domain: BridgeDomain, googleOnly = false): string {
  if (googleOnly) {
    return (
      `Google ${domain} MCP needs confirmation before this call can complete, but the connected client ` +
      "does not support MCP form elicitation. Connect a client that can show the prompt, or run with " +
      "--mode rest and call the REST method through google_rest_call."
    );
  }
  return (
    `Google ${domain} MCP needs confirmation before this call can complete, but the connected client ` +
    "does not support MCP form elicitation. Run with --mode rest for this tool, or connect a client " +
    "that can show the prompt."
  );
}

function looksLikeTimeout(error: unknown): boolean {
  if (error instanceof BridgeTimeoutError) return true;
  // A tool result or a JSON-RPC error that mentions a timeout is still not a
  // transport timeout.
  if (error instanceof BridgeToolError || error instanceof BridgeJsonRpcError) return false;
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT";
}

/**
 * One line a user can act on. Never includes the bearer token, whatever the
 * upstream put in its message.
 */
export interface BridgeErrorOptions {
  /** True for a raw Google-only proxy, which has no named REST tool to fall back to. */
  googleOnly?: boolean;
}

export function formatBridgeError(
  domain: BridgeDomain,
  error: unknown,
  options: BridgeErrorOptions = {},
): string {
  if (error instanceof BridgeHttpError) {
    switch (error.status) {
      case 401:
        return (
          `Google ${domain} MCP rejected the credentials (HTTP 401). ` +
          "The OAuth client must be flagged for AI-agent use, and the account may need re-authorizing: " +
          'run "google-services-mcp add <account>" or re-run the client\'s MCP auth.'
        );
      case 403:
        return (
          `Google ${domain} MCP refused the request (HTTP 403). Either ${serviceName(domain)} is not enabled ` +
          "in the Cloud project, or a Workspace admin policy blocks the app. Enable the API, or ask the admin."
        );
      case 429:
        return (
          `Google ${domain} MCP quota is exhausted (HTTP 429). Standard tier allows 5,000 requests per day ` +
          "per project per product, plus a per-minute limit. Retry after the quota resets."
        );
      default:
        if (error.status >= 500) {
          return `Google ${domain} MCP is unavailable (HTTP ${error.status}). Retry shortly; the request did not complete.`;
        }
        return redact(`Google ${domain} MCP answered HTTP ${error.status}: ${error.message}`);
    }
  }

  if (looksLikeTimeout(error)) {
    if (error instanceof BridgeTimeoutError && error.notSent) {
      return (
        `Google ${domain} MCP did not answer before the timeout while queued. ` +
        "The call was not sent, so retrying is safe."
      );
    }
    return (
      `Google ${domain} MCP did not answer before the timeout. The request may still have ` +
      "completed: check the resource before retrying, or raise the client timeout."
    );
  }

  if (error instanceof BridgeElicitationUnsupportedError) {
    const advice = elicitationUnsupported(domain, options.googleOnly === true);
    return error.indeterminate
      ? `${advice} The call was already in flight, so it may have completed; check before retrying.`
      : advice;
  }

  if (error instanceof BridgeJsonRpcError) {
    // Google refuses before returning the form when the client did not
    // declare the capability. Same remedy as a refused relay.
    if (error.code === MISSING_ELICITATION_CAPABILITY) {
      return elicitationUnsupported(domain, options.googleOnly === true);
    }
    return redact(
      `Google ${domain} MCP rejected the request (JSON-RPC ${error.code}): ${error.message}`,
    );
  }

  if (error instanceof BridgeToolError) {
    return redact(`Google ${domain} MCP returned an error: ${error.upstreamText}`);
  }

  const message = error instanceof Error ? error.message : String(error);
  return redact(`${domain} bridge failed: ${message}`);
}

/** The `err()` tool result for a bridge failure. */
export function toToolError(
  domain: BridgeDomain,
  error: unknown,
  options: BridgeErrorOptions = {},
): { content: { type: "text"; text: string }[] } {
  return err(formatBridgeError(domain, error, options));
}
