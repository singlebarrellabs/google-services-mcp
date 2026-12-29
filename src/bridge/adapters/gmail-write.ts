// Gmail write adapters. All are partial: the upstream tools take structured
// fields, arrays of addresses and inline base64 attachments (a local path is
// read and sent as `content`), while the local tools accept a send-as `from`,
// a `Reply-To` header and a custom inline `cid` the upstream schema does not
// expose. Those arguments fail closed. Results are normalized to the local
// summary shapes measured against the REST service.
//
// Measured 2026-12-12 with an unauthenticated `tools/list` POST to
// https://gmailmcp.googleapis.com/mcp/v1:
//
//   create_draft:  to[], cc[], bcc[], subject, body, htmlBody, attachments[],
//                  includeSignature, replyToMessageId
//   update_draft:  draftId, to[], cc[], bcc[], subject, body, htmlBody,
//                  attachments[]
//   send_message:  to[], cc[], bcc[], subject, body, htmlBody, attachments[],
//                  includeSignature, replyToMessageId, replyThreadId, draftId
//   reply:         messageId, to[], cc[], bcc[], body, htmlBody, attachments[],
//                  includeSignature, replyAll
//   create_label:  displayName, messageListVisibility, labelListVisibility,
//                  colorPreset, autoCreateParentLabels
//   update_label:  labelId, displayName, messageListVisibility,
//                  labelListVisibility, colorPreset
//   create_filter: criteria, action   (approval-gated even on v1self)
//   trash_message, untrash_message: messageId
//   update_message_labels: messageId, addLabelIds[], removeLabelIds[]
//
// Result shapes measured live 2026-12-12:
//   create_label  -> labelId, name, messageListVisibility, labelListVisibility
//   create_draft  -> id, threadId, messageId, viewUrl
//   update_draft  -> id, threadId, messageId, viewUrl
// `send_message`, `reply`, `trash_message`, `untrash_message` and
// `update_message_labels` return a message-shaped result; the normalizer
// accepts `id` or `messageId`.
//
// Value-level audit 2026-12-15: `google_gmail_labels_create` and
// `google_gmail_labels_update` matched REST effect and result values once
// upstream visibility spellings were mapped back to the REST casing, so both
// are `exact` (checked on `v1` and `v1self`). Draft creation and
// update matched for supported arguments but keep their custom `cid`, Drive
// file id and header refusals. Send, reply and draft send omit REST's
// `labelIds`; trash and untrash omit `threadId` and `labelIds`; modify omits
// `threadId`. Filter
// creation persists `criteria.excludeChats: true` where REST omits it, and
// the upstream tool has no `negatedQuery`, `excludeChats` or `forward` field,
// which now fail closed.

import { createHash } from "node:crypto";
import { basename } from "node:path";
import {
  GMAIL_MAX_ATTACHMENT_BYTES,
  guessMimeType,
  plainTextToHtml,
  sanitizeFilename,
  sanitizeMimeType,
  splitAddressList,
} from "../../services/gmail.js";
import { readLocalFileBounded } from "../../util/read-local-file.js";
import { approvedAttachmentsOf } from "../../util/send-confirmation.js";
import type { BridgedToolAdapter } from "../adapter.js";
import { restLabelVisibility } from "./gmail-normalize.js";
import { compact, recordFrom } from "./wire-shape.js";

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * An address string, or an array of recipients, as plain addresses. The local
 * tools accept the same forms, and the local parser is reused so a display name
 * with a comma (`"Doe, Jane" <j@x>`) stays one recipient.
 */
function addresses(value: unknown): string[] | undefined {
  // The local handler joins an array into one header, so an entry that holds a
  // list splits the same way a string does.
  const out = (Array.isArray(value) ? value : [value]).flatMap((entry) =>
    typeof entry === "string" ? splitAddressList(entry) : [],
  );
  return out.length > 0 ? out : undefined;
}

/**
 * A supplied thread id, trimmed. The local send rejects an empty id instead of
 * silently starting a new conversation, so this does too.
 */
function suppliedThreadId(args: Record<string, unknown>): string | undefined {
  const value = args.threadId;
  if (value === undefined || value === null) return undefined;
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") {
    throw new Error("threadId must not be empty. Pass the Gmail thread ID of the conversation.");
  }
  return trimmed;
}

/**
 * Mirror the REST body rules: `text` is sent as plain text, `html` is sent
 * as-is, and an omitted `bodyType` is escaped and converted to HTML, exactly as
 * the local handler does.
 */
function bodyFields(args: Record<string, unknown>): { body?: string; htmlBody?: string } {
  const body = typeof args.body === "string" ? args.body : "";
  if (args.bodyType === "text") return { body };
  if (args.bodyType === "html") return { htmlBody: body };
  return { htmlBody: plainTextToHtml(body) };
}

