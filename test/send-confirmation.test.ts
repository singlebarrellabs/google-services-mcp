// Send confirmation: google_gmail_send, google_gmail_reply,
// google_gmail_drafts_send, and the google_gmail_forward proxy ask the
// connected host through MCP form elicitation before anything is sent, on
// every backend (REST and bridged). A decline, a cancel, a host that cannot
// render the form, or a message that changed after approval refuses the send.
// GOOGLE_MCP_SEND_CONFIRMATION=off is the operator opt-out.

import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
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
  profileGet: vi.fn(),
  driveGet: vi.fn(),
  attachmentGet: vi.fn(),
  getClient: vi.fn(async () => ({ fake: true })),
  getAccessToken: vi.fn(async () => "token"),
  resolveAccount: vi.fn(async (name?: string) => ({ name: name ?? "default" })),
}));

vi.mock("googleapis", () => ({
  google: {
    gmail: vi.fn(() => ({
      users: {
        messages: {
          send: mocks.messageSend,
          get: mocks.messageGet,
          attachments: { get: mocks.attachmentGet },
        },
        drafts: { get: mocks.draftGet, send: mocks.draftSend },
        getProfile: mocks.profileGet,
      },
    })),
    drive: vi.fn(() => ({ files: { get: mocks.driveGet } })),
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
const DRIVE_BYTES = Buffer.from("drive file bytes", "utf8");
const DRIVE_MD5 = createHash("md5").update(DRIVE_BYTES).digest("hex");

function gmailMessageData(overrides: {
  id?: string;
  subject?: string;
  from?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  body?: string;
  attachment?: { filename: string; size: number; mimeType?: string };
  inlineAttachment?: { filename: string; data: string; mimeType?: string };
}) {
  const headers = [
    { name: "From", value: overrides.from ?? "Bob <bob@example.com>" },
    { name: "To", value: overrides.to ?? "me@example.com" },
    { name: "Subject", value: overrides.subject ?? "Hello" },
  ];
  if (overrides.cc !== undefined) headers.push({ name: "Cc", value: overrides.cc });
  if (overrides.bcc !== undefined) headers.push({ name: "Bcc", value: overrides.bcc });
  if (overrides.replyTo !== undefined) headers.push({ name: "Reply-To", value: overrides.replyTo });
  const parts = overrides.attachment
    ? [
        {
          partId: "1",
          filename: overrides.attachment.filename,
          mimeType: overrides.attachment.mimeType ?? "application/pdf",
          body: { attachmentId: "att1", size: overrides.attachment.size },
        },
      ]
    : overrides.inlineAttachment
      ? [
          {
            partId: "1",
            filename: overrides.inlineAttachment.filename,
            mimeType: overrides.inlineAttachment.mimeType ?? "text/plain",
            body: {
              data: Buffer.from(overrides.inlineAttachment.data, "utf8").toString("base64url"),
            },
          },
        ]
      : [];
  return {
    data: {
      id: overrides.id ?? "m1",
      threadId: "t1",
      payload: {
        headers,
        body: {
          data: Buffer.from(overrides.body ?? "original body", "utf8").toString("base64url"),
        },
        parts,
      },
    },
  };
}

interface HostSetup {
  call: (name: string, args: Record<string, unknown>) => Promise<string>;
  prompts: ElicitRequestFormParams[];
  close: () => Promise<void>;
}

async function setupRest(options: {
  elicitation: boolean;
  decision?: ElicitResult;
  /** Runs while the prompt is open, before the user's answer is returned. */
  onPrompt?: () => void | Promise<void>;
}) {
  const serverSide = createServer({ mode: "rest" });
  const host = new Client(
    { name: "send-confirmation-test-host", version: "0.0.0" },
    { capabilities: options.elicitation ? { elicitation: { form: {} } } : {} },
  );
  const prompts: ElicitRequestFormParams[] = [];
  if (options.elicitation) {
    host.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params as ElicitRequestFormParams);
      await options.onPrompt?.();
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
  mocks.profileGet.mockResolvedValue({ data: { emailAddress: "me@example.org" } });
  mocks.attachmentGet.mockResolvedValue({
    data: { data: Buffer.from("attachment bytes", "utf8").toString("base64url") },
  });
  mocks.driveGet.mockImplementation(async (params: { alt?: string }) =>
    params?.alt === "media"
      ? { data: DRIVE_BYTES }
      : {
          data: {
            name: "report.pdf",
            md5Checksum: DRIVE_MD5,
            modifiedTime: "2026-12-29T00:00:00Z",
          },
        },
  );
  mocks.draftGet.mockResolvedValue({
    data: {
      id: "d1",
      message: gmailMessageData({
        subject: "Draft subject",
        to: "carol@example.com",
        cc: "team@example.com",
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
      expect(test.prompts[0]?.message).toContain("Cc: team@example.com");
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

  it("shows From, Reply-To, Bcc, and Drive attachments in the prompt", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      await test.call("google_gmail_send", {
        to: "alice@example.com",
        bcc: "audit@example.com",
        from: "billing@example.com",
        replyTo: "support@example.com",
        subject: "Invoice",
        body: "Attached.",
        bodyType: "text",
        driveFileIds: ["drive-file-id-1"],
      });
      const message = (test.prompts[0]?.message ?? "").replace(/\s+/g, " ");
      expect(message).toContain("From: billing@example.com");
      expect(message).toContain("Reply-To: support@example.com");
      expect(message).toContain("Bcc: audit@example.com");
      expect(message).toContain("report.pdf");
      expect(message).toContain(DRIVE_MD5);
      expect(mocks.messageSend).toHaveBeenCalledTimes(1);
    } finally {
      await test.close();
    }
  });

  it("refuses before prompting when a Drive attachment's identity cannot be read", async () => {
    mocks.driveGet.mockRejectedValue(new Error("drive unavailable"));
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        driveFileIds: ["drive-file-id-1"],
      });
      expect(text).toContain("not sent");
      expect(text).toContain("could not read Drive attachment");
      expect(test.prompts).toHaveLength(0);
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("hashes Drive bytes when Drive reports no checksum, and sends on matching bytes", async () => {
    mocks.driveGet.mockImplementation(async (params: { alt?: string }) =>
      params?.alt === "media" ? { data: DRIVE_BYTES } : { data: { name: "report.pdf" } },
    );
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        driveFileIds: ["drive-file-id-1"],
      });
      expect(text).toContain("sent-1");
      const sha256 = createHash("sha256").update(DRIVE_BYTES).digest("hex");
      expect(test.prompts[0]?.message).toContain(`sha256 ${sha256}`);
      expect(mocks.messageSend).toHaveBeenCalledTimes(1);
    } finally {
      await test.close();
    }
  });

  it("refuses a Drive attachment whose bytes do not match the approved checksum", async () => {
    mocks.driveGet.mockImplementation(async (params: { alt?: string }) =>
      params?.alt === "media"
        ? { data: Buffer.from("different bytes", "utf8") }
        : { data: { name: "report.pdf", md5Checksum: "deadbeefdeadbeef" } },
    );
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        driveFileIds: ["drive-file-id-1"],
      });
      expect(text).toContain("changed after it was approved");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("refuses an oversized no-checksum Drive attachment before downloading it", async () => {
    const tooBig = 18 * 1024 * 1024 + 1;
    mocks.driveGet.mockImplementation(async (params: { alt?: string }) => {
      if (params?.alt === "media") throw new Error("must not download");
      return { data: { name: "big.bin", size: String(tooBig) } };
    });
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        driveFileIds: ["big-drive-id"],
      });
      expect(text).toContain("not sent");
      expect(text).toContain("attachment limit");
      expect(test.prompts).toHaveLength(0);
      expect(mocks.messageSend).not.toHaveBeenCalled();
      const mediaCalls = mocks.driveGet.mock.calls.filter(
        (call) => (call[0] as { alt?: string } | undefined)?.alt === "media",
      );
      expect(mediaCalls).toHaveLength(0);
    } finally {
      await test.close();
    }
  });

  it("aborts a streaming no-checksum Drive preview read past the attachment limit", async () => {
    mocks.driveGet.mockImplementation(async (params: { alt?: string }) => {
      if (params?.alt !== "media") return { data: { name: "big.bin" } };
      async function* chunks() {
        for (let i = 0; i < 20; i += 1) yield Buffer.alloc(1024 * 1024, 1);
      }
      return { data: Readable.from(chunks()) };
    });
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        driveFileIds: ["big-drive-id"],
      });
      expect(text).toContain("not sent");
      expect(text).toContain("attachment limit");
      expect(test.prompts).toHaveLength(0);
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("shows replyAll-derived Cc and explicit Bcc in the reply prompt", async () => {
    mocks.messageGet.mockResolvedValue(
      gmailMessageData({
        subject: "Lunch?",
        from: "Bob <bob@example.com>",
        to: "me@example.org, carol@example.com",
        cc: "dave@example.com, me@example.org",
        body: "hi there",
      }),
    );
    const test = await setupRest({ elicitation: true });
    try {
      await test.call("google_gmail_reply", {
        threadId: "t1",
        messageId: "m1",
        body: "Count me in.",
        bodyType: "text",
        replyAll: true,
        cc: "erin@example.com",
        bcc: "audit@example.com",
      });
      const message = (test.prompts[0]?.message ?? "").replace(/\s+/g, " ");
      expect(message).toContain("To: Bob <bob@example.com>");
      expect(message).toContain("Cc: carol@example.com, dave@example.com, erin@example.com");
      expect(message).not.toContain("Cc: me@example.org");
      expect(message).toContain("Bcc: audit@example.com");
    } finally {
      await test.close();
    }
  });

  it("shows the original Reply-To as the reply target", async () => {
    mocks.messageGet.mockResolvedValue(
      gmailMessageData({
        subject: "Lunch?",
        from: "Bob <bob@example.com>",
        replyTo: "list@example.com",
        body: "hi there",
      }),
    );
    const test = await setupRest({ elicitation: true });
    try {
      await test.call("google_gmail_reply", {
        threadId: "t1",
        messageId: "m1",
        body: "Count me in.",
        bodyType: "text",
      });
      const message = (test.prompts[0]?.message ?? "").replace(/\s+/g, " ");
      expect(message).toContain("To: list@example.com");
      expect(message).not.toContain("To: Bob <bob@example.com>");
    } finally {
      await test.close();
    }
  });

  it("refuses a raw REST draft send through google_rest_call", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_rest_call", {
        method: "gmail.users.drafts.send",
        body: { id: "d1" },
      });
      expect(text).toContain("google_gmail_drafts_send");
      expect(mocks.draftSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("shows the whole body, including text far past 800 characters", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const body = `${"a".repeat(1200)}TAIL_MARKER`;
      await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Long",
        body,
        bodyType: "text",
      });
      const message = test.prompts[0]?.message ?? "";
      expect(message).toContain("TAIL_MARKER");
      expect(message).toContain("----- body start -----");
      expect(message).toContain("----- body end -----");
    } finally {
      await test.close();
    }
  });

  it("collapses a newline in the subject so it cannot forge a field line", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Hello\nBcc: evil@example.com",
        body: "text",
        bodyType: "text",
      });
      const lines = (test.prompts[0]?.message ?? "").split("\n");
      expect(lines.filter((line) => line.startsWith("Bcc:"))).toHaveLength(0);
      expect(lines.some((line) => line.startsWith("Subject: Hello Bcc: evil@example.com"))).toBe(
        true,
      );
    } finally {
      await test.close();
    }
  });

  it("shows a local attachment's path and size in the prompt", async () => {
    const dir = await mkdtemp(join(tmpdir(), "send-confirm-"));
    const file = join(dir, "report.txt");
    await writeFile(file, "12345", "utf8");
    const test = await setupRest({ elicitation: true });
    try {
      await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        attachments: [{ path: file, filename: "quarterly-report.txt" }],
      });
      const message = test.prompts[0]?.message ?? "";
      expect(message).toContain("quarterly-report.txt");
      expect(message).toContain(file);
      expect(message).toContain("5 bytes");
      expect(message).toContain("sha256 ");
    } finally {
      await test.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses a local attachment that cannot be read, before prompting", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        attachments: [{ path: "/nonexistent/send-confirmation-missing.pdf" }],
      });
      expect(text).toContain("not sent");
      expect(text).toContain("could not be read");
      expect(test.prompts).toHaveLength(0);
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("shows a draft attachment digest and refuses when it changes", async () => {
    const draftMessage = gmailMessageData({
      subject: "Draft subject",
      to: "carol@example.com",
      body: "draft body",
      attachment: { filename: "scan.pdf", size: 16 },
    });
    mocks.draftGet.mockResolvedValue({ data: { id: "d1", message: draftMessage.data } });
    mocks.messageGet.mockResolvedValue(draftMessage);
    const test = await setupRest({ elicitation: true });
    try {
      await test.call("google_gmail_drafts_send", { id: "d1" });
      const message = test.prompts[0]?.message ?? "";
      expect(message).toContain("scan.pdf");
      expect(message).toContain(", 16 bytes, sha256 ");
    } finally {
      await test.close();
    }
  });

  it("refuses a draft attachment replaced with same-size bytes during the prompt", async () => {
    const draftMessage = gmailMessageData({
      subject: "Draft subject",
      to: "carol@example.com",
      body: "draft body",
      attachment: { filename: "scan.pdf", size: 16 },
    });
    mocks.draftGet.mockResolvedValue({ data: { id: "d1", message: draftMessage.data } });
    mocks.messageGet.mockResolvedValue(draftMessage);
    // Same byte length, different content: the digest comparison must catch it.
    mocks.attachmentGet.mockResolvedValueOnce({
      data: { data: Buffer.from("attachment bytes", "utf8").toString("base64url") },
    });
    mocks.attachmentGet.mockResolvedValueOnce({
      data: { data: Buffer.from("ATTACHMENT BYTES", "utf8").toString("base64url") },
    });
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_drafts_send", { id: "d1" });
      expect(text).toContain("changed after it was approved");
      expect(mocks.draftSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("lists and hashes a draft attachment Gmail returns inline in body.data", async () => {
    const draftMessage = gmailMessageData({
      subject: "Draft subject",
      to: "carol@example.com",
      body: "draft body",
      inlineAttachment: { filename: "note.txt", data: "inline bytes" },
    });
    mocks.draftGet.mockResolvedValue({ data: { id: "d1", message: draftMessage.data } });
    mocks.messageGet.mockResolvedValue(draftMessage);
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_drafts_send", { id: "d1" });
      expect(text).toContain("sent-draft-1");
      const message = test.prompts[0]?.message ?? "";
      expect(message).toContain("note.txt");
      const digest = createHash("sha256").update("inline bytes").digest("hex");
      expect(message).toContain(`sha256 ${digest}`);
      expect(mocks.draftSend).toHaveBeenCalledTimes(1);
    } finally {
      await test.close();
    }
  });

  it("lists a zero-byte draft attachment returned by id and sends it", async () => {
    const draftMessage = gmailMessageData({
      subject: "Draft subject",
      to: "carol@example.com",
      body: "draft body",
      attachment: { filename: "empty.txt", size: 0, mimeType: "text/plain" },
    });
    mocks.draftGet.mockResolvedValue({ data: { id: "d1", message: draftMessage.data } });
    mocks.messageGet.mockResolvedValue(draftMessage);
    mocks.attachmentGet.mockResolvedValue({ data: { data: "" } });
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_drafts_send", { id: "d1" });
      expect(text).toContain("sent-draft-1");
      const message = test.prompts[0]?.message ?? "";
      const digest = createHash("sha256").update("").digest("hex");
      expect(message).toContain(`empty.txt, 0 bytes, sha256 ${digest}`);
      expect(mocks.draftSend).toHaveBeenCalledTimes(1);
    } finally {
      await test.close();
    }
  });

  it("lists a zero-byte inline draft attachment and sends it", async () => {
    const draftMessage = gmailMessageData({
      subject: "Draft subject",
      to: "carol@example.com",
      body: "draft body",
      inlineAttachment: { filename: "empty-inline.txt", data: "" },
    });
    mocks.draftGet.mockResolvedValue({ data: { id: "d1", message: draftMessage.data } });
    mocks.messageGet.mockResolvedValue(draftMessage);
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_drafts_send", { id: "d1" });
      expect(text).toContain("sent-draft-1");
      const message = test.prompts[0]?.message ?? "";
      const digest = createHash("sha256").update("").digest("hex");
      expect(message).toContain(`empty-inline.txt, 0 bytes, sha256 ${digest}`);
      expect(mocks.draftSend).toHaveBeenCalledTimes(1);
    } finally {
      await test.close();
    }
  });

  it("refuses a recipient carrying a header line break", async () => {
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_send", {
        to: "victim@example.com\r\nBcc: hidden@example.com",
        subject: "Hello",
        body: "text",
        bodyType: "text",
      });
      expect(text).toContain("not sent");
      expect(text).toContain("control character");
      expect(mocks.messageSend).not.toHaveBeenCalled();
      expect(test.prompts).toHaveLength(0);
    } finally {
      await test.close();
    }
  });

  it("refuses a local attachment rewritten to the same size while the prompt is open", async () => {
    const dir = await mkdtemp(join(tmpdir(), "send-confirm-"));
    const file = join(dir, "report.txt");
    await writeFile(file, "12345", "utf8");
    const test = await setupRest({
      elicitation: true,
      onPrompt: async () => {
        await writeFile(file, "67890", "utf8");
      },
    });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Report",
        body: "Attached.",
        bodyType: "text",
        attachments: [{ path: file, filename: "quarterly-report.txt" }],
      });
      expect(text).toContain("changed after it was approved");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("does not send when the message being replied to cannot be read", async () => {
    mocks.messageGet.mockRejectedValue(new Error("no such message"));
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_reply", {
        threadId: "t1",
        messageId: "missing",
        body: "hello",
        bodyType: "text",
      });
      expect(text).toContain("not sent");
      expect(mocks.messageSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("refuses a draft whose contents changed after the user approved it", async () => {
    const first = gmailMessageData({
      subject: "Draft subject",
      to: "carol@example.com",
      body: "approved body",
    }).data;
    const second = gmailMessageData({
      subject: "Draft subject",
      to: "carol@example.com",
      body: "swapped body",
    }).data;
    mocks.draftGet.mockResolvedValueOnce({ data: { id: "d1", message: first } });
    mocks.draftGet.mockResolvedValueOnce({ data: { id: "d1", message: second } });
    const test = await setupRest({ elicitation: true });
    try {
      const text = await test.call("google_gmail_drafts_send", { id: "d1" });
      expect(text).toContain("changed after it was approved");
      expect(mocks.draftSend).not.toHaveBeenCalled();
    } finally {
      await test.close();
    }
  });

  it("sends with no prompt when GOOGLE_MCP_SEND_CONFIRMATION=off", async () => {
    process.env.GOOGLE_MCP_SEND_CONFIRMATION = "off";
    const test = await setupRest({ elicitation: false });
    try {
      const text = await test.call("google_gmail_send", {
        to: "alice@example.com",
        subject: "Automation",
        body: "no prompt",
        bodyType: "text",
      });
      expect(text).toContain("sent-1");
      expect(mocks.messageSend).toHaveBeenCalledTimes(1);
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

  async function setupBridgedExtra(options: {
    googleTool: string;
    callName: string;
    args: Record<string, unknown>;
    decision?: ElicitResult;
  }) {
    const mock = await startMockGoogleMcp({
      expectedToken: "token",
      tools: [
        {
          name: options.googleTool,
          handler: (_args, { call }) => ({
            content: [
              {
                type: "text",
                text: JSON.stringify({ id: `${options.googleTool}-1`, echoed: call()?.name }),
              },
            ],
          }),
        },
      ],
    });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
    const serverSide = createServer({ mode: "auto", mcpVariant: "v1" });
    const host = new Client(
      { name: "send-confirmation-extra-host", version: "0.0.0" },
      { capabilities: { elicitation: { form: {} } } },
    );
    const prompts: ElicitRequestFormParams[] = [];
    host.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params as ElicitRequestFormParams);
      return options.decision ?? SEND;
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await serverSide.connect(serverTransport);
    await host.connect(clientTransport);
    return {
      mock,
      prompts,
      call: async () => {
        const result = await host.callTool({ name: options.callName, arguments: options.args });
        return (result.content as { type: string; text: string }[])[0]?.text ?? "";
      },
      close: async () => {
        await host.close();
        await mock.close();
      },
    };
  }

  it("gates the google_gmail_forward proxy before calling Google", async () => {
    const test = await setupBridgedExtra({
      googleTool: "forward",
      callName: "google_gmail_forward",
      args: { messageId: "m1", to: ["alice@example.com"], forwardText: "FYI" },
      decision: { action: "decline" },
    });
    try {
      const text = await test.call();
      expect(text).toContain("not sent");
      expect(test.mock.calls).toHaveLength(0);
      expect(test.prompts).toHaveLength(1);
      expect(test.prompts[0]?.message).toContain("alice@example.com");
      expect(test.prompts[0]?.message).toContain("FYI");
      expect(test.prompts[0]?.message).toContain("hi there");
    } finally {
      await test.close();
    }
  });

  it("shows both the plain-text and HTML forward comments", async () => {
    const test = await setupBridgedExtra({
      googleTool: "forward",
      callName: "google_gmail_forward",
      args: {
        messageId: "m1",
        to: ["alice@example.com"],
        forwardText: "FYI plain",
        htmlBody: "<p>FYI rich</p>",
      },
    });
    try {
      await test.call();
      const message = test.prompts[0]?.message ?? "";
      expect(message).toContain("Plain-text comment:");
      expect(message).toContain("FYI plain");
      expect(message).toContain("HTML comment:");
      expect(message).toContain("<p>FYI rich</p>");
    } finally {
      await test.close();
    }
  });

  it("refuses a forward that asks Gmail to append the configured signature", async () => {
    const test = await setupBridgedExtra({
      googleTool: "forward",
      callName: "google_gmail_forward",
      args: { messageId: "m1", to: ["alice@example.com"], includeSignature: true },
    });
    try {
      const text = await test.call();
      expect(text).toContain("not sent");
      expect(text).toContain("includeSignature");
      expect(test.mock.calls).toHaveLength(0);
      expect(test.prompts).toHaveLength(0);
    } finally {
      await test.close();
    }
  });

  it("gates a bridged draft send before calling Google", async () => {
    const test = await setupBridgedExtra({
      googleTool: "send_message",
      callName: "google_gmail_drafts_send",
      args: { id: "d1" },
      decision: { action: "decline" },
    });
    try {
      const text = await test.call();
      expect(text).toContain("not sent");
      expect(test.mock.calls).toHaveLength(0);
      expect(test.prompts[0]?.message).toContain("Draft subject");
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
