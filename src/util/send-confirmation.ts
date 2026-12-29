// Email send confirmation. Every Gmail send tool (send, reply, draft send,
// and the Google-only forward proxy) asks the connected host, through MCP
// form elicitation, before anything is sent. The prompt shows the account,
// the From and Reply-To overrides, the effective To, Cc, and Bcc recipients,
// the subject, the full body, and every attachment, and every outcome other
// than an explicit "send" refuses the call. The gate is local because Google's
// endpoint skips the prompt for self-sends and can offer saved always-allow
// choices (Google Workspace MCP form elicitation guide,
// https://developers.google.com/workspace/guides/mcp-elicitation, checked
// 2026-12-29), and the REST backend has no gate at all.
//
// The prompt is rebuilt after the user accepts and compared with what they
// approved, including file-content digests, so a draft, original message,
// Drive file, or local attachment that changed during the wait refuses the
// send.
//
// Operators running unattended automation can disable the gate with
// GOOGLE_MCP_SEND_CONFIRMATION=off. An unknown value fails startup, the
// same posture as GOOGLE_MCP_GMAIL_REST_WRITES.

import type { ElicitationHandler } from "../bridge/client.js";
import { BridgeElicitationUnsupportedError } from "../bridge/errors.js";

export const SEND_CONFIRMATION_ENV = "GOOGLE_MCP_SEND_CONFIRMATION";

const ON_VALUES = new Set(["on", "true", "1", "yes"]);
const OFF_VALUES = new Set(["off", "false", "0", "no"]);

/** Parse GOOGLE_MCP_SEND_CONFIRMATION. Unset or empty keeps confirmation on. */
export function sendConfirmationEnabled(raw: string | undefined): boolean {
  if (raw === undefined || raw.trim() === "") return true;
  const value = raw.trim().toLowerCase();
  if (ON_VALUES.has(value)) return true;
  if (OFF_VALUES.has(value)) return false;
  throw new Error(
    `${SEND_CONFIRMATION_ENV} must be one of on, true, 1, yes, off, false, 0, no, or unset`,
  );
}

/** The send was refused at the confirmation gate. Nothing was sent. */
export class SendNotConfirmedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SendNotConfirmedError";
  }
}

/**
 * Content digests of the attachments the user approved. The gate attaches
 * them to the handler arguments under APPROVED_SEND, and the send path checks
 * the bytes it is about to send against them before building the message.
 */
export interface ApprovedSendAttachments {
  /** Local attachment path -> SHA-256 hex of the approved bytes. */
  local: Record<string, string>;
  /**
   * Drive file id -> algorithm-prefixed digest of the approved bytes:
   * "md5:<hex>" when Drive reported an MD5 checksum, else "sha256:<hex>" of
   * the bytes downloaded at preview time.
   */
  drive: Record<string, string>;
}

/** Symbol key under which the gate hands the approved digests to the handler. */
export const APPROVED_SEND: unique symbol = Symbol("approvedSendAttachments");

/** Read the approved digests the gate attached to a handler's arguments, if any. */
export function approvedAttachmentsOf(args: unknown): ApprovedSendAttachments | undefined {
  if (args === null || typeof args !== "object") return undefined;
  const value = (args as Record<symbol, unknown>)[APPROVED_SEND];
  if (value === null || typeof value !== "object") return undefined;
  const record = value as Partial<ApprovedSendAttachments>;
  if (record.local === null || typeof record.local !== "object") return undefined;
  if (record.drive === null || typeof record.drive !== "object") return undefined;
  return record as ApprovedSendAttachments;
}

function unsupportedMessage(): string {
  return (
    "Email was not sent: this server confirms every email send through MCP form elicitation, " +
    "but the connected client cannot show the prompt. Connect a client that supports form " +
    `elicitation, or set ${SEND_CONFIRMATION_ENV}=off to send without confirmation ` +
    "(unattended automation only)."
  );
}

export type PreviewAddress = string | string[];

export interface SendPreview {
  from?: string;
  replyTo?: string;
  to?: PreviewAddress;
  cc?: PreviewAddress;
  bcc?: PreviewAddress;
  subject?: string;
  attachments?: string[];
  body?: string;
  /** Extra caller-supplied context lines, e.g. the draft or reply target id. */
  labels?: string[];
}

function addressText(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() || undefined;
  if (Array.isArray(value)) {
    const joined = value
      .filter((entry): entry is string => typeof entry === "string")
      .join(", ")
      .trim();
    return joined || undefined;
  }
  return undefined;
}

/**
 * Collapse control characters and line breaks so a caller-supplied value
 * cannot forge extra field lines in the prompt. The body keeps its own line
 * breaks and sits between explicit markers.
 */
export function oneLine(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip control characters on purpose
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
}

/**
 * True when a header field carries a control character. Recipients and header
 * overrides with one are refused before the prompt, so the approved field is
 * exactly the field that is sent.
 */
export function hasHeaderControl(value: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is being detected
  return /[\u0000-\u001f\u007f]/.test(value);
}

/** Render the send preview the user approves. The body is shown in full. */
export function formatSendConfirmation(preview: SendPreview): string {
  const lines = ["Send this email?"];
  for (const label of preview.labels ?? []) lines.push(oneLine(label));
  if (preview.from !== undefined) lines.push(`From: ${oneLine(preview.from)}`);
  const to = addressText(preview.to);
  const cc = addressText(preview.cc);
  const bcc = addressText(preview.bcc);
  if (preview.replyTo !== undefined) lines.push(`Reply-To: ${oneLine(preview.replyTo)}`);
  if (to !== undefined) lines.push(`To: ${oneLine(to)}`);
  if (cc !== undefined) lines.push(`Cc: ${oneLine(cc)}`);
  if (bcc !== undefined) lines.push(`Bcc: ${oneLine(bcc)}`);
  lines.push(`Subject: ${oneLine(preview.subject ?? "(none)")}`);
  const attachments = (preview.attachments ?? []).map(oneLine);
  lines.push(`Attachments: ${attachments.length > 0 ? attachments.join("; ") : "(none)"}`);
  lines.push("");
  lines.push("----- body start -----");
  lines.push(preview.body ?? "");
  lines.push("----- body end -----");
  return lines.join("\n");
}

/**
 * Ask the host to approve one email send. `message` is the preview the user
 * approves. Resolves only on an explicit accept with decision "send"; every
 * other outcome throws SendNotConfirmedError.
 */
export async function confirmEmailSend(
  elicit: ElicitationHandler | undefined,
  message: string,
): Promise<void> {
  if (elicit === undefined) throw new SendNotConfirmedError(unsupportedMessage());
  let result: Awaited<ReturnType<ElicitationHandler>>;
  try {
    result = await elicit({
      mode: "form",
      message,
      requestedSchema: {
        type: "object",
        properties: {
          decision: {
            type: "string",
            title: "Send this email?",
            enum: ["send", "do_not_send"],
            enumNames: ["Send email", "Do not send"],
          },
        },
        required: ["decision"],
      },
    });
  } catch (error) {
    if (error instanceof BridgeElicitationUnsupportedError) {
      throw new SendNotConfirmedError(unsupportedMessage());
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw new SendNotConfirmedError(
      `Email was not sent: the confirmation prompt failed (${detail}).`,
    );
  }
  if (result.action !== "accept") {
    throw new SendNotConfirmedError(
      `Email was not sent: the user did not approve the send (${result.action}).`,
    );
  }
  if (result.content?.decision !== "send") {
    throw new SendNotConfirmedError('Email was not sent: the user chose "Do not send".');
  }
}