/** Upstream takes inline base64 attachments; read each local path into one. */
async function mapAttachments(
  attachments: unknown[],
  args: Record<string, unknown>,
): Promise<Record<string, unknown>[]> {
  const approved = approvedAttachmentsOf(args);
  const mapped: Record<string, unknown>[] = [];
  for (const entry of attachments) {
    const att = recordFrom(entry);
    const path = att.path;
    if (typeof path !== "string" || path.length === 0) {
      throw new Error("Each attachment needs a local path string.");
    }
    if (att.cid !== undefined) {
      throw new Error(
        "Google's Gmail MCP addresses inline attachments as cid:attN by list position and has " +
          "no cid field. Reference cid:attN in htmlBody, or use --mode rest for a custom cid.",
      );
    }
    const bytes = await readLocalFileBounded(path, GMAIL_MAX_ATTACHMENT_BYTES, {
      notFound: (target) => new Error(`Attachment not found or unreadable: ${target}`),
      notRegular: (target) => new Error(`Attachment must be a regular file: ${target}`),
      tooLarge: (target, size) =>
        new Error(
          `Attachment ${target} is ${size} bytes, over the ${GMAIL_MAX_ATTACHMENT_BYTES}-byte ` +
            "single-attachment limit.",
        ),
    });
    if (approved !== undefined) {
      const expectedDigest = approved.local[path];
      if (expectedDigest === undefined) {
        throw new Error(`Attachment ${path} has no approved content digest; nothing was sent.`);
      }
      if (createHash("sha256").update(bytes).digest("hex") !== expectedDigest) {
        throw new Error(`Attachment ${path} changed after it was approved; nothing was sent.`);
      }
    }
    const requestedName =
      typeof att.filename === "string" && att.filename.length > 0 ? att.filename : basename(path);
    const filename = sanitizeFilename(requestedName);
    const requestedMime = typeof att.mimeType === "string" ? att.mimeType : "";
    const mimeType =
      sanitizeMimeType(requestedMime || guessMimeType(filename)) || guessMimeType(filename);
    mapped.push({
      content: bytes.toString("base64"),
      filename,
      mimeType,
      ...(att.disposition === "inline" ? { inline: true } : {}),
    });
  }
  return mapped;
}

/**
 * Add mapped attachments to the upstream arguments. Stays synchronous when
 * there is no attachment array so existing argument mapping remains direct.
 */
function withAttachments(
  mapped: Record<string, unknown>,
  args: Record<string, unknown>,
): Record<string, unknown> | Promise<Record<string, unknown>> {
  rejectUnsupportedAttachments(args);
  const attachments = args.attachments;
  if (attachments === undefined) return mapped;
  if (!Array.isArray(attachments)) {
    throw new Error("attachments must be an array.");
  }
  if (attachments.length === 0) return mapped;
  return mapAttachments(attachments, args).then((items) => ({ ...mapped, attachments: items }));
}

function rejectUnsupportedAttachments(args: Record<string, unknown>): void {
  const driveFileIds = args.driveFileIds;
  if (Array.isArray(driveFileIds) && driveFileIds.length > 0) {
    throw new Error(
      "Google's Gmail MCP cannot attach Drive file IDs by reference. Remove driveFileIds, or use --mode rest.",
    );
  }
}

function rejectHeaderOverrides(args: Record<string, unknown>): void {
  for (const key of ["from", "replyTo"] as const) {
    if (optionalString(args, key) !== undefined) {
      throw new Error(
        `Google's Gmail MCP has no ${key} field, so the header cannot be honored. Remove ${key}, or use --mode rest.`,
      );
    }
  }
}

function draftSummary(raw: unknown): Record<string, unknown> {
  const record = recordFrom(raw);
  const draft = record.draft === undefined ? record : recordFrom(record.draft);
  return compact({ id: draft.id, messageId: draft.messageId, threadId: draft.threadId });
}

function sentSummary(raw: unknown): Record<string, unknown> {
  const record = recordFrom(raw);
  const message = record.message === undefined ? record : recordFrom(record.message);
  return compact({ id: message.id ?? message.messageId, threadId: message.threadId });
}

function messageSummary(raw: unknown, args: Record<string, unknown>): Record<string, unknown> {
  const record = recordFrom(raw);
  const message = record.message === undefined ? record : recordFrom(record.message);
  return compact({
    id: message.id ?? message.messageId ?? args.id,
    labelIds: message.labelIds,
  });
}

function labelSummary(raw: unknown): Record<string, unknown> {
  const record = recordFrom(raw);
  const label = record.label === undefined ? record : recordFrom(record.label);
  return compact({
    id: label.labelId ?? label.id,
    name: label.name,
    messageListVisibility: restLabelVisibility(label.messageListVisibility),
    labelListVisibility: restLabelVisibility(label.labelListVisibility),
  });
}

