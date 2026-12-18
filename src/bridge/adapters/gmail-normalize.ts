// Gmail's MCP tools describe the same message with different field names than
// the REST tools: `sender` not `from`, `toRecipients` not `to`, `plaintextBody`
// not `body`. A tool that changes shape between `--mode rest` and `--mode
// google-mcp` breaks every prompt written against it, so the bridge restores
// the documented local shape here. Upstream-only fields (`viewUrl`,
// `raw`, `htmlBody`) are dropped rather than leaked: a caller that needs them
// is asking for something the REST tool never returned either.

import { compact, recordFrom, requiredArrayAt } from "./wire-shape.js";

type Args = Record<string, unknown>;

/** Upstream label results use caps; the REST API returns the camelCase forms. */
export function restLabelVisibility(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const normalized = value.toUpperCase();
  if (normalized === "SHOW") return "show";
  if (normalized === "HIDE") return "hide";
  if (normalized === "LABEL_SHOW") return "labelShow";
  if (normalized === "LABEL_HIDE") return "labelHide";
  if (normalized === "LABEL_SHOW_IF_UNREAD") return "labelShowIfUnread";
  // Drop an unknown spelling rather than leaking the upstream casing into an
  // exact result.
  return undefined;
}

/** Upstream label types are caps (`SYSTEM`, `USER`); REST returns lowercase. */
export function restLabelType(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const normalized = value.toLowerCase();
  return normalized === "system" || normalized === "user" ? normalized : value;
}

function isRecord(value: unknown): value is Args {
  return value !== null && typeof value === "object";
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

interface Address {
  displayName?: unknown;
  emailAddress?: unknown;
}

function formatAddress(value: unknown): string | undefined {
  if (typeof value === "string") return value.length > 0 ? value : undefined;
  if (!isRecord(value)) return undefined;
  const address = value as Address;
  const email = str(address.emailAddress);
  const name = str(address.displayName);
  if (email === undefined) return name;
  return name === undefined ? email : `${name} <${email}>`;
}

function formatAddresses(value: unknown): string | undefined {
  const formatted = arr(value)
    .map((item) => formatAddress(item))
    .filter((item): item is string => item !== undefined);
  return formatted.length > 0 ? formatted.join(", ") : undefined;
}

function normalizeAttachments(
  value: unknown,
): { id: string; partId?: string; filename: string; mimeType: string }[] {
  return arr(value).flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = str(item.id);
    const filename = str(item.filename);
    if (id === undefined || filename === undefined) return [];
    return [
      {
        id,
        partId: str(item.partId),
        filename,
        mimeType: str(item.mimeType) ?? "application/octet-stream",
      },
    ];
  });
}

/** Google's message object in the shape `google_gmail_get` documents. */
export function normalizeGmailMessage(raw: unknown): Record<string, unknown> {
  const message = isRecord(raw) ? raw : {};
  const attachments = normalizeAttachments(message.attachments);
  return {
    id: str(message.id) ?? "",
    threadId: str(message.threadId),
    labelIds: arr(message.labelIds).filter((id): id is string => typeof id === "string"),
    snippet: str(message.snippet),
    from: formatAddress(message.sender),
    to: formatAddresses(message.toRecipients),
    subject: str(message.subject),
    date: str(message.date),
    body: str(message.plaintextBody) ?? str(message.htmlBody) ?? "",
    hasAttachments: attachments.length > 0 || arr(message.attachmentIds).length > 0,
    attachments,
  };
}

/**
 * `get_thread` returns `{ id, messageCount, messages }`; the local tool returns
 * the REST thread detail (`{ id, historyId, messages }`). Upstream has no
 * thread-level historyId, but every message carries the current one, so the
 * last message supplies it as Gmail's own thread detail does.
 */
export function normalizeGmailThread(raw: unknown): Record<string, unknown> {
  const thread = isRecord(raw) ? raw : {};
  const rawMessages = requiredArrayAt(raw, "messages", "get_thread");
  const last = rawMessages.length > 0 ? recordFrom(rawMessages[rawMessages.length - 1]) : {};
  return compact({
    id: str(thread.id) ?? "",
    historyId: str(thread.historyId) ?? str(last.historyId),
    messages: rawMessages.map((message) => normalizeGmailMessage(message)),
  });
}

/** `search_threads` items carry full threads; project to the REST summary shape. */
export function normalizeGmailThreadSummary(raw: unknown): Record<string, unknown> {
  const thread = recordFrom(raw);
  const messages = Array.isArray(thread.messages) ? thread.messages : [];
  const last = messages.length > 0 ? recordFrom(messages[messages.length - 1]) : {};
  return compact({
    id: thread.id,
    snippet: str(last.snippet),
    historyId: str(last.historyId),
  });
}

/** `list_drafts` items repeat the draft fields at the top level; project the summary. */
export function normalizeGmailDraftSummary(raw: unknown): Record<string, unknown> {
  const draft = recordFrom(raw);
  const message = isRecord(draft.message) ? recordFrom(draft.message) : draft;
  return compact({
    id: draft.id,
    messageId: message.messageId,
    threadId: message.threadId,
    snippet: str(message.snippet),
  });
}

/** `get_draft` flattens the draft id and message id into the message object. */
export function normalizeGmailDraft(raw: unknown): Record<string, unknown> {
  const draft = isRecord(raw) ? raw : {};
  const message = normalizeGmailMessage({ ...draft, id: str(draft.messageId) ?? draft.id });
  return { draftId: str(draft.id) ?? "", ...message };
}
