// Send confirmation: google_gmail_send, google_gmail_reply, and
// google_gmail_drafts_send ask the connected host through MCP form
// elicitation before anything is sent, on every backend (REST and bridged).
// A decline, a cancel, or a host that cannot render the form refuses the
// send. GOOGLE_MCP_SEND_CONFIRMATION=off is the operator opt-out.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  type ElicitRequestFormParams,
  ElicitRequestSchema,
  type ElicitResult,
} from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetBridgeRegistry } from "../src/bridge/registry.js";
import { sendConfirmationEnabled } from "../src/util/send-confirmation.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "./helpers/mock-google-mcp.js";

const mocks = vi.hoisted(() => ({
  messageSend: vi.fn(),
  messageGet: vi.fn(),
  draftGet: vi.fn(),
  draftSend: vi.fn(),
  getClient: vi.fn(async () => ({ fake: true })),
  getAccessToken: vi.fn(async () => "token"),
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
}));

vi.mock("googleapis", () => ({
  google: {
    gmail: vi.fn(() => ({
      users: {
        messages: { send: mocks.messageSend, get: mocks.messageGet },
        drafts: { get: mocks.draftGet, send: mocks.draftSend },
      },
    })),
  },
}));

vi.mock("../src/auth/manager.js", () => ({
  authManager: {
    getClient: mocks.getClient,
    getAccessToken: mocks.getAccessToken,
    resolveAccount: mocks.resolveAccount,
  },
}));

import { createServer } from "../src/server.js";

const SEND = { action: "accept", content: { decision: "send" } } as ElicitResult;

function gmailMessageData(overrides: {
  id?: string;
  subject?: string;
  from?: string;
  to?: string;
  body?: string;
}) {
  return {
    data: {
      id: overrides.id ?? "m1",
      threadId: "t1",
      payload: {
        headers: [
          { name: "From", value: overrides.from ?? "Bob <bob@example.com>" },
          { name: "To", value: overrides.to ?? "me@example.com" },
          { name: "Subject", value: overrides.subject ?? "Hello" },
        ],
        body: {
          data: Buffer.from(overrides.body ?? "original body", "utf8").toString("base64url"),
        },
        parts: [],
      },
    },
  };
}

interface HostSetup {
  call: (name: string, args: Record<string, unknown>) => Promise<string>;
  prompts: ElicitRequestFormParams[];
  close: () => Promise<void>;
}

async function setupRest(options: { elicitation: boolean; decision?: ElicitResult }) {
  const serverSide = createServer({ mode: "rest" });
  const host = new Client(
    { name: "send-confirmation-test-host", version: "0.0.0" },
    { capabilities: options.elicitation ? { elicitation: { form: {} } } : {} },
  );
  const prompts: ElicitRequestFormParams[] = [];
  if (options.elicitation) {
    host.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params as ElicitRequestFormParams);
      return options.decision ?? SEND;
    });
  }
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await serverSide.connect(serverTransport);
  await host.connect(clientTransport);
  return {
    prompts,
    call: async (name: string, args: Record<string, unknown>) => {
      const result = await host.callTool({ name, arguments: args });
      return (result.content as { type: string; text: string }[])[0]?.text ?? "";
    },
    close: async () => {
      await host.close();
    },
  } satisfies HostSetup;
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.GOOGLE_MCP_SEND_CONFIRMATION;
  mocks.messageSend.mockResolvedValue({ data: { id: "sent-1", threadId: "t1" } });
  mocks.messageGet.mockResolvedValue(gmailMessageData({ subject: "Lunch?", body: "hi there" }));
  mocks.draftSend.mockResolvedValue({ data: { id: "sent-draft-1", threadId: "t1" } });
  mocks.draftGet.mockResolvedValue({
    data: {
      id: "d1",
      message: gmailMessageData({
        subject: "Draft subject",
        to: "carol@example.com",
        body: "draft body",
      }).data,
    },
  });
});

afterEach(() => {
  delete process.env.GOOGLE_MCP_SEND_CONFIRMATION;
  delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
  resetBridgeRegistry();
});