function filterSummary(raw: unknown): Record<string, unknown> {
  const record = recordFrom(raw);
  const filter = record.filter === undefined ? record : recordFrom(record.filter);
  return compact({
    id: filter.id ?? filter.filterId,
    criteria: filter.criteria,
    action: filter.action,
  });
}

/** Local label visibility values are the REST spellings; upstream is caps. */
function labelVisibility(value: unknown, kind: "message" | "label"): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const normalized = value.toLowerCase();
  if (kind === "message") {
    if (normalized === "show") return "SHOW";
    if (normalized === "hide") return "HIDE";
  } else {
    if (normalized === "labelshow") return "LABEL_SHOW";
    if (normalized === "labelhide") return "LABEL_HIDE";
    if (normalized === "labelshowifunread") return "LABEL_SHOW_IF_UNREAD";
  }
  return value;
}

function rejectGatedLabels(args: Record<string, unknown>, key: "addLabels" | "removeLabels"): void {
  const values = args[key];
  if (!Array.isArray(values)) return;
  for (const value of values) {
    if (value === "TRASH") {
      throw new Error(
        `This bridge refuses TRASH in ${key}. ` +
          `Use google_gmail_${key === "addLabels" ? "trash" : "untrash"}, or --mode rest.`,
      );
    }
    if (value === "SPAM") {
      throw new Error(
        `This bridge refuses SPAM in ${key}: no bridged tool changes spam status. ` +
          "Use --mode rest.",
      );
    }
  }
}

