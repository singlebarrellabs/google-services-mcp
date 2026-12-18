import { describe, expect, it } from "vitest";
import {
  normalizeGmailDraft,
  normalizeGmailMessage,
  normalizeGmailThread,
} from "../../src/bridge/adapters/gmail-normalize.js";

describe("normalizeGmailMessage", () => {
  it("restores the local field names and keeps the body plain", () => {
    const message = normalizeGmailMessage({
      id: "m1",
      threadId: "t1",
      labelIds: ["INBOX"],
      snippet: "hi",
      sender: { displayName: "Bob", emailAddress: "bob@example.com" },
      toRecipients: [{ emailAddress: "owner@example.com" }],
      subject: "Hello",
      date: "Wed, 10 Dec 2026 10:00:00 -0700",
      plaintextBody: "the body",
      htmlBody: "<p>the body</p>",
    });

    expect(message).toEqual({
      id: "m1",
      threadId: "t1",
      labelIds: ["INBOX"],
      snippet: "hi",
      from: "Bob <bob@example.com>",
      to: "owner@example.com",
      subject: "Hello",
      date: "Wed, 10 Dec 2026 10:00:00 -0700",
      body: "the body",
      hasAttachments: false,
      attachments: [],
    });
  });

  it("falls back to the HTML body when no plain-text part exists", () => {
    expect(normalizeGmailMessage({ htmlBody: "<p>x</p>" }).body).toBe("<p>x</p>");
  });

  it("maps attachments and forgets the upstream-only fields", () => {
    const message = normalizeGmailMessage({
      id: "m2",
      attachments: [{ id: "a1", filename: "f.pdf", mimeType: "application/pdf", partId: "1" }],
      viewUrl: "https://mail.google.com/x",
      raw: "base64",
      sender: "bob@example.com",
    });

    expect(message.attachments).toEqual([
      { id: "a1", filename: "f.pdf", mimeType: "application/pdf", partId: "1" },
    ]);
    expect(message.hasAttachments).toBe(true);
    expect(message.from).toBe("bob@example.com");
    expect(message).not.toHaveProperty("viewUrl");
    expect(message).not.toHaveProperty("raw");
  });
});

describe("normalizeGmailThread", () => {
  it("fails when Google renames the messages array instead of returning an empty thread", () => {
    expect(() => normalizeGmailThread({ id: "t1", messageList: [] })).toThrow(/messages/);
  });

  it("normalizes every message and takes the thread historyId from the last message", () => {
    const thread = normalizeGmailThread({
      id: "t1",
      messageCount: 2,
      messages: [
        { id: "m1", snippet: "first", historyId: "101", sender: "a@example.com" },
        { id: "m2", snippet: "last", historyId: "102" },
      ],
    });

    expect(thread.id).toBe("t1");
    expect(thread.historyId).toBe("102");
    expect(thread).not.toHaveProperty("snippet");
    expect(thread.messages).toHaveLength(2);
    expect((thread.messages as { id: string }[])[1]?.id).toBe("m2");
  });
});

describe("normalizeGmailDraft", () => {
  it("splits the draft id from the message id", () => {
    const draft = normalizeGmailDraft({
      id: "d1",
      messageId: "m1",
      subject: "Draft",
      plaintextBody: "x",
    });

    expect(draft.draftId).toBe("d1");
    expect(draft.id).toBe("m1");
    expect(draft.subject).toBe("Draft");
    expect(draft.body).toBe("x");
  });
});
