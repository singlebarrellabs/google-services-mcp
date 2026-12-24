import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer } from "../../src/server.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

const mocks = vi.hoisted(() => ({
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
  getAccessToken: vi.fn(async () => "token"),
  getClient: vi.fn(async () => ({}) as never),
  trash: vi.fn(async () => ({
    data: {
      id: "m1",
      labelIds: ["TRASH"],
      snippet: "MARKER_SNIPPET",
      payload: {
        headers: [{ name: "Subject", value: "MARKER_HEADER" }],
        body: { data: "MARKER_BODY" },
      },
    },
  })),
  untrash: vi.fn(async () => ({
    data: { id: "m1", labelIds: ["INBOX"], snippet: "MARKER_UNTRASH_SNIPPET" },
  })),
  modify: vi.fn(async () => ({
    data: {
      id: "m1",
      labelIds: ["INBOX"],
      snippet: "MARKER_MODIFY_SNIPPET",
      payload: { body: { data: "MARKER_MODIFY_BODY" } },
    },
  })),
  get: vi.fn(async () => ({ data: { id: "m1", snippet: "MARKER_GET_SNIPPET" } })),
}));

vi.mock("../../src/auth/manager.js", () => ({ authManager: mocks }));
vi.mock("googleapis", () => ({
  google: {
    gmail: vi.fn(() => ({
      users: {
        messages: {
          trash: mocks.trash,
          untrash: mocks.untrash,
          modify: mocks.modify,
          get: mocks.get,
        },
      },
    })),
  },
}));