export const GmailWriteAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_gmail_drafts_create",
    domain: "gmail",
    googleTool: "create_draft",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      rejectHeaderOverrides(args);
      const mapped: Record<string, unknown> = {
        subject: args.subject,
        ...bodyFields(args),
      };
      const to = addresses(args.to);
      if (to !== undefined) mapped.to = to;
      const cc = addresses(args.cc);
      if (cc !== undefined) mapped.cc = cc;
      const bcc = addresses(args.bcc);
      if (bcc !== undefined) mapped.bcc = bcc;
      return withAttachments(mapped, args);
    },
    mapResult: (raw) => draftSummary(raw),
  },
  {
    localName: "google_gmail_drafts_update",
    domain: "gmail",
    googleTool: "update_draft",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      rejectHeaderOverrides(args);
      // Upstream's update_draft has no thread field. Refuse rather than drop:
      // the caller asked for a thread association this backend cannot apply,
      // including an empty one.
      if (args.threadId !== undefined && args.threadId !== null) {
        throw new Error(
          "Google's update_draft has no thread field, so it cannot apply threadId. " +
            "Remove threadId, or use --mode rest.",
        );
      }
      const mapped: Record<string, unknown> = {
        draftId: args.id,
        subject: args.subject,
        ...bodyFields(args),
      };
      const to = addresses(args.to);
      if (to !== undefined) mapped.to = to;
      const cc = addresses(args.cc);
      if (cc !== undefined) mapped.cc = cc;
      const bcc = addresses(args.bcc);
      if (bcc !== undefined) mapped.bcc = bcc;
      return withAttachments(mapped, args);
    },
    mapResult: (raw) => draftSummary(raw),
  },
  {
    localName: "google_gmail_send",
    domain: "gmail",
    googleTool: "send_message",
    readOnly: false,
    v1Only: true,
    parity: "partial",
    mapArgs: (args) => {
      rejectHeaderOverrides(args);
      const mapped: Record<string, unknown> = {
        subject: args.subject,
        ...bodyFields(args),
      };
      const to = addresses(args.to);
      if (to !== undefined) mapped.to = to;
      const cc = addresses(args.cc);
      if (cc !== undefined) mapped.cc = cc;
      const bcc = addresses(args.bcc);
      if (bcc !== undefined) mapped.bcc = bcc;
      const threadId = suppliedThreadId(args);
      if (threadId !== undefined) mapped.replyThreadId = threadId;
      return withAttachments(mapped, args);
    },
    mapResult: (raw) => sentSummary(raw),
  },
  {
    localName: "google_gmail_reply",
    domain: "gmail",
    googleTool: "reply",
    readOnly: false,
    v1Only: true,
    parity: "partial",
    mapArgs: (args) => {
      rejectHeaderOverrides(args);
      const mapped: Record<string, unknown> = {
        messageId: args.messageId,
        ...bodyFields(args),
      };
      const cc = addresses(args.cc);
      if (cc !== undefined) mapped.cc = cc;
      const bcc = addresses(args.bcc);
      if (bcc !== undefined) mapped.bcc = bcc;
      if (args.replyAll === true) mapped.replyAll = true;
      // Upstream derives the thread from messageId, so the required local
      // threadId is not forwarded. An empty one is refused; a non-empty one
      // that names a different thread cannot be checked here, and the reply
      // still lands in the message's own thread.
      suppliedThreadId(args);
      return withAttachments(mapped, args);
    },
    mapResult: (raw) => sentSummary(raw),
  },
  {
    localName: "google_gmail_drafts_send",
    domain: "gmail",
    googleTool: "send_message",
    readOnly: false,
    v1Only: true,
    parity: "partial",
    mapArgs: (args) => ({ draftId: args.id }),
    mapResult: (raw) => sentSummary(raw),
  },
  {
    localName: "google_gmail_labels_create",
    domain: "gmail",
    googleTool: "create_label",
    readOnly: false,
    parity: "exact",
    mapArgs: (args) => {
      const mapped: Record<string, unknown> = { displayName: args.name };
      const messageListVisibility = labelVisibility(args.messageListVisibility, "message");
      if (messageListVisibility !== undefined) {
        mapped.messageListVisibility = messageListVisibility;
      }
      const labelListVisibility = labelVisibility(args.labelListVisibility, "label");
      if (labelListVisibility !== undefined) mapped.labelListVisibility = labelListVisibility;
      return mapped;
    },
    mapResult: (raw) => labelSummary(raw),
  },
  {
    localName: "google_gmail_labels_update",
    domain: "gmail",
    googleTool: "update_label",
    readOnly: false,
    parity: "exact",
    mapArgs: (args) => {
      const mapped: Record<string, unknown> = { labelId: args.id };
      const name = optionalString(args, "name");
      if (name !== undefined) mapped.displayName = name;
      const messageListVisibility = labelVisibility(args.messageListVisibility, "message");
      if (messageListVisibility !== undefined) {
        mapped.messageListVisibility = messageListVisibility;
      }
      const labelListVisibility = labelVisibility(args.labelListVisibility, "label");
      if (labelListVisibility !== undefined) mapped.labelListVisibility = labelListVisibility;
      if (Object.keys(mapped).length === 1) {
        throw new Error(
          "Nothing to update: provide name, messageListVisibility, or labelListVisibility.",
        );
      }
      return mapped;
    },
    mapResult: (raw) => labelSummary(raw),
  },
  {
    localName: "google_gmail_filters_create",
    domain: "gmail",
    googleTool: "create_filter",
    readOnly: false,
    // Observed live 2026-12-12: filter creation asks for confirmation even on
    // /mcp/v1self, so approval is not a variant rule.
    parity: "partial",
    mapArgs: (args) => {
      if (args.criteria === undefined || args.criteria === null) {
        throw new Error("create_filter needs criteria.");
      }
      if (args.action === undefined || args.action === null) {
        throw new Error("create_filter needs action.");
      }
      const criteria = recordFrom(args.criteria);
      for (const key of ["negatedQuery", "excludeChats"] as const) {
        if (criteria[key] !== undefined) {
          throw new Error(
            `Google's create_filter has no criteria.${key} field, so the filter cannot be honored. ` +
              `Remove ${key}, or use --mode rest.`,
          );
        }
      }
      const action = recordFrom(args.action);
      if (action.forward !== undefined) {
        throw new Error(
          "Google's create_filter has no action.forward field, so the filter cannot be honored. " +
            "Remove forward, or use --mode rest.",
        );
      }
      return { criteria: args.criteria, action: args.action };
    },
    mapResult: (raw) => filterSummary(raw),
  },
  {
    localName: "google_gmail_trash",
    domain: "gmail",
    googleTool: "trash_message",
    readOnly: false,
    restInAuto: true,
    parity: "partial",
    mapArgs: (args) => ({ messageId: args.id }),
    mapResult: (raw, args) => messageSummary(raw, args),
  },
  {
    localName: "google_gmail_untrash",
    domain: "gmail",
    googleTool: "untrash_message",
    readOnly: false,
    restInAuto: true,
    parity: "partial",
    mapArgs: (args) => ({ messageId: args.id }),
    mapResult: (raw, args) => messageSummary(raw, args),
  },
  {
    localName: "google_gmail_modify",
    domain: "gmail",
    googleTool: "update_message_labels",
    readOnly: false,
    restInAuto: true,
    parity: "partial",
    mapArgs: (args) => {
      rejectGatedLabels(args, "addLabels");
      rejectGatedLabels(args, "removeLabels");
      const add = Array.isArray(args.addLabels) ? args.addLabels : [];
      const remove = Array.isArray(args.removeLabels) ? args.removeLabels : [];
      if (add.length === 0 && remove.length === 0) {
        throw new Error("Nothing to modify: provide addLabels or removeLabels.");
      }
      const mapped: Record<string, unknown> = { messageId: args.id };
      if (add.length > 0) mapped.addLabelIds = add;
      if (remove.length > 0) mapped.removeLabelIds = remove;
      return mapped;
    },
    mapResult: (raw, args) => messageSummary(raw, args),
  },
];
