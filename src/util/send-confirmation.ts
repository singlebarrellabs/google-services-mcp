// Email send confirmation. The three Gmail send tools ask the connected
// host, through MCP form elicitation, before anything is sent. The prompt
// shows the exact recipients, subject, body, and attachments from the call
// arguments, and every outcome other than an explicit "send" refuses the
// call. This gate runs on both backends: Google's own elicitation covers
// the bridged path for external sends, but skips self-sends and saved
// always-allow choices, and the REST backend has no gate at all.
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

function unsupportedMessage(): string {
  return (
    "Email was not sent: this server confirms every email send through MCP form elicitation, " +
    "but the connected client cannot show the prompt. Connect a client that supports form " +
    `elicitation, or set ${SEND_CONFIRMATION_ENV}=off to send without confirmation ` +
    "(unattended automation only)."
  );
}

export interface SendPreview {
  to?: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  attachments?: string[];
  body?: string;
  /** Extra caller-supplied context lines, e.g. the draft or reply target id. */
  labels?: string[];
}

const MAX_BODY_CHARS = 800;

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

/** Render the exact send preview the user approves. */
export function formatSendConfirmation(preview: SendPreview): string {
  const lines = ["Send this email?"];
  for (const label of preview.labels ?? []) lines.push(`${label}`);
  const to = addressText(preview.to);
  const cc = addressText(preview.cc);
  const bcc = addressText(preview.bcc);
  if (to !== undefined) lines.push(`To: ${to}`);
  if (cc !== undefined) lines.push(`Cc: ${cc}`);
  if (bcc !== undefined) lines.push(`Bcc: ${bcc}`);
  lines.push(`Subject: ${preview.subject ?? "(none)"}`);
  const attachments = preview.attachments ?? [];
  lines.push(`Attachments: ${attachments.length > 0 ? attachments.join(", ") : "(none)"}`);
  const body = preview.body ?? "";
  lines.push("");
  lines.push("Body:");
  if (body.length > MAX_BODY_CHARS) {
    lines.push(body.slice(0, MAX_BODY_CHARS));
    lines.push(`[truncated, ${body.length} characters in full]`);
  } else {
    lines.push(body);
  }
  return lines.join("\n");
}

/**
 * Ask the host to approve one email send. `message` is the exact preview the
 * user approves. Resolves only on an explicit accept with decision "send";
 * every other outcome throws SendNotConfirmedError.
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
