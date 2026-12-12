import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BridgedToolAdapter } from "../../src/bridge/adapter.js";
import {
  listBridgedToolNames,
  registerBridgeAdapter,
  resetBridgeRegistry,
} from "../../src/bridge/registry.js";
import { createServer } from "../../src/server.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

const mocks = vi.hoisted(() => ({
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
  getAccessToken: vi.fn(async () => "token"),
  getClient: vi.fn(),
}));

vi.mock("../../src/auth/manager.js", () => ({ authManager: mocks }));

function adapter(overrides: Partial<BridgedToolAdapter> = {}): BridgedToolAdapter {
  return {
    localName: "google_gmail_threads_list",
    domain: "gmail",
    googleTool: "search_threads",
    readOnly: true,
    parity: "exact",
    mapArgs: () => ({}),
    ...overrides,
  };
}

async function listRegistered(options: Parameters<typeof createServer>[0]) {
  const server = createServer(options);
  const client = new Client({ name: "dispatch-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const { tools } = await client.listTools();
  return { client, names: tools.map((tool) => tool.name).sort() };
}

describe("google-mcp dispatch", () => {
  let mock: MockGoogleMcp | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    resetBridgeRegistry();
    await mock?.close();
    mock = undefined;
  });

  it("registers account tools and adapters, and nothing else", async () => {
    registerBridgeAdapter(adapter());
    const { client, names } = await listRegistered({ mode: "google-mcp", mcpVariant: "v1" });
    await client.close();

    expect(names).toContain("google_account_status");
    expect(names).toContain("google_gmail_threads_list");
    expect(names).not.toContain("google_gmail_send");
    expect(names).not.toContain("google_drive_share");
    expect(names).not.toContain("google_forms_create");
    // Five account tools plus every adapter the registry holds.
    expect(names).toHaveLength(listBridgedToolNames().length + 5);
  });

  it("routes a bridged call to Google instead of REST", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: "search_threads",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ labels: [{ id: "INBOX" }] }) }],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    registerBridgeAdapter(adapter({ mapArgs: (args) => ({ pageSize: args.maxResults }) }));

    const { client } = await listRegistered({ mode: "google-mcp", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_threads_list",
        arguments: { maxResults: 3, account: "work" },
      });
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(JSON.parse(text)).toEqual({ labels: [{ id: "INBOX" }] });
      expect(mock.calls[0]?.args).toEqual({ pageSize: 3 });
      expect(mocks.resolveAccount).toHaveBeenCalledWith("work");
      expect(mocks.getClient).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("narrows the bridged set with --services", async () => {
    registerBridgeAdapter(adapter());
    const { client, names } = await listRegistered({
      mode: "google-mcp",
      mcpVariant: "v1",
      services: new Set(["gmail"] as const),
    });
    await client.close();

    expect(names).toContain("google_gmail_threads_list");
    expect(names).not.toContain("google_account_status");
  });

  it("omits Contacts under v1self but keeps it under v1", async () => {
    registerBridgeAdapter(
      adapter({
        localName: "google_contacts_search",
        domain: "contacts",
        googleTool: "search_contacts",
      }),
    );

    const v1self = await listRegistered({ mode: "google-mcp", mcpVariant: "v1self" });
    expect(v1self.names).not.toContain("google_contacts_search");
    await v1self.client.close();

    const v1 = await listRegistered({ mode: "google-mcp", mcpVariant: "v1" });
    expect(v1.names).toContain("google_contacts_search");
    await v1.client.close();
  });

  it("registers 23 read-only bridged tools plus 5 account tools on v1", async () => {
    const { client, names } = await listRegistered({ mode: "google-mcp", mcpVariant: "v1" });
    await client.close();
    expect(names).toHaveLength(28);
    expect(names.filter((name) => !name.startsWith("google_account_"))).toHaveLength(23);
  });

  it("drops the Contacts tool on v1self, leaving 27", async () => {
    const { client, names } = await listRegistered({ mode: "google-mcp", mcpVariant: "v1self" });
    await client.close();
    expect(names).toHaveLength(27);
    expect(names.some((name) => name.startsWith("google_contacts_"))).toBe(false);
  });

  it("leaves rest mode untouched", async () => {
    const { client, names } = await listRegistered({ mode: "rest" });
    await client.close();
    expect(names).toHaveLength(134);
    expect(names).toContain("google_gmail_send");
  });

  it("auto mode registers 134 tools and sends adapted calls to Google", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: "list_labels",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ labels: [] }) }],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    registerBridgeAdapter(
      adapter({
        localName: "google_gmail_labels_list",
        googleTool: "list_labels",
        parity: "exact",
      }),
    );

    mocks.getClient.mockReset();
    const { client, names } = await listRegistered({ mode: "auto", mcpVariant: "v1self" });
    try {
      expect(names).toHaveLength(134);
      expect(names).toContain("google_gmail_send");

      await client.callTool({ name: "google_gmail_labels_list", arguments: {} });
      expect(mock.calls).toHaveLength(1);
      expect(mocks.getClient).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("auto mode reports an adapted failure without retrying on REST", async () => {
    mock = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: "list_labels",
          handler: () => {
            throw new Error("upstream unavailable");
          },
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    registerBridgeAdapter(
      adapter({
        localName: "google_gmail_labels_list",
        googleTool: "list_labels",
        parity: "exact",
      }),
    );

    mocks.getClient.mockReset();
    const { client } = await listRegistered({ mode: "auto", mcpVariant: "v1self" });
    try {
      const result = await client.callTool({
        name: "google_gmail_labels_list",
        arguments: {},
      });
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(text).toContain("Error");
      expect(mocks.getClient).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("auto mode sends an unsupported argument to REST instead of failing", async () => {
    mock = await startMockGoogleMcp({ expectedToken: "token", tools: [] });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    registerBridgeAdapter(
      adapter({
        localName: "google_gmail_drafts_list",
        googleTool: "list_drafts",
        parity: "exact",
        supportsArgs: (args) => typeof args.maxResults !== "number" || args.maxResults <= 50,
      }),
    );

    mocks.getClient.mockRejectedValue(new Error("rest path reached"));
    const { client } = await listRegistered({ mode: "auto", mcpVariant: "v1self" });
    try {
      const bridged = await client.callTool({
        name: "google_gmail_drafts_list",
        arguments: { maxResults: 10 },
      });
      expect((bridged.content as { type: string; text: string }[])[0]?.text).toContain("Error");

      const refused = await client.callTool({
        name: "google_gmail_drafts_list",
        arguments: { maxResults: 100 },
      });
      const text = (refused.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(text).toContain("rest path reached");
      expect(mock.calls).toHaveLength(1);
    } finally {
      mocks.getClient.mockReset();
      await client.close();
    }
  });

  it("never sends an unsupported argument to REST on the strict surface", async () => {
    mock = await startMockGoogleMcp({ expectedToken: "token", tools: [] });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    registerBridgeAdapter(
      adapter({
        localName: "google_gmail_drafts_list",
        googleTool: "list_drafts",
        parity: "exact",
        supportsArgs: () => false,
      }),
    );

    mocks.getClient.mockReset();
    const { client } = await listRegistered({ mode: "google-mcp", mcpVariant: "v1self" });
    try {
      const result = await client.callTool({
        name: "google_gmail_drafts_list",
        arguments: {},
      });
      expect((result.content as { type: string; text: string }[])[0]?.text).toContain("Error");
      expect(mocks.getClient).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("auto mode serves an adapterless tool from REST, not the bridge", async () => {
    mock = await startMockGoogleMcp({ expectedToken: "token", tools: [] });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    registerBridgeAdapter(
      adapter({
        localName: "google_gmail_labels_list",
        googleTool: "list_labels",
        parity: "exact",
      }),
    );

    mocks.getClient.mockRejectedValue(new Error("rest path reached"));
    const { client } = await listRegistered({ mode: "auto", mcpVariant: "v1self" });
    try {
      const result = await client.callTool({
        name: "google_calendar_list_events",
        arguments: {},
      });
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(text).toContain("rest path reached");
      expect(mocks.getClient).toHaveBeenCalled();
      expect(mock.calls).toHaveLength(0);
    } finally {
      mocks.getClient.mockReset();
      await client.close();
    }
  });
});
