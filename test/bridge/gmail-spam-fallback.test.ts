import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type BridgedToolAdapter,
  executeBridgedTool,
  GMAIL_SPAM_REST_FALLBACK_TOOLS,
  isSpamRestFallbackEligible,
} from "../../src/bridge/adapter.js";
import { GmailReadAdapters } from "../../src/bridge/adapters/gmail-read.js";
import { GmailWriteAdapters } from "../../src/bridge/adapters/gmail-write.js";
import {
  BridgeElicitationUnsupportedError,
  BridgeToolError,
  isGmailSpamRefusal,
} from "../../src/bridge/errors.js";
import { GOOGLE_ONLY_TOOLS } from "../../src/bridge/google-only-tools.js";
import { resetBridgeRegistry } from "../../src/bridge/registry.js";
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

describe("Gmail Spam refusal fallback in auto mode", () => {
  let mock: MockGoogleMcp | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    delete process.env.GOOGLE_MCP_SPAM_REST_FALLBACK;
    resetBridgeRegistry();
    mocks.getClient.mockClear();
    mocks.trash.mockClear();
    mocks.untrash.mockClear();
    mocks.modify.mockClear();
    mocks.get.mockClear();
    await mock?.close();
    mock = undefined;
  });

  async function startRefusingMock(text: string, toolNames = ["trash_message"]) {
    mock = await startMockGoogleMcp({
      expectedToken: "token",
      tools: toolNames.map((name) => ({
        name,
        handler: () => ({
          isError: true,
          content: [{ type: "text", text }],
        }),
      })),
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
  }

  it("falls back for trash and strips the full Message resource", async () => {
    await startRefusingMock("I can't use spam messages.");
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_trash",
        arguments: { id: "m1" },
      });
      const text = resultText(result);
      expect(JSON.parse(text)).toEqual({ id: "m1", labelIds: ["TRASH"] });
      expect(text).not.toContain("MARKER_");
      expect(mocks.getClient).toHaveBeenCalledTimes(1);
      expect(mocks.trash).toHaveBeenCalledWith({ userId: "me", id: "m1" });
    } finally {
      await client.close();
    }
  });

  it("falls back for untrash with stripped metadata", async () => {
    await startRefusingMock("I can't use spam messages.", ["untrash_message"]);
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_untrash",
        arguments: { id: "m1" },
      });
      const text = resultText(result);
      expect(JSON.parse(text)).toEqual({ id: "m1", labelIds: ["INBOX"] });
      expect(text).not.toContain("MARKER_");
      expect(mocks.untrash).toHaveBeenCalledWith({ userId: "me", id: "m1" });
    } finally {
      await client.close();
    }
  });

  it("falls back for modify with stripped metadata", async () => {
    await startRefusingMock("I can't use spam messages.", ["update_message_labels"]);
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_modify",
        arguments: { id: "m1", removeLabels: ["UNREAD"] },
      });
      const text = resultText(result);
      expect(JSON.parse(text)).toEqual({ id: "m1", labelIds: ["INBOX"] });
      expect(text).not.toContain("MARKER_");
      expect(mocks.modify).toHaveBeenCalledWith({
        userId: "me",
        id: "m1",
        requestBody: { addLabelIds: [], removeLabelIds: ["UNREAD"] },
      });
    } finally {
      await client.close();
    }
  });

  it("keeps the refusal on the read-only google_gmail_get adapter", async () => {
    await startRefusingMock("I can't use spam messages.", ["get_message"]);
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_get",
        arguments: { id: "m1" },
      });
      expect(resultText(result)).toContain("spam messages");
      expect(mocks.getClient).not.toHaveBeenCalled();
      expect(mocks.get).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("keeps the refusal on a Google-only Gmail write without using the dummy handler", async () => {
    await startRefusingMock("I can't use spam messages.", ["unmark_message_spam"]);
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_unmark_message_spam",
        arguments: { messageId: "m1" },
      });
      const text = resultText(result);
      expect(text).toContain("spam messages");
      expect(text).not.toContain("served through Google MCP");
      expect(mocks.getClient).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it("does not fall back when google_gmail_modify tries to remove the SPAM label", async () => {
    await startRefusingMock("I can't use spam messages.", ["update_message_labels"]);
    const client = await connect({ mode: "auto", mcpVariant: "v1" });
    try {
      const result = await client.callTool({
        name: "google_gmail_modify",
        arguments: { id: "m1", removeLabels: ["SPAM"] },
      });
      expect(resultText(result)).toContain("--mode rest");
      expect(mock.calls).toHaveLength(0);
      expect(mocks.getClient).not.toHaveBeenCalled();
      expect(mocks.modify).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it.each(["off", "false", "0", "no", " OFF ", "False"])(
    "does not fall back when GOOGLE_MCP_SPAM_REST_FALLBACK is %j",
    async (value) => {
      process.env.GOOGLE_MCP_SPAM_REST_FALLBACK = value;
      await startRefusingMock("I can't use spam messages.");
      resetBridgeRegistry();
      const client = await connect({ mode: "auto", mcpVariant: "v1" });
      try {
        const result = await client.callTool({
          name: "google_gmail_trash",
          arguments: { id: "m1" },
        });
        expect(resultText(result)).toContain("spam messages");
        expect(mocks.getClient).not.toHaveBeenCalled();
        expect(mocks.trash).not.toHaveBeenCalled();
      } finally {
        await client.close();
      }
    },
  );

  it.each(["on", " true ", "1", "yes"])(
    "falls back in auto mode when GOOGLE_MCP_SPAM_REST_FALLBACK is %j",
    async (value) => {
      process.env.GOOGLE_MCP_SPAM_REST_FALLBACK = value;
      await startRefusingMock("I can't use spam messages.");
      const client = await connect({ mode: "auto", mcpVariant: "v1" });
      try {
        const result = await client.callTool({
          name: "google_gmail_trash",
          arguments: { id: "m1" },
        });
        expect(JSON.parse(resultText(result))).toEqual({ id: "m1", labelIds: ["TRASH"] });
        expect(mocks.trash).toHaveBeenCalledWith({ userId: "me", id: "m1" });
      } finally {
        await client.close();
      }
    },
  );

  it.each([undefined, "on", " true ", "1", "yes"])(
    "keeps strict google-mcp mode on the refusal with env %j",
    async (value) => {
      if (value !== undefined) process.env.GOOGLE_MCP_SPAM_REST_FALLBACK = value;
      await startRefusingMock("I can't use spam messages.");
      const client = await connect({ mode: "google-mcp", mcpVariant: "v1" });
      try {
        const result = await client.callTool({
          name: "google_gmail_trash",
          arguments: { id: "m1" },
        });
        expect(resultText(result)).toContain("spam messages");
        expect(mocks.getClient).not.toHaveBeenCalled();
        expect(mocks.trash).not.toHaveBeenCalled();
      } finally {
        await client.close();
      }
    },
  );

  it("fails startup on an unknown GOOGLE_MCP_SPAM_REST_FALLBACK value", () => {
    process.env.GOOGLE_MCP_SPAM_REST_FALLBACK = "maybe";
    expect(() => createServer({ mode: "auto", mcpVariant: "v1" })).toThrow(
      /GOOGLE_MCP_SPAM_REST_FALLBACK/,
    );
  });

  it("reports other Google MCP errors without calling REST", async () => {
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

describe("executeBridgedTool Spam fallback gates", () => {
  type Result = { content?: unknown; isError?: unknown };

  function makeAdapter(overrides: Partial<BridgedToolAdapter> = {}): BridgedToolAdapter {
    return {
      localName: "google_gmail_trash",
      domain: "gmail",
      googleTool: "trash_message",
      readOnly: false,
      parity: "partial",
      mapArgs: (args) => args,
      ...overrides,
    };
  }

  function makeDeps(options: {
    error?: unknown;
    fallback?: () => Promise<Result>;
    enabled?: boolean | undefined;
    calls?: { count: number };
  }) {
    const calls = options.calls ?? { count: 0 };
    const callTool = async () => {
      calls.count += 1;
      throw options.error ?? new BridgeToolError("I can't use spam messages.");
    };
    const deps = {
      pool: { callTool } as never,
      variant: "v1" as const,
      resolveAccountName: async () => "default",
      ...(options.fallback === undefined ? {} : { restFallback: options.fallback }),
      ...(options.enabled === undefined ? {} : { spamRestFallbackEnabled: options.enabled }),
    };
    return { deps, calls };
  }

  function successResult(text: string): Result {
    return { content: [{ type: "text", text }] };
  }

  it("does not fall back for the real read-only google_gmail_get adapter", async () => {
    const adapter = GmailReadAdapters.find((entry) => entry.localName === "google_gmail_get");
    if (adapter === undefined) throw new Error("missing google_gmail_get adapter");
    const fallback = vi.fn(async () => successResult(JSON.stringify({ id: "m1", labelIds: [] })));
    const { deps } = makeDeps({ fallback, enabled: true });
    const result = await executeBridgedTool(
      { ...adapter, mapArgs: () => ({ messageId: "m1" }) },
      {},
      deps,
    );
    expect(result.content[0]?.text).toContain("spam messages");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("does not fall back for a Google-only adapter shape", async () => {
    const fallback = vi.fn(async () => successResult(JSON.stringify({ id: "m1" })));
    const adapter = makeAdapter({
      localName: "google_gmail_unmark_message_spam",
      googleOnly: true,
      googleTool: "unmark_message_spam",
    });
    const { deps } = makeDeps({ fallback, enabled: true });
    const result = await executeBridgedTool(adapter, {}, deps);
    expect(result.content[0]?.text).toContain("spam messages");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("does not fall back for a Gmail write outside the allowlist", async () => {
    const fallback = vi.fn(async () => successResult(JSON.stringify({ id: "m1" })));
    const adapter = makeAdapter({ localName: "google_gmail_send", googleTool: "send_message" });
    const { deps } = makeDeps({ fallback, enabled: true });
    const result = await executeBridgedTool(adapter, {}, deps);
    expect(result.content[0]?.text).toContain("spam messages");
    expect(fallback).not.toHaveBeenCalled();
  });

  it("does not fall back when the env-enabled flag is false or absent", async () => {
    for (const enabled of [false, undefined]) {
      const fallback = vi.fn(async () => successResult(JSON.stringify({ id: "m1" })));
      const { deps } = makeDeps({ fallback, enabled });
      const result = await executeBridgedTool(makeAdapter(), {}, deps);
      expect(result.content[0]?.text).toContain("spam messages");
      expect(fallback).not.toHaveBeenCalled();
    }
  });

  it("does not fall back when beforeWrite raises the refusal", async () => {
    const fallback = vi.fn(async () => successResult(JSON.stringify({ id: "m1" })));
    const pool = vi.fn();
    const adapter = makeAdapter({
      beforeWrite: async () => {
        throw new BridgeToolError("I can't use spam messages.");
      },
    });
    const result = await executeBridgedTool(
      adapter,
      {},
      {
        pool: { callTool: pool } as never,
        variant: "v1",
        resolveAccountName: async () => "default",
        restFallback: fallback,
        spamRestFallbackEnabled: true,
      },
    );
    expect(result.content[0]?.text).toContain("spam messages");
    expect(pool).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("returns a redacted error when the REST fallback rejects", async () => {
    const { deps } = makeDeps({
      fallback: async () => {
        throw new Error("REST failed Bearer SECRETTOKEN");
      },
      enabled: true,
    });
    const result = await executeBridgedTool(makeAdapter(), {}, deps);
    const text = result.content[0]?.text ?? "";
    expect(text).toMatch(/^Error:/);
    expect(text).not.toContain("SECRETTOKEN");
    expect(text).not.toContain('"id"');
  });

  it("does not fall back when the error comes from mapResult after the upstream call", async () => {
    const fallback = vi.fn(async () => successResult(JSON.stringify({ id: "m1" })));
    const calls = { count: 0 };
    const adapter = makeAdapter({
      mapResult: () => {
        throw new BridgeToolError("I can't use spam messages.");
      },
    });
    const deps = {
      pool: {
        callTool: async () => {
          calls.count += 1;
          return { content: [{ type: "text", text: JSON.stringify({ id: "m1" }) }] };
        },
      } as never,
      variant: "v1" as const,
      resolveAccountName: async () => "default",
      restFallback: fallback,
      spamRestFallbackEnabled: true,
    };
    const result = await executeBridgedTool(adapter, {}, deps);
    expect(result.content[0]?.text).toContain("spam messages");
    expect(calls.count).toBe(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("does not fall back on an elicitation-unsupported error or a plain Error", async () => {
    for (const error of [
      new BridgeElicitationUnsupportedError(),
      new Error("I can't use spam messages."),
    ]) {
      const fallback = vi.fn(async () => successResult(JSON.stringify({ id: "m1" })));
      const { deps } = makeDeps({ fallback, enabled: true, error });
      const result = await executeBridgedTool(makeAdapter(), {}, deps);
      expect(result.content[0]?.text).toContain("Error");
      expect(fallback).not.toHaveBeenCalled();
    }
  });

  it("keeps only id and string-array labelIds from a handler success", async () => {
    const fallback = async () =>
      successResult(
        JSON.stringify({
          id: "m1",
          labelIds: ["TRASH"],
          snippet: "MARKER_SNIPPET",
          payload: { headers: [{ name: "Subject", value: "MARKER_HEADER" }] },
        }),
      );
    const { deps } = makeDeps({ fallback, enabled: true });
    const result = await executeBridgedTool(makeAdapter(), {}, deps);
    const text = result.content[0]?.text ?? "";
    expect(JSON.parse(text)).toEqual({ id: "m1", labelIds: ["TRASH"] });
    expect(text).not.toContain("MARKER_");
  });

  it.each([
    ["labelIds absent", JSON.stringify({ id: "m1" }), { id: "m1" }],
    ["labelIds not an array", JSON.stringify({ id: "m1", labelIds: "TRASH" }), { id: "m1" }],
    [
      "labelIds with a non-string entry",
      JSON.stringify({ id: "m1", labelIds: ["TRASH", 7] }),
      { id: "m1" },
    ],
  ])("handles %s", async (_name, payload, expected) => {
    const { deps } = makeDeps({
      fallback: async () => successResult(payload),
      enabled: true,
    });
    const result = await executeBridgedTool(makeAdapter(), {}, deps);
    expect(JSON.parse(result.content[0]?.text ?? "{}")).toEqual(expected);
  });

  it.each([
    ["an array", JSON.stringify([{ id: "m1", snippet: "MARKER_ARRAY" }])],
    ["a JSON string", JSON.stringify("MARKER_STRING")],
    ["null", "null"],
    ["an object without id", JSON.stringify({ snippet: "MARKER_NO_ID" })],
    ["an object-valued id", JSON.stringify({ id: { snippet: "MARKER_OBJECT_ID" } })],
    ["an empty id", JSON.stringify({ id: "", snippet: "MARKER_EMPTY_ID" })],
    ["non-JSON text", "MARKER_PLAIN"],
  ])("turns %s into a fixed generic error without echoing handler text", async (_name, payload) => {
    const { deps } = makeDeps({
      fallback: async () => successResult(payload),
      enabled: true,
    });
    const result = await executeBridgedTool(makeAdapter(), {}, deps);
    const text = result.content[0]?.text ?? "";
    expect(text).toContain("Error");
    expect(text).not.toContain("MARKER_");
  });

  it("rejects multi-block, empty, and non-text handler results without echoing them", async () => {
    const shapes: Result[] = [
      {
        content: [
          { type: "text", text: JSON.stringify({ id: "m1" }) },
          { type: "text", text: "MARKER_SECOND_BLOCK" },
        ],
      },
      { content: [] },
      { content: [{ type: "image", text: "MARKER_IMAGE" }] },
    ];
    for (const shape of shapes) {
      const { deps } = makeDeps({ fallback: async () => shape, enabled: true });
      const result = await executeBridgedTool(makeAdapter(), {}, deps);
      const text = result.content[0]?.text ?? "";
      expect(text).toContain("Error");
      expect(text).not.toContain("MARKER_");
    }
  });

  it("keeps handler error results as errors and redacts bearer tokens", async () => {
    for (const shape of [
      {
        isError: true,
        content: [{ type: "text", text: "Error: Bearer SECRETTOKEN failed" }],
      },
      { content: [{ type: "text", text: "Error: Bearer SECRETTOKEN failed" }] },
    ]) {
      const { deps } = makeDeps({ fallback: async () => shape, enabled: true });
      const result = await executeBridgedTool(makeAdapter(), {}, deps);
      const text = result.content[0]?.text ?? "";
      expect(text).toMatch(/^Error:/);
      expect(text).not.toContain("SECRETTOKEN");
      expect(text).not.toContain('"id"');
    }
  });

  it("allowlists exactly the trash, untrash, and modify Gmail adapters", () => {
    const gmailAdapters = [
      ...GmailReadAdapters,
      ...GmailWriteAdapters,
      ...GOOGLE_ONLY_TOOLS.filter((tool) => tool.domain === "gmail").map((tool) => ({
        localName: tool.localName,
        domain: tool.domain,
        readOnly: tool.readOnly,
        googleOnly: true,
      })),
    ];
    const eligible = gmailAdapters
      .filter((adapter) =>
        isSpamRestFallbackEligible(adapter, {
          spamRestFallbackEnabled: true,
          restFallback: async () => successResult(JSON.stringify({ id: "m1" })),
        }),
      )
      .map((adapter) => adapter.localName)
      .sort();
    expect(eligible).toEqual([...GMAIL_SPAM_REST_FALLBACK_TOOLS].sort());
    expect(eligible).toEqual(["google_gmail_modify", "google_gmail_trash", "google_gmail_untrash"]);
  });
});