async function connect(options: Parameters<typeof createServer>[0]) {
  const server = createServer(options);
  const client = new Client({ name: "gmail-rest-in-auto-test", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

function resultText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as { type: string; text: string }[];
  return content[0]?.text ?? "";
}

const RECOVERABLE_WRITES = [
  [
    "google_gmail_trash",
    "trash_message",
    { id: "m1" },
    { userId: "me", id: "m1" },
    { id: "m1", labelIds: ["TRASH"] },
    "MARKER_SNIPPET",
  ],
  [
    "google_gmail_untrash",
    "untrash_message",
    { id: "m1" },
    { userId: "me", id: "m1" },
    { id: "m1", labelIds: ["INBOX"] },
    "MARKER_UNTRASH_SNIPPET",
  ],
  [
    "google_gmail_modify",
    "update_message_labels",
    { id: "m1", removeLabels: ["UNREAD"] },
    { userId: "me", id: "m1", requestBody: { addLabelIds: [], removeLabelIds: ["UNREAD"] } },
    { id: "m1", labelIds: ["INBOX"] },
    "MARKER_MODIFY_SNIPPET",
  ],
  [
    "google_gmail_modify",
    "update_message_labels",
    { id: "m1", addLabels: ["TRASH"], removeLabels: ["SPAM"] },
    {
      userId: "me",
      id: "m1",
      requestBody: { addLabelIds: ["TRASH"], removeLabelIds: ["SPAM"] },
    },
    { id: "m1", labelIds: ["INBOX"] },
    "MARKER_MODIFY_SNIPPET",
  ],
] as const;

describe("Gmail recoverable writes on REST with explicit opt-in", () => {
  let mock: MockGoogleMcp | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    delete process.env.GOOGLE_MCP_GMAIL_REST_WRITES;
    delete process.env.GOOGLE_MCP_SPAM_REST_FALLBACK;
    mocks.getClient.mockClear();
    mocks.trash.mockClear();
    mocks.untrash.mockClear();
    mocks.modify.mockClear();
    mocks.get.mockClear();
    await mock?.close();
    mock = undefined;
  });

  async function startGoogleMcp(toolName: string) {
    mock = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: toolName,
          handler: () => ({
            content: [
              {
                type: "text",
                text: JSON.stringify({ id: "m1", labelIds: ["TRASH"] }),
              },
            ],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
  }

  it.each(RECOVERABLE_WRITES)(
    "%s runs its REST handler and strips message content when enabled",
    async (toolName, googleTool, args, restCall, expected, marker) => {
      process.env.GOOGLE_MCP_GMAIL_REST_WRITES = "on";
      await startGoogleMcp(googleTool);
      const client = await connect({ mode: "auto", mcpVariant: "v1" });
      try {
        const result = await client.callTool({ name: toolName, arguments: args });
        const text = resultText(result);
        expect(JSON.parse(text)).toEqual(expected);
        expect(text).not.toContain(marker);
        expect(text).not.toContain("MARKER_");
        expect(mocks.getClient).toHaveBeenCalledTimes(1);
        const restMock =
          toolName === "google_gmail_trash"
            ? mocks.trash
            : toolName === "google_gmail_untrash"
              ? mocks.untrash
              : mocks.modify;
        expect(restMock).toHaveBeenCalledWith(restCall);
        expect(mock?.calls).toHaveLength(0);
      } finally {
        await client.close();
      }
    },
  );

  it.each(RECOVERABLE_WRITES)(
    "%s returns only {id, labelIds} from REST in rest mode",
    async (toolName, _googleTool, args, restCall, expected) => {
      const client = await connect({ mode: "rest", mcpVariant: "v1" });
      try {
        const result = await client.callTool({ name: toolName, arguments: args });
        const text = resultText(result);
        expect(JSON.parse(text)).toEqual(expected);
        expect(text).not.toContain("MARKER_");
        const restMock =
          toolName === "google_gmail_trash"
            ? mocks.trash
            : toolName === "google_gmail_untrash"
              ? mocks.untrash
              : mocks.modify;
        expect(restMock).toHaveBeenCalledWith(restCall);
      } finally {
        await client.close();
      }
    },
  );

  it("keeps other Gmail tools on Google MCP", async () => {
    await startGoogleMcp("get_message");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_get",
        arguments: { id: "m1" },
      });
      expect(resultText(result)).toContain("m1");
      expect(mock?.calls).toHaveLength(1);
      expect(mock?.calls[0]?.name).toBe("get_message");
      expect(mocks.get).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("redacts token-shaped REST failures", async () => {
    process.env.GOOGLE_MCP_GMAIL_REST_WRITES = "on";
    mocks.trash.mockRejectedValueOnce(new Error("request failed with Bearer SECRETTOKEN"));
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      const text = resultText(result);
      expect(text).toContain("[redacted]");
      expect(text).not.toContain("SECRETTOKEN");
    } finally {
      await client.close();
    }
  });

  it("keeps trash on Google MCP by default when neither variable is set", async () => {
    await startGoogleMcp("trash_message");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(JSON.parse(resultText(result))).toEqual({ id: "m1", labelIds: ["TRASH"] });
      expect(mock?.calls).toHaveLength(1);
      expect(mock?.calls[0]?.name).toBe("trash_message");
      expect(mocks.trash).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it.each([
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "off", true],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "false", true],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "0", true],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "no", true],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", " OFF ", true],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "False", true],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "on", false],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", " ON ", false],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", " true ", false],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "1", false],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "yes", false],
    ["GOOGLE_MCP_GMAIL_REST_WRITES", "", true],
    ["GOOGLE_MCP_SPAM_REST_FALLBACK", "off", true],
    ["GOOGLE_MCP_SPAM_REST_FALLBACK", " False ", true],
    ["GOOGLE_MCP_SPAM_REST_FALLBACK", "on", false],
    ["GOOGLE_MCP_SPAM_REST_FALLBACK", " YES ", false],
    ["GOOGLE_MCP_SPAM_REST_FALLBACK", "", true],
  ] as const)("env %s=%j routes trash to %s", async (envName, value, usesGoogleMcp) => {
    process.env[envName] = value;
    await startGoogleMcp("trash_message");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(JSON.parse(resultText(result))).toEqual({ id: "m1", labelIds: ["TRASH"] });
      if (usesGoogleMcp) {
        expect(mock?.calls).toHaveLength(1);
        expect(mock?.calls[0]?.name).toBe("trash_message");
        expect(mocks.trash).not.toHaveBeenCalled();
      } else {
        expect(mock?.calls).toHaveLength(0);
        expect(mocks.trash).toHaveBeenCalledWith({ userId: "me", id: "m1" });
      }
    } finally {
      await client.close();
    }
  });

  it("gives GOOGLE_MCP_GMAIL_REST_WRITES precedence over the legacy name", async () => {
    process.env.GOOGLE_MCP_GMAIL_REST_WRITES = "on";
    process.env.GOOGLE_MCP_SPAM_REST_FALLBACK = "off";
    await startGoogleMcp("trash_message");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(JSON.parse(resultText(result))).toEqual({ id: "m1", labelIds: ["TRASH"] });
      expect(mock?.calls).toHaveLength(0);
      expect(mocks.trash).toHaveBeenCalledWith({ userId: "me", id: "m1" });
    } finally {
      await client.close();
    }
  });

  it("uses the legacy name when the new name is empty", async () => {
    process.env.GOOGLE_MCP_GMAIL_REST_WRITES = "  ";
    process.env.GOOGLE_MCP_SPAM_REST_FALLBACK = "on";
    await startGoogleMcp("trash_message");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(JSON.parse(resultText(result))).toEqual({ id: "m1", labelIds: ["TRASH"] });
      expect(mock?.calls).toHaveLength(0);
      expect(mocks.trash).toHaveBeenCalledWith({ userId: "me", id: "m1" });
    } finally {
      await client.close();
    }
  });

  it("fails startup on an unknown GOOGLE_MCP_SPAM_REST_FALLBACK value", () => {
    process.env.GOOGLE_MCP_SPAM_REST_FALLBACK = "maybe";
    expect(() => createServer({ mode: "auto", mcpVariant: "v1" })).toThrow(
      /GOOGLE_MCP_SPAM_REST_FALLBACK/,
    );
  });

  it("uses Google MCP in strict google-mcp mode even when REST writes are enabled", async () => {
    process.env.GOOGLE_MCP_GMAIL_REST_WRITES = "on";
    await startGoogleMcp("trash_message");
    const client = await connect({ mode: "google-mcp", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      expect(JSON.parse(resultText(result))).toEqual({ id: "m1", labelIds: ["TRASH"] });
      expect(mock?.calls).toHaveLength(1);
      expect(mocks.getClient).not.toHaveBeenCalled();
      expect(mocks.trash).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("fails startup on an unknown GOOGLE_MCP_GMAIL_REST_WRITES value", () => {
    process.env.GOOGLE_MCP_GMAIL_REST_WRITES = "maybe";
    expect(() => createServer({ mode: "auto", mcpVariant: "v1" })).toThrow(
      /GOOGLE_MCP_GMAIL_REST_WRITES/,
    );
  });
});