describe("send confirmation (REST backend)", () => {
  it("sends after the user accepts, showing recipients, subject, and body", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "See attached.",
        bodyType: "text",
      });
      expect(text).toContain("sent-1");
      expect(mocks.messageSend).toHaveBeenCalledTimes(1);
      expect(test.prompts).toHaveLength(1);
      expect(test.prompts[0]?.message).toContain("Account: default");
      expect(test.prompts[0]?.message).toContain("alice@example.com");
      expect(test.prompts[0]?.message).toContain("Report");
      expect(test.prompts[0]?.message).toContain("See attached.");
      expect(test.prompts[0]?.requestedSchema).toMatchObject({
        properties: {
          decision: { type: "string", enum: ["send", "do_not_send"] },
        },
        required: ["decision"],
      });
    } finally {
      await test.close();
    }
  });

  it("does not send when the user declines the prompt", async () => {
    const test = await setupRest({ elicitation: true, decision: { action: "decline" } });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "See attached.",
        bodyType: "text",
      });
      expect(text).toContain("not sent");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("does not send when the user cancels the prompt", async () => {
    const test = await setupRest({ elicitation: true, decision: { action: "cancel" } });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "See attached.",
        bodyType: "text",
      });
      expect(text).toContain("not sent");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("does not send when the user accepts with do_not_send", async () => {
    const test = await setupRest({
      elicitation: true,
      decision: { action: "accept", content: { decision: "do_not_send" } },
    });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "See attached.",
        bodyType: "text",
      });
      expect(text).toContain("not sent");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("does not send when the host cannot render the form", async () => {
    const test = await setupRest({ elicitation: false });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "See attached.",
        bodyType: "text",
      });
      expect(text).toContain("not sent");
      expect(text).toContain("GOOGLE_MCP_SEND_CONFIRMATION");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("sends a draft after acceptance, showing the draft contents", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_drafts_send", { id: "d1" });
      expect(text).toContain("sent-draft-1");
      expect(mocks.draftSend).toHaveBeenCalledTimes(1);
      expect(test.prompts).toHaveLength(1);
      expect(test.prompts[0]?.message).toContain("Draft subject");
      expect(test.prompts[0]?.message).toContain("carol@example.com");
      expect(test.prompts[0]?.message).toContain("draft body");
    } finally {
      await test.close();
    }
  });

  it("does not send a draft it could not read for the prompt", async () => {
    mocks.draftGet.mockRejectedValue(new Error("no such draft"));
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_drafts_send", { id: "d1" });
      expect(text).toContain("not sent");
      expect(mocks.draftSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("sends a reply after acceptance, showing the original subject", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_reply", {
        threadId: "t1",
        messageId: "m1",
        body: "Sounds good.",
        bodyType: "text",
      });
      expect(text).toContain("sent-1");
      expect(mocks.messageSend).toHaveBeenCalledTimes(1);
      expect(test.prompts[0]?.message).toContain("Bob <bob@example.com>");
      expect(test.prompts[0]?.message).toContain("Lunch?");
      expect(test.prompts[0]?.message).toContain("Sounds good.");
    } finally {
      await test.close();
    }
  });

  it("refuses a raw REST send through google_rest_call", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_rest_call", {
        method: "gmail.users.messages.send",
        body: { raw: "x" },
      });
      expect(text).toContain("google_gmail_send");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });
});

describe("send confirmation (bridged backend)", () => {
  async function setupBridged(decision?: ElicitResult) {
    const mock: MockGoogleMcp = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: "send_message",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ id: "bridged-1", threadId: "t1" }) }],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    const serverSide = createServer({ mode: "auto", mcpVariant: "v1" });
    const host = new Client(
      { name: "send-confirmation-bridge-host", version: "0.0.0" },
      { capabilities: { elicitation: { form: {} } } },
    );
    const prompts: ElicitRequestFormParams[] = [];
    host.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params as ElicitRequestFormParams);
      return decision ?? SEND;
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await serverSide.connect(serverTransport);
    await host.connect(clientTransport);
    return {
      mock,
      prompts,
      call: async () => {
        const result = await host.callTool({
          name: "google_gmail_send",
          arguments: {
            to: "alice@example.com",
            subject: "Report",
            body: "See attached.",
            bodyType: "text",
          },
        });
        return (result.content as { type: string; text: string }[])[0]?.text ?? "";
      },
      close: async () => {
        await host.close();
        await mock.close();
      },
    };
  }

  it("asks before calling Google and sends on acceptance", async () => {
    const test = await setupBridged();
    try {
      const text = await test.call();
      expect(text).toContain("bridged-1");
      expect(test.mock.calls.map((c) => c.name)).toEqual(["send_message"]);
      expect(test.prompts).toHaveLength(1);
    } finally {
      await test.close();
    }
  });

  it("never calls Google when the user declines", async () => {
    const test = await setupBridged({ action: "decline" });
    try {
      const text = await test.call();
      expect(text).toContain("not sent");
      expect(test.mock.calls).toHaveLength(0);
    } finally {
      await test.close();
    }
  });
});

describe("GOOGLE_MCP_SEND_CONFIRMATION parsing", () => {
  it.each([
    [undefined, true],
    ["", true],
    ["on", true],
    ["yes", true],
    ["1", true],
    ["off", false],
    ["no", false],
    ["0", false],
  ])("value %j enables confirmation: %s", (raw, expected) => {
    expect(sendConfirmationEnabled(raw)).toBe(expected);
  });

  it("rejects an unknown value at startup", () => {
    expect(() => sendConfirmationEnabled("sometimes")).toThrow(/GOOGLE_MCP_SEND_CONFIRMATION/);
  });
});
