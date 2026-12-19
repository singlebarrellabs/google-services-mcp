import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GOOGLE_ONLY_TOOLS, googleOnlyInputSchema } from "../../src/bridge/google-only.js";
import { createServer } from "../../src/server.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

const mocks = vi.hoisted(() => ({
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
  getAccessToken: vi.fn(async () => "token"),
  getClient: vi.fn(),
}));

vi.mock("../../src/auth/manager.js", () => ({ authManager: mocks }));

async function listRegistered(options: Parameters<typeof createServer>[0]) {
  const server = createServer(options);
  const client = new Client({ name: "google-only-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const { tools } = await client.listTools();
  return { client, server, tools, names: tools.map((tool) => tool.name).sort() };
}

describe("Google-only proxy manifest", () => {
  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await mocks.getClient.mockReset();
  });

  it("carries the 48 unreferenced Google MCP tools with unique names", () => {
    expect(GOOGLE_ONLY_TOOLS).toHaveLength(48);
    expect(new Set(GOOGLE_ONLY_TOOLS.map((tool) => tool.localName)).size).toBe(48);
    expect(GOOGLE_ONLY_TOOLS.filter((tool) => tool.v1Only)).toHaveLength(15);
    expect(GOOGLE_ONLY_TOOLS.map((tool) => tool.localName)).toContain("google_gmail_forward");
    expect(GOOGLE_ONLY_TOOLS.map((tool) => tool.localName)).toContain("google_chat_list_messages");
    expect(GOOGLE_ONLY_TOOLS.map((tool) => tool.localName)).toContain(
      "google_workspace_search_corpus",
    );
    expect(GOOGLE_ONLY_TOOLS.map((tool) => tool.localName)).not.toContain(
      "google_calendar_list_events",
    );
  });

  it("converts upstream JSON schema into a Zod input shape with account", () => {
    const forward = GOOGLE_ONLY_TOOLS.find((tool) => tool.localName === "google_gmail_forward");
    if (forward === undefined) throw new Error("forward proxy missing");
    const shape = googleOnlyInputSchema(forward);
    expect(Object.keys(shape)).toContain("messageId");
    expect(Object.keys(shape)).toContain("to");
    expect(Object.keys(shape)).toContain("account");
    expect(shape.messageId.safeParse("m1").success).toBe(true);
    expect(shape.messageId.safeParse(undefined).success).toBe(false);
    expect(shape.account.safeParse("work").success).toBe(true);
    expect(shape.account.safeParse(undefined).success).toBe(true);
    expect(shape.attachments?.safeParse([{ content: "aGVsbG8=" }]).success).toBe(true);
    expect(shape.attachments?.safeParse([{}]).success).toBe(false);

    const sensitive = GOOGLE_ONLY_TOOLS.find(
      (tool) => tool.localName === "google_gmail_apply_sensitive_message_label",
    );
    if (sensitive === undefined) throw new Error("sensitive label proxy missing");
    const sensitiveShape = googleOnlyInputSchema(sensitive);
    expect(sensitiveShape.labelOption.safeParse("TRASH").success).toBe(true);
    expect(sensitiveShape.labelOption.safeParse("INBOX").success).toBe(false);

    const suggest = GOOGLE_ONLY_TOOLS.find(
      (tool) => tool.localName === "google_calendar_suggest_time",
    );
    if (suggest === undefined) throw new Error("suggest_time proxy missing");
    const suggestShape = googleOnlyInputSchema(suggest);
    expect(suggestShape.durationMinutes?.safeParse(30).success).toBe(true);
    expect(suggestShape.durationMinutes?.safeParse(30.5).success).toBe(false);
  });

  it("lists the union in auto mode and the strict surface in google-mcp mode", async () => {
    const auto = await listRegistered({ mode: "auto" });
    expect(auto.names).toHaveLength(184);
    expect(auto.names).toContain("google_rest_methods");
    expect(auto.names).toContain("google_rest_call");
    for (const tool of GOOGLE_ONLY_TOOLS) expect(auto.names).toContain(tool.localName);
    await auto.client.close();
    await auto.server.close();

    const autoSelf = await listRegistered({ mode: "auto", mcpVariant: "v1self" });
    expect(autoSelf.names).toHaveLength(169);
    expect(autoSelf.names).toContain("google_chat_list_messages");
    expect(autoSelf.names).not.toContain("google_gmail_forward");
    await autoSelf.client.close();
    await autoSelf.server.close();

    const strict = await listRegistered({ mode: "google-mcp", mcpVariant: "v1" });
    expect(strict.names).toHaveLength(127);
    expect(strict.names).not.toContain("google_rest_methods");
    expect(strict.names).not.toContain("google_rest_call");
    for (const tool of GOOGLE_ONLY_TOOLS) expect(strict.names).toContain(tool.localName);
    await strict.client.close();
    await strict.server.close();

    const rest = await listRegistered({ mode: "rest" });
    expect(rest.names).toHaveLength(136);
    for (const tool of GOOGLE_ONLY_TOOLS) expect(rest.names).not.toContain(tool.localName);
    await rest.client.close();
    await rest.server.close();
  });

  it("proxies a Google-only tool with args minus account in auto mode", async () => {
    const mock: MockGoogleMcp = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: "forward",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ id: "f1", ok: true }) }],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    const { client, server } = await listRegistered({ mode: "auto" });
    try {
      const result = await client.callTool({
        name: "google_gmail_forward",
        arguments: { messageId: "m1", to: ["alice@example.com"], account: "work" },
      });
      const text = (result.content as { type: string; text: string }[])[0]?.text ?? "";
      expect(JSON.parse(text)).toEqual({ id: "f1", ok: true });
      expect(mock.calls[0]?.name).toBe("forward");
      expect(mock.calls[0]?.args).toEqual({ messageId: "m1", to: ["alice@example.com"] });
      expect(mocks.resolveAccount).toHaveBeenCalledWith("work");
      expect(mocks.getClient).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await server.close();
      await mock.close();
    }
  });
});
