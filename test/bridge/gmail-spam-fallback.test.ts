import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type BridgedToolAdapter, executeBridgedTool } from "../../src/bridge/adapter.js";
import { BridgeToolError, isGmailSpamRefusal } from "../../src/bridge/errors.js";
import { resetBridgeRegistry } from "../../src/bridge/registry.js";
import { createServer } from "../../src/server.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

const mocks = vi.hoisted(() => ({
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
  getAccessToken: vi.fn(async () => "token"),
  getClient: vi.fn(async () => ({}) as never),
  trash: vi.fn(async () => ({ data: { id: "m1", labelIds: ["TRASH"] } })),
}));

vi.mock("../../src/auth/manager.js", () => ({ authManager: mocks }));
vi.mock("googleapis", () => ({
  google: {
    gmail: vi.fn(() => ({
      users: { messages: { trash: mocks.trash } },
    })),
  },
}));

async function connect(options: Parameters<typeof createServer>[0]) {
  const server = createServer(options);
  const client = new Client({ name: "gmail-spam-fallback-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

function resultText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as { type: string; text: string }[];
  return content[0]?.text ?? "";
}

describe("Gmail Spam refusal fallback", () => {
  let mock: MockGoogleMcp | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    resetBridgeRegistry();
    mocks.getClient.mockClear();
    mocks.trash.mockClear();
    await mock?.close();
    mock = undefined;
  });

  async function startRefusingMock(text: string) {
    mock = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: "trash_message",
          handler: () => ({
            isError: true,
            content: [{ type: "text", text }],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
  }

  it("auto mode falls back to the REST handler when Google MCP refuses a Spam message", async () => {
    await startRefusingMock("I can't use spam messages.");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(JSON.parse(resultText(result))).toEqual({ id: "m1", labelIds: ["TRASH"] });
      expect(mocks.getClient).toHaveBeenCalledTimes(1);
      expect(mocks.trash).toHaveBeenCalledWith({ userId: "me", id: "m1" });
    } finally {
      await client.close();
    }
  });

  it("strict google-mcp mode reports the Spam refusal without calling REST", async () => {
    await startRefusingMock("I can't use spam messages.");
    const client = await connect({ mode: "google-mcp", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(resultText(result)).toContain("Error");
      expect(mocks.getClient).not.toHaveBeenCalled();
      expect(mocks.trash).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("auto mode reports other Google MCP errors without calling REST", async () => {
    await startRefusingMock("upstream unavailable");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(resultText(result)).toContain("Error");
      expect(mocks.getClient).not.toHaveBeenCalled();
      expect(mocks.trash).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });
});

describe("isGmailSpamRefusal", () => {
  it.each([
    "I can't use spam messages.",
    "I can't use spam messages",
    "I can’t use spam messages.",
    "I CAN'T USE SPAM MESSAGES.",
    "  I can't use spam messages.\n",
  ])("accepts the refusal variant %j", (text) => {
    expect(isGmailSpamRefusal(new BridgeToolError(text))).toBe(true);
  });

  it.each([
    "I cant use spam messages.",
    "I can't use spam messages. Please try again.",
    "upstream unavailable",
  ])("rejects the non-matching text %j", (text) => {
    expect(isGmailSpamRefusal(new BridgeToolError(text))).toBe(false);
  });

  it("rejects a non-BridgeToolError carrying the same text", () => {
    expect(isGmailSpamRefusal(new Error("I can't use spam messages."))).toBe(false);
  });
});

describe("executeBridgedTool spam fallback gates", () => {
  function fakeAdapter(domain: BridgedToolAdapter["domain"]): BridgedToolAdapter {
    return {
      localName: `google_${domain}_tool`,
      domain,
      googleTool: "any_tool",
      readOnly: false,
      parity: "partial",
      mapArgs: (args) => args,
    };
  }

  function deps(restFallback?: () => Promise<{ content: { type: string; text: string }[] }>) {
    return {
      pool: {
        callTool: async () => {
          throw new BridgeToolError("I can't use spam messages.");
        },
      } as never,
      variant: "v1" as const,
      resolveAccountName: async () => "default",
      ...(restFallback === undefined ? {} : { restFallback }),
    };
  }

  it("does not fall back outside the Gmail domain", async () => {
    const restFallback = vi.fn();
    const result = await executeBridgedTool(fakeAdapter("calendar"), {}, deps(restFallback));
    expect(result.content[0]?.text).toContain("Error");
    expect(restFallback).not.toHaveBeenCalled();
  });

  it("reports the refusal when no REST fallback is supplied", async () => {
    const result = await executeBridgedTool(fakeAdapter("gmail"), {}, deps());
    expect(result.content[0]?.text).toContain("spam messages");
  });
});
