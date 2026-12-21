import { afterEach, describe, expect, it } from "vitest";
import { type BridgedToolAdapter, executeBridgedTool } from "../../src/bridge/adapter.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import {
  getBridgedAdapter,
  listBridgedToolNames,
  registerBridgeAdapter,
  resetBridgeRegistry,
} from "../../src/bridge/registry.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

function adapter(overrides: Partial<BridgedToolAdapter> = {}): BridgedToolAdapter {
  return {
    localName: "google_gmail_list_labels",
    domain: "gmail",
    googleTool: "list_labels",
    readOnly: true,
    mapArgs: () => ({}),
    ...overrides,
  };
}

describe("bridge registry", () => {
  afterEach(() => {
    resetBridgeRegistry();
  });

  it("registers and looks up an adapter by local name", () => {
    const entry = adapter();
    registerBridgeAdapter(entry);
    expect(getBridgedAdapter("google_gmail_list_labels")).toBe(entry);
    expect(getBridgedAdapter("google_gmail_send")).toBeUndefined();
  });

  it("refuses a duplicate local name", () => {
    registerBridgeAdapter(adapter());
    expect(() => registerBridgeAdapter(adapter())).toThrow(/already registered/);
  });

  it("registers a write adapter", () => {
    const entry = adapter({ readOnly: false });
    registerBridgeAdapter(entry);
    expect(getBridgedAdapter("google_gmail_list_labels")).toBe(entry);
  });

  it("lists names sorted", () => {
    registerBridgeAdapter(adapter({ localName: "google_drive_search_files", domain: "drive" }));
    registerBridgeAdapter(adapter());
    expect(listBridgedToolNames()).toEqual([
      "google_drive_search_files",
      "google_gmail_list_labels",
    ]);
  });
});

describe("executeBridgedTool", () => {
  let mock: MockGoogleMcp | undefined;
  let pool: BridgeClientPool | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await pool?.closeAll();
    await mock?.close();
    pool = undefined;
    mock = undefined;
  });

  it("calls the upstream tool with mapped args and wraps the result", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "list_labels",
          inputSchema: {},
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ labels: [{ id: "INBOX" }] }) }],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });

    const result = await executeBridgedTool(
      adapter({ mapArgs: (args) => ({ pageSize: args.limit }) }),
      { account: "acct", limit: 5 },
      { pool, variant: "v1", resolveAccountName: async (name) => name ?? "default" },
    );

    expect(mock.calls[0]?.args).toEqual({ pageSize: 5 });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ labels: [{ id: "INBOX" }] });
  });

  it("passes plain text through as text", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        { name: "echo", handler: () => ({ content: [{ type: "text", text: "plain body" }] }) },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });

    const result = await executeBridgedTool(
      adapter({ googleTool: "echo" }),
      {},
      {
        pool,
        variant: "v1",
        resolveAccountName: async () => "acct",
      },
    );

    expect(result.content[0]?.text).toBe("plain body");
  });

  it("applies mapResult when the local shape differs from the upstream one", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "list_events",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ items: [{ id: "e1" }] }) }],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });

    const result = await executeBridgedTool(
      adapter({
        domain: "calendar",
        googleTool: "list_events",
        mapResult: (raw) => ({ events: (raw as { items: unknown[] }).items }),
      }),
      {},
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ events: [{ id: "e1" }] });
  });

  it("returns the normalized error instead of throwing", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "broken",
          handler: () => ({ isError: true, content: [{ type: "text", text: "upstream refused" }] }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      gmail: mock.url,
      calendar: mock.url,
    });

    const result = await executeBridgedTool(
      adapter({ googleTool: "broken" }),
      {},
      {
        pool,
        variant: "v1",
        resolveAccountName: async () => "acct",
      },
    );

    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/upstream refused/);
  });

  it("points a Google-only proxy at google_rest_call when the client lacks elicitation", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "update_notification_settings",
          handler: () => ({ content: [] }),
        },
      ],
      forceJsonRpcError: {
        code: -32021,
        message: "this client does not support form elicitation",
      },
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ chat: mock.url });

    const result = await executeBridgedTool(
      adapter({
        domain: "chat",
        googleTool: "update_notification_settings",
        googleOnly: true,
        readOnly: false,
      }),
      {},
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    const text = result.content[0]?.text ?? "";
    expect(text).toContain("google_rest_call");
    expect(text).not.toContain("--mode rest for this tool");
  });
});
