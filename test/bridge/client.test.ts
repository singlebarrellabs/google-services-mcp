import { afterEach, describe, expect, it } from "vitest";
import { BridgeClientPool, GoogleMcpClient } from "../../src/bridge/client.js";
import {
  BridgeHttpError,
  BridgeJsonRpcError,
  BridgeTimeoutError,
  BridgeToolError,
} from "../../src/bridge/errors.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

describe("GoogleMcpClient", () => {
  it("lists tools and sends the bearer token on a call", async () => {
    const mock = await startMockGoogleMcp({
      expectedToken: "token-1",
      tools: [
        {
          name: "list_labels",
          description: "List labels",
          handler: () => ({ content: [{ type: "text", text: "[]" }] }),
        },
      ],
    });

    const client = new GoogleMcpClient({ url: mock.url, accessToken: "token-1", timeoutMs: 2_000 });
    try {
      await client.connect();
      const tools = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual(["list_labels"]);

      const result = await client.callTool("list_labels", {});
      expect(result.content).toEqual([{ type: "text", text: "[]" }]);
      expect(mock.calls[0]?.authHeader).toBe("Bearer token-1");
    } finally {
      await client.close();
      await mock.close();
    }
  });

  it("turns an isError tool result into BridgeToolError", async () => {
    const mock = await startMockGoogleMcp({
      tools: [
        {
          name: "search_files",
          handler: () => ({
            isError: true,
            content: [{ type: "text", text: "permission denied" }],
          }),
        },
      ],
    });

    const client = new GoogleMcpClient({ url: mock.url, accessToken: "token", timeoutMs: 2_000 });
    try {
      await client.connect();
      await expect(client.callTool("search_files", {})).rejects.toBeInstanceOf(BridgeToolError);
      await expect(client.callTool("search_files", {})).rejects.toThrow(/permission denied/);
    } finally {
      await client.close();
      await mock.close();
    }
  });

  it("raises BridgeTimeoutError when the endpoint is slower than the timeout", async () => {
    const mock = await startMockGoogleMcp({
      delayMs: 500,
      tools: [{ name: "slow", handler: () => ({ content: [{ type: "text", text: "late" }] }) }],
    });

    const client = new GoogleMcpClient({ url: mock.url, accessToken: "token", timeoutMs: 50 });
    try {
      await client.connect();
      await expect(client.callTool("slow", {})).rejects.toBeInstanceOf(BridgeTimeoutError);
    } finally {
      await client.close();
      await mock.close();
    }
  });
});

describe("BridgeClientPool", () => {
  let mock: MockGoogleMcp | undefined;
  let pool: BridgeClientPool | undefined;

  afterEach(async () => {
    await pool?.closeAll();
    await mock?.close();
    pool = undefined;
    mock = undefined;
  });

  it("refreshes once and retries after a 401", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "fresh-token",
      tools: [
        { name: "list_labels", handler: () => ({ content: [{ type: "text", text: "ok" }] }) },
      ],
    });

    const tokens: { forceRefresh: boolean }[] = [];
    let issued = 0;
    pool = new BridgeClientPool({
      timeoutMs: 2_000,
      getAccessToken: async (_account, options) => {
        tokens.push({ forceRefresh: options?.forceRefresh === true });
        issued += 1;
        return issued === 1 ? "stale-token" : "fresh-token";
      },
    });

    const result = await pool.callTool("acct", mock.url, "list_labels", {});
    expect(result.content).toEqual([{ type: "text", text: "ok" }]);
    expect(tokens).toEqual([{ forceRefresh: false }, { forceRefresh: true }]);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.authHeader).toBe("Bearer fresh-token");
  });

  it("reuses a connected client for the same account and endpoint", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "echo",
          handler: (args) => ({ content: [{ type: "text", text: String(args.v) }] }),
        },
      ],
    });

    let tokenCalls = 0;
    pool = new BridgeClientPool({
      timeoutMs: 2_000,
      getAccessToken: async () => {
        tokenCalls += 1;
        return "token";
      },
    });

    await pool.callTool("acct", mock.url, "echo", { v: "one" });
    await pool.callTool("acct", mock.url, "echo", { v: "two" });
    expect(tokenCalls).toBe(2);
    expect(mock.calls.map((call) => call.args.v)).toEqual(["one", "two"]);
  });

  it("closeAll closes the pooled connections and a later call reconnects", async () => {
    mock = await startMockGoogleMcp({
      tools: [{ name: "echo", handler: () => ({ content: [{ type: "text", text: "ok" }] }) }],
    });

    pool = new BridgeClientPool({ timeoutMs: 2_000, getAccessToken: async () => "token" });
    await pool.callTool("acct", mock.url, "echo", {});
    await pool.closeAll();
    await expect(pool.callTool("acct", mock.url, "echo", {})).resolves.toBeDefined();
  });

  it("does not retry a second 401", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "never-issued",
      tools: [{ name: "echo", handler: () => ({ content: [{ type: "text", text: "ok" }] }) }],
    });

    const tokens: boolean[] = [];
    pool = new BridgeClientPool({
      timeoutMs: 2_000,
      getAccessToken: async (_account, options) => {
        tokens.push(options?.forceRefresh === true);
        return options?.forceRefresh === true ? "still-wrong" : "wrong";
      },
    });

    const failure = await pool
      .callTool("acct", mock.url, "echo", {})
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(BridgeHttpError);
    expect((failure as BridgeHttpError).status).toBe(401);
    expect(tokens).toEqual([false, true]);
    expect(mock.connects()).toBe(2);
  });

  it("propagates a failed refresh instead of retrying with a stale token", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "fresh",
      tools: [{ name: "echo", handler: () => ({ content: [{ type: "text", text: "ok" }] }) }],
    });

    pool = new BridgeClientPool({
      timeoutMs: 2_000,
      getAccessToken: async (_account, options) => {
        if (options?.forceRefresh === true) throw new Error("refresh token revoked");
        return "stale";
      },
    });

    await expect(pool.callTool("acct", mock.url, "echo", {})).rejects.toThrow(/revoked/);
    expect(mock.connects()).toBe(1);
  });

  it("shares one connection between concurrent calls on the same key", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "echo",
          handler: (args) => ({ content: [{ type: "text", text: String(args.v) }] }),
        },
      ],
    });

    pool = new BridgeClientPool({ timeoutMs: 2_000, getAccessToken: async () => "token" });
    await Promise.all([
      pool.callTool("acct", mock.url, "echo", { v: "one" }),
      pool.callTool("acct", mock.url, "echo", { v: "two" }),
    ]);

    expect(mock.connects()).toBe(1);
    expect(mock.calls).toHaveLength(2);
  });

  it("surfaces a JSON-RPC error as BridgeJsonRpcError", async () => {
    mock = await startMockGoogleMcp({
      forceJsonRpcError: { code: -32602, message: "invalid params" },
    });

    pool = new BridgeClientPool({ timeoutMs: 2_000, getAccessToken: async () => "token" });
    await expect(pool.callTool("acct", mock.url, "echo", {})).rejects.toBeInstanceOf(
      BridgeJsonRpcError,
    );
  });
});
