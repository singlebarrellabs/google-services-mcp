import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type BridgedToolAdapter, executeBridgedTool } from "../../src/bridge/adapter.js";
import { GmailWriteAdapters } from "../../src/bridge/adapters/gmail-write.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import { GMAIL_MAX_ATTACHMENT_BYTES } from "../../src/services/gmail.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

function byLocalName(localName: string): BridgedToolAdapter {
  const found = GmailWriteAdapters.find((candidate) => candidate.localName === localName);
  if (found === undefined) throw new Error(`Adapter ${localName} is not exported`);
  return found;
}

const draftsCreate = byLocalName("google_gmail_drafts_create");
const draftsUpdate = byLocalName("google_gmail_drafts_update");
const send = byLocalName("google_gmail_send");
const reply = byLocalName("google_gmail_reply");
const draftsSend = byLocalName("google_gmail_drafts_send");
const labelsCreate = byLocalName("google_gmail_labels_create");
const labelsUpdate = byLocalName("google_gmail_labels_update");
const filtersCreate = byLocalName("google_gmail_filters_create");
const trash = byLocalName("google_gmail_trash");
const untrash = byLocalName("google_gmail_untrash");
const modify = byLocalName("google_gmail_modify");

const DRAFT = {
  id: "d1",
  threadId: "t1",
  messageId: "m1",
  viewUrl: "https://mail.google.com/",
};

