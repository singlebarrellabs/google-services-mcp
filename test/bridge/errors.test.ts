import { describe, expect, it } from "vitest";
import {
  BridgeHttpError,
  BridgeJsonRpcError,
  BridgeTimeoutError,
  BridgeToolError,
  formatBridgeError,
  toToolError,
} from "../../src/bridge/errors.js";

describe("formatBridgeError", () => {
  it("explains 401 as a token or AI-agent client problem", () => {
    const message = formatBridgeError("gmail", new BridgeHttpError(401));
    expect(message).toMatch(/401/);
    expect(message).toMatch(/AI-agent/i);
    expect(message).toMatch(/re-author/i);
  });

  it("names the API to enable on 403", () => {
    expect(formatBridgeError("tasks", new BridgeHttpError(403))).toMatch(
      /tasksmcp\.googleapis\.com/,
    );
    expect(formatBridgeError("contacts", new BridgeHttpError(403))).toMatch(
      /people\.googleapis\.com/,
    );
    expect(formatBridgeError("gmail", new BridgeHttpError(403))).toMatch(/enable/i);
    expect(formatBridgeError("gmail", new BridgeHttpError(403))).toMatch(/admin/i);
  });

  it("distinguishes a queued timeout from one that may have run", () => {
    expect(
      formatBridgeError("tasks", new BridgeTimeoutError("did not answer before the timeout", true)),
    ).toMatch(/was not sent/);
    expect(formatBridgeError("tasks", new BridgeTimeoutError())).toMatch(
      /may still have completed/,
    );
  });

  it("explains 429 as a project quota", () => {
    const message = formatBridgeError("drive", new BridgeHttpError(429));
    expect(message).toMatch(/429/);
    expect(message).toMatch(/quota/i);
    expect(message).toMatch(/5,000/);
  });

  it("explains 5xx as transient", () => {
    const message = formatBridgeError("sheets", new BridgeHttpError(503));
    expect(message).toMatch(/503/);
    expect(message).toMatch(/retry/i);
  });

  it("explains a timeout", () => {
    expect(formatBridgeError("calendar", new BridgeTimeoutError())).toMatch(/timed out|timeout/i);
  });

  it("explains an MCP JSON-RPC error", () => {
    const message = formatBridgeError("docs", new BridgeJsonRpcError(-32602, "invalid params"));
    expect(message).toMatch(/invalid params/);
    expect(message).toMatch(/-32602/);
  });

  it("turns Google's missing elicitation capability into the same remedy", () => {
    const message = formatBridgeError(
      "tasks",
      new BridgeJsonRpcError(-32021, "this client does not support form elicitation"),
    );
    expect(message).toContain("--mode rest");
    expect(message).toMatch(/form elicitation/);
  });

  it("points Google-only proxies at google_rest_call instead of a missing rest tool", () => {
    const message = formatBridgeError(
      "chat",
      new BridgeJsonRpcError(-32021, "this client does not support form elicitation"),
      { googleOnly: true },
    );
    expect(message).toContain("--mode rest");
    expect(message).toContain("google_rest_call");
    expect(message).not.toContain("--mode rest for this tool");
  });

  it("passes upstream tool errors through with the domain named", () => {
    const message = formatBridgeError("gmail", new BridgeToolError("label not found"));
    expect(message).toMatch(/label not found/);
    expect(message).toMatch(/gmail/);
  });

  it("falls back to the error message for anything else", () => {
    expect(formatBridgeError("slides", new Error("socket hang up"))).toMatch(/socket hang up/);
    expect(formatBridgeError("slides", new Error("socket hang up"))).toMatch(/slides/);
  });

  it("never echoes a bearer token", () => {
    const token = "ya29.SECRET-TOKEN-VALUE";
    const message = formatBridgeError(
      "gmail",
      new BridgeHttpError(401, `upstream said Authorization: Bearer ${token} is invalid`),
    );
    // A 401 is replaced by guidance, so the upstream text, and the token in
    // it, never reach the caller at all.
    expect(message).not.toContain(token);
    expect(message).not.toContain("SECRET-TOKEN-VALUE");
  });

  it("redacts a token embedded in an upstream tool error", () => {
    const message = formatBridgeError("drive", new BridgeToolError(`bad token ya29.abc123def`));
    expect(message).not.toContain("ya29.abc123def");
  });

  it("redacts JSON-form tokens and refresh tokens", () => {
    const message = formatBridgeError(
      "gmail",
      new BridgeToolError('{"access_token":"secret-access","refresh_token":"1//secret-refresh"}'),
    );
    expect(message).not.toContain("secret-access");
    expect(message).not.toContain("secret-refresh");
    expect(message).toContain("[redacted]");
  });

  it("does not reclassify an upstream error that merely mentions a timeout", () => {
    const message = formatBridgeError("gmail", new BridgeToolError("operation timeout exceeded"));
    expect(message).toMatch(/returned an error/);
    expect(message).not.toMatch(/did not answer/);
  });
});

describe("toToolError", () => {
  it("returns the err() shape with the normalized message", () => {
    const result = toToolError("gmail", new BridgeHttpError(429));
    expect(result.content).toHaveLength(1);
    expect(result.content[0]?.type).toBe("text");
    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/429/);
  });
});