describe("Gmail write adapters", () => {
  it("exports the mapped writes and marks the v1-only rules", () => {
    expect(GmailWriteAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_gmail_drafts_create", "create_draft"],
      ["google_gmail_drafts_update", "update_draft"],
      ["google_gmail_send", "send_message"],
      ["google_gmail_reply", "reply"],
      ["google_gmail_drafts_send", "send_message"],
      ["google_gmail_labels_create", "create_label"],
      ["google_gmail_labels_update", "update_label"],
      ["google_gmail_filters_create", "create_filter"],
      ["google_gmail_trash", "trash_message"],
      ["google_gmail_untrash", "untrash_message"],
      ["google_gmail_modify", "update_message_labels"],
    ]);
    expect(GmailWriteAdapters.every((entry) => !entry.readOnly)).toBe(true);
    expect(
      GmailWriteAdapters.filter((entry) => entry.parity === "exact").map(
        (entry) => entry.localName,
      ),
    ).toEqual(["google_gmail_labels_create", "google_gmail_labels_update"]);
    expect(
      GmailWriteAdapters.filter((entry) => entry.parity !== "exact").every(
        (entry) => entry.parity === "partial",
      ),
    ).toBe(true);
    for (const entry of [send, reply, draftsSend]) {
      expect(entry.v1Only, entry.localName).toBe(true);
    }
    // Filter creation exists on both variants, even though it may prompt.
    expect(filtersCreate.v1Only).toBeUndefined();
  });

  it("maps draft recipients and splits the body by bodyType", () => {
    expect(
      draftsCreate.mapArgs({
        to: "a@example.com, b@example.com",
        subject: "subject",
        body: "plain",
        bodyType: "text",
        cc: ["c@example.com"],
      }),
    ).toEqual({
      to: ["a@example.com", "b@example.com"],
      cc: ["c@example.com"],
      subject: "subject",
      body: "plain",
    });
    expect(
      draftsCreate.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "<p>hi</p>",
        bodyType: "html",
      }),
    ).toEqual({
      to: ["a@example.com"],
      subject: "s",
      htmlBody: "<p>hi</p>",
    });
    // Omitted bodyType follows the REST rule: escaped and converted, not raw.
    expect(draftsCreate.mapArgs({ to: "a@example.com", subject: "s", body: "a\nb" })).toEqual({
      to: ["a@example.com"],
      subject: "s",
      htmlBody: '<div style="white-space:pre-wrap"><p>a<br>b</p></div>',
    });
  });

  it("keeps a quoted display-name comma inside one recipient", () => {
    expect(
      draftsCreate.mapArgs({ to: '"Doe, Jane" <j@example.com>, b@example.com' }),
    ).toMatchObject({
      to: ['"Doe, Jane" <j@example.com>', "b@example.com"],
    });
    // An array entry holding a list splits, matching the local header join.
    expect(draftsCreate.mapArgs({ to: ["a@example.com, b@example.com"] })).toMatchObject({
      to: ["a@example.com", "b@example.com"],
    });
    expect(draftsCreate.mapArgs({ to: ['"Doe, Jane" <j@example.com>'] })).toMatchObject({
      to: ['"Doe, Jane" <j@example.com>'],
    });
  });

  it("refuses an empty thread id instead of starting a new conversation", () => {
    expect(() => send.mapArgs({ threadId: "  " })).toThrow(/threadId must not be empty/);
    expect(() => reply.mapArgs({ threadId: "  " })).toThrow(/threadId must not be empty/);
    expect(() => draftsUpdate.mapArgs({ threadId: "" })).toThrow(/thread field/);
  });

  it("maps local attachments to inline base64 content with metadata", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gmail-bridge-attach-"));
    try {
      const file = join(dir, "report.xlsx");
      const bytes = Buffer.from([0x50, 0x4b, 0x00, 0xff]);
      await writeFile(file, bytes);
      const draft = await draftsCreate.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        attachments: [{ path: file, disposition: "inline" }],
      });
      expect(draft).toMatchObject({
        attachments: [
          {
            content: bytes.toString("base64"),
            filename: "report.xlsx",
            mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            inline: true,
          },
        ],
      });
      const sent = await send.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        attachments: [{ path: file, filename: "renamed.dat", mimeType: "application/x-custom" }],
      });
      expect(sent).toMatchObject({
        attachments: [
          {
            content: bytes.toString("base64"),
            filename: "renamed.dat",
            mimeType: "application/x-custom",
          },
        ],
      });
      expect((sent.attachments as Record<string, unknown>[])[0]).not.toHaveProperty("inline");
      const updated = await draftsUpdate.mapArgs({
        id: "d1",
        to: "a@example.com",
        subject: "s",
        body: "b",
        attachments: [{ path: file }],
      });
      expect(updated).toMatchObject({
        attachments: [{ content: bytes.toString("base64"), filename: "report.xlsx" }],
      });
      const replied = await reply.mapArgs({
        threadId: "t1",
        messageId: "m1",
        body: "b",
        bodyType: "text",
        attachments: [{ path: file }],
      });
      expect(replied).toMatchObject({
        attachments: [{ content: bytes.toString("base64"), filename: "report.xlsx" }],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("sanitizes attachment filename and MIME type like the REST resolver", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gmail-bridge-sanitize-"));
    try {
      const file = join(dir, "report.bin");
      await writeFile(file, "x");
      const mapped = await draftsCreate.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        attachments: [
          {
            path: file,
            filename: 'ev"il\r\nname.pdf',
            mimeType: "text/plain\r\nX-Injected: yes",
          },
        ],
      });
      expect(mapped).toMatchObject({
        attachments: [{ filename: "evilname.pdf", mimeType: "application/pdf" }],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses an over-limit attachment before reading and a non-array attachments", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gmail-bridge-cap-"));
    try {
      const huge = join(dir, "huge.bin");
      await writeFile(huge, "");
      await truncate(huge, GMAIL_MAX_ATTACHMENT_BYTES + 1);
      await expect(
        draftsCreate.mapArgs({
          to: "a@example.com",
          subject: "s",
          body: "b",
          attachments: [{ path: huge }],
        }),
      ).rejects.toThrow(/single-attachment limit/);
      expect(() =>
        draftsCreate.mapArgs({
          to: "a@example.com",
          subject: "s",
          body: "b",
          attachments: "not-an-array",
        }),
      ).toThrow(/must be an array/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses attachment cid, unreadable paths, drive ids and header overrides", async () => {
    await expect(
      draftsCreate.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        attachments: [{ path: "/tmp/file.pdf", cid: "logo@mcp" }],
      }),
    ).rejects.toThrow(/cid/);
    await expect(
      draftsCreate.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        attachments: [{ path: "/tmp/does-not-exist-google-services-mcp.pdf" }],
      }),
    ).rejects.toThrow(/not found or unreadable/);
    expect(() =>
      draftsCreate.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        driveFileIds: ["d"],
      }),
    ).toThrow(/driveFileIds/);
    expect(() =>
      draftsCreate.mapArgs({ to: "a@example.com", subject: "s", body: "b", from: "x@example.com" }),
    ).toThrow(/from/);
    expect(() =>
      draftsCreate.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        replyTo: "r@example.com",
      }),
    ).toThrow(/replyTo/);
  });

  it("refuses a draft thread change upstream cannot apply", () => {
    expect(
      draftsUpdate.mapArgs({
        id: "d1",
        to: "a@example.com",
        subject: "s",
        body: "b",
        bodyType: "text",
      }),
    ).toEqual({ draftId: "d1", to: ["a@example.com"], subject: "s", body: "b" });
    expect(() =>
      draftsUpdate.mapArgs({
        id: "d1",
        to: "a@example.com",
        subject: "s",
        body: "b",
        threadId: "t1",
      }),
    ).toThrow(/threadId/);
  });

  it("maps send and reply threading fields", () => {
    expect(
      send.mapArgs({
        to: "a@example.com",
        subject: "s",
        body: "b",
        threadId: "t1",
      }),
    ).toMatchObject({ to: ["a@example.com"], replyThreadId: "t1" });
    expect(
      reply.mapArgs({
        threadId: "t1",
        messageId: "m1",
        body: "b",
        bodyType: "text",
        replyAll: true,
        cc: "c@example.com",
      }),
    ).toEqual({ messageId: "m1", body: "b", cc: ["c@example.com"], replyAll: true });
    expect(draftsSend.mapArgs({ id: "d1" })).toEqual({ draftId: "d1" });
  });

  it("maps label names, visibility spellings, and result ids", () => {
    expect(
      labelsCreate.mapArgs({
        name: "Projects",
        messageListVisibility: "show",
        labelListVisibility: "labelHide",
      }),
    ).toEqual({
      displayName: "Projects",
      messageListVisibility: "SHOW",
      labelListVisibility: "LABEL_HIDE",
    });
    expect(labelsUpdate.mapArgs({ id: "Label_1", name: "Renamed" })).toEqual({
      labelId: "Label_1",
      displayName: "Renamed",
    });
    expect(
      labelsUpdate.mapArgs({ id: "Label_1", labelListVisibility: "labelShowIfUnread" }),
    ).toEqual({ labelId: "Label_1", labelListVisibility: "LABEL_SHOW_IF_UNREAD" });
    expect(() => labelsUpdate.mapArgs({ id: "Label_1" })).toThrow(/Nothing to update/);
    expect(
      labelsCreate.mapResult?.(
        {
          labelId: "Label_1",
          name: "Projects",
          messageListVisibility: "SHOW",
          labelListVisibility: "LABEL_SHOW",
        },
        {},
      ),
    ).toEqual({
      id: "Label_1",
      name: "Projects",
      messageListVisibility: "show",
      labelListVisibility: "labelShow",
    });
    expect(
      labelsUpdate.mapResult?.(
        { labelId: "Label_1", name: "Renamed", labelListVisibility: "LABEL_HIDE" },
        {},
      ),
    ).toEqual({ id: "Label_1", name: "Renamed", labelListVisibility: "labelHide" });
    expect(
      labelsUpdate.mapResult?.(
        { labelId: "Label_1", name: "Renamed", labelListVisibility: "LABEL_SHOW_IF_UNREAD" },
        {},
      ),
    ).toEqual({ id: "Label_1", name: "Renamed", labelListVisibility: "labelShowIfUnread" });
    expect(
      labelsCreate.mapResult?.(
        {
          labelId: "Label_1",
          name: "Projects",
          messageListVisibility: "SHOW_IF_UNREAD",
          labelListVisibility: "LABEL_SHOW",
        },
        {},
      ),
    ).toEqual({ id: "Label_1", name: "Projects", labelListVisibility: "labelShow" });
  });

  it("requires filter criteria and action", () => {
    expect(
      filtersCreate.mapArgs({
        criteria: { subject: "invoice" },
        action: { removeLabelIds: ["INBOX"] },
      }),
    ).toEqual({ criteria: { subject: "invoice" }, action: { removeLabelIds: ["INBOX"] } });
    expect(() => filtersCreate.mapArgs({ action: {} })).toThrow(/criteria/);
    expect(() => filtersCreate.mapArgs({ criteria: {} })).toThrow(/action/);
    expect(() =>
      filtersCreate.mapArgs({
        criteria: { query: "invoice", negatedQuery: "draft" },
        action: { removeLabelIds: ["UNREAD"] },
      }),
    ).toThrow(/negatedQuery.*--mode rest/);
    expect(() =>
      filtersCreate.mapArgs({
        criteria: { query: "invoice", excludeChats: true },
        action: { removeLabelIds: ["UNREAD"] },
      }),
    ).toThrow(/excludeChats.*--mode rest/);
    expect(() =>
      filtersCreate.mapArgs({
        criteria: { query: "invoice" },
        action: { forward: "a@example.com" },
      }),
    ).toThrow(/forward.*--mode rest/);
  });

  it("maps message ids and refuses TRASH/SPAM label changes", () => {
    expect(trash.mapArgs({ id: "m1" })).toEqual({ messageId: "m1" });
    expect(untrash.mapArgs({ id: "m1" })).toEqual({ messageId: "m1" });
    expect(modify.mapArgs({ id: "m1", addLabels: ["STARRED"], removeLabels: ["UNREAD"] })).toEqual({
      messageId: "m1",
      addLabelIds: ["STARRED"],
      removeLabelIds: ["UNREAD"],
    });
    expect(() => modify.mapArgs({ id: "m1", addLabels: ["TRASH"] })).toThrow(
      /Use google_gmail_trash/,
    );
    expect(() => modify.mapArgs({ id: "m1", removeLabels: ["TRASH"] })).toThrow(
      /Use google_gmail_untrash/,
    );
    expect(() => modify.mapArgs({ id: "m1", removeLabels: ["SPAM"] })).toThrow(/--mode rest/);
    expect(() => modify.mapArgs({ id: "m1" })).toThrow(/Nothing to modify/);
    expect(trash.mapResult?.({ messageId: "m1", labelIds: ["TRASH"] }, { id: "m1" })).toEqual({
      id: "m1",
      labelIds: ["TRASH"],
    });
  });

  it("normalizes draft and send results to the local summary", () => {
    expect(draftsCreate.mapResult?.(DRAFT, {})).toEqual({
      id: "d1",
      messageId: "m1",
      threadId: "t1",
    });
    expect(send.mapResult?.({ messageId: "m1", threadId: "t1", labelIds: [] }, {})).toEqual({
      id: "m1",
      threadId: "t1",
    });
  });
});

describe("Gmail write dispatch", () => {
  let mock: MockGoogleMcp | undefined;
  let pool: BridgeClientPool | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await pool?.closeAll();
    await mock?.close();
    pool = undefined;
    mock = undefined;
  });

  it("sends create_label to Google and returns the local label shape", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "create_label",
          handler: () => ({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  labelId: "Label_1",
                  name: "Projects",
                  messageListVisibility: "SHOW",
                  labelListVisibility: "LABEL_SHOW",
                }),
              },
            ],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });

    const result = await executeBridgedTool(
      labelsCreate,
      { name: "Projects", account: "acct" },
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(mock.calls[0]?.name).toBe("create_label");
    expect(mock.calls[0]?.args).toEqual({ displayName: "Projects" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      id: "Label_1",
      name: "Projects",
      messageListVisibility: "show",
      labelListVisibility: "labelShow",
    });
  });

  it("sends mapped local attachments through executeBridgedTool", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gmail-bridge-dispatch-"));
    try {
      const file = join(dir, "report.bin");
      const bytes = Buffer.from([0x50, 0x4b, 0x00, 0xff]);
      await writeFile(file, bytes);
      mock = await startMockGoogleMcp({
        tools: [
          {
            name: "create_draft",
            handler: () => ({
              content: [{ type: "text", text: JSON.stringify(DRAFT) }],
            }),
          },
        ],
      });
      pool = new BridgeClientPool({ getAccessToken: async () => "token" });
      process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ gmail: mock.url });
      await executeBridgedTool(
        draftsCreate,
        {
          to: "a@example.com",
          subject: "s",
          body: "b",
          bodyType: "text",
          attachments: [{ path: file }],
          account: "acct",
        },
        { pool, variant: "v1", resolveAccountName: async () => "acct" },
      );
      expect(mock.calls[0]?.name).toBe("create_draft");
      expect(mock.calls[0]?.args).toMatchObject({
        to: ["a@example.com"],
        subject: "s",
        body: "b",
        attachments: [
          {
            content: bytes.toString("base64"),
            filename: "report.bin",
            mimeType: "application/octet-stream",
          },
        ],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
