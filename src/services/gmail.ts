import { createHash, randomBytes } from "node:crypto";
import type { Stats } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { Auth, gmail_v1 } from "googleapis";
import { google } from "googleapis";
import { renderMessagePdf, stripHtml } from "../util/email-pdf.js";
import type { ListPage } from "../util/pagination.js";
import { resolveSavePath } from "../util/save-path.js";
import type { ApprovedSendAttachments } from "../util/send-confirmation.js";
import { downloadDriveFile, getDriveFile } from "./drive.js";

/** A local file to attach to an outgoing message. */
export interface GmailAttachmentInput {
  /** Local filesystem path of the file to attach. */
  path: string;
  /** Attachment filename shown to recipients (defaults to the basename of `path`). */
  filename?: string;
  /** MIME type override (defaults to a guess based on the filename). */
  mimeType?: string;
  /** How the part is presented: as a download ("attachment") or embedded in the body ("inline"). */
  disposition?: "attachment" | "inline";
  /** Content-ID for inline parts so HTML can reference the image as `cid:<cid>`. */
  cid?: string;
}

export interface SendGmailOptions {
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  /** Send-as alias or address to set as the From header. */
  from?: string;
  /** Address to set as the Reply-To header. */
  replyTo?: string;
  subject: string;
  body: string;
  bodyType?: "text" | "html";
  attachments?: GmailAttachmentInput[];
  /** Drive file IDs to attach by reference (downloaded under the Gmail limit). */
  driveFileIds?: string[];
  /** Gmail thread ID to add this message to. Omitted, Gmail starts a new thread. */
  threadId?: string;
  /**
   * Digests of the attachments the user approved in the confirmation prompt.
   * When present, the bytes about to be sent are checked against them and a
   * mismatch refuses the send.
   */
  approvedAttachments?: ApprovedSendAttachments;
}

export interface ListGmailOptions {
  query?: string;
  maxResults?: number;
  /** Token from a previous page's `nextPageToken`. */
  pageToken?: string;
}

export interface GetGmailOptions {
  id: string;
  format?: "full" | "metadata" | "minimal";
}

export interface ModifyGmailOptions {
  id: string;
  addLabels?: string[];
  removeLabels?: string[];
}

export interface ReplyGmailOptions {
  threadId: string;
  messageId: string;
  body: string;
  bodyType?: "text" | "html";
  attachments?: GmailAttachmentInput[];
  /** Drive file IDs to attach by reference (downloaded under the Gmail limit). */
  driveFileIds?: string[];
  /** Send-as alias or address to set as the From header. */
  from?: string;
  /** Address to set as the Reply-To header. */
  replyTo?: string;
  /** Explicit Cc recipients, merged on top of any replyAll-derived list. */
  cc?: string | string[];
  /** Explicit Bcc recipients. Bcc is never derived from the original message. */
  bcc?: string | string[];
  /** Derive Cc from the original To + Cc headers, minus this account and `from`. */
  replyAll?: boolean;
  /** Digests of the attachments the user approved; see SendGmailOptions. */
  approvedAttachments?: ApprovedSendAttachments;
}

export interface GmailMessageSummary {
  id: string;
  threadId?: string;
  snippet?: string;
}

export interface GmailMessageDetail extends GmailMessageSummary {
  labelIds?: string[];
  from?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  subject?: string;
  date?: string;
  body: string;
  hasAttachments: boolean;
  /** Attachment metadata (filename/mimeType/size). Empty when none. */
  attachments: GmailAttachmentInfo[];
}

export interface ReplyRecipientsOptions {
  /** Explicit Cc recipients, merged on top of any replyAll-derived list. */
  cc?: string | string[];
  /** Derive Cc from the original To + Cc headers, minus this account and `from`. */
  replyAll?: boolean;
  /** Send-as alias for the reply; excluded from a replyAll derived list. */
  from?: string;
  /** The account's own address; excluded from a replyAll derived list. */
  accountEmail?: string;
}

/**
 * Recipients a reply is addressed to: the original Reply-To when set, else
 * From, plus any Cc. Shared by replyGmail and the send confirmation preview so
 * the prompt shows exactly who the reply reaches.
 */
export function replyRecipients(
  original: Pick<GmailMessageDetail, "from" | "replyTo" | "to" | "cc">,
  opts: ReplyRecipientsOptions,
): { to: string; cc: string[] } {
  const to = original.replyTo || original.from || "";
  // Gmail's reply-all: original To + Cc, minus this account (and the send-as
  // alias, which is also "me") and minus anyone already in To.
  const exclude = new Set(splitAddressList(to).map(bareAddress));
  let derivedCc: string[] = [];
  if (opts.replyAll) {
    if (opts.accountEmail) exclude.add(bareAddress(opts.accountEmail));
    if (opts.from) exclude.add(bareAddress(opts.from));
    derivedCc = uniqueAddresses(
      [splitAddressList(original.to), splitAddressList(original.cc)],
      exclude,
    );
  }
  // Explicit cc is merged on top of the derived list (and deduped against it),
  // but is never silently dropped for being the account's own address.
  const cc = uniqueAddresses([derivedCc, splitAddressList(joinRecipients(opts.cc))]);
  return { to, cc };
}

/** The account's own address, used to exclude it from a replyAll Cc list. */
export async function getGmailProfileEmail(client: Auth.OAuth2Client): Promise<string | undefined> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const profile = await gmail.users.getProfile({ userId: "me" });
  return profile.data.emailAddress ?? undefined;
}

const CRLF = "\r\n";

/** Gmail rejects messages over this size (raw RFC2822 bytes). */
const GMAIL_MESSAGE_LIMIT_BYTES = 25 * 1024 * 1024;

/** A per-attachment cap so a single huge file fails with a clear error. */
export const GMAIL_MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = GMAIL_MAX_ATTACHMENT_BYTES;

const MIME_TYPE_RE = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/;

function headerValue(
  headers: Array<{ name?: string | null; value?: string | null }> | undefined,
  name: string,
): string {
  const h = headers?.find((x) => x.name?.toLowerCase() === name.toLowerCase());
  return h?.value ? h.value : "";
}

function joinRecipients(r: string | string[] | undefined): string {
  if (!r) return "";
  return Array.isArray(r) ? r.join(", ") : r;
}

/**
 * Split a recipient header into individual addresses. A bare comma is not a
 * reliable separator: display names contain them (`"Doe, Jane" <j@x>`), so
 * commas inside quotes or angle brackets never split.
 */
export function splitAddressList(value: string | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "\\" && quoted && i + 1 < value.length) {
      current += ch + value[i + 1];
      i++;
      continue;
    }
    if (ch === '"') {
      quoted = !quoted;
      current += ch;
      continue;
    }
    if (!quoted) {
      if (ch === "<") {
        angle++;
      } else if (ch === ">" && angle > 0) {
        angle--;
      } else if (ch === "," && angle === 0) {
        out.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** Lowercased bare address: `"Doe, Jane" <J@X>` becomes `j@x`. */
function bareAddress(address: string): string {
  const angled = /<([^>]*)>/.exec(address);
  return (angled?.[1] ?? address).trim().toLowerCase();
}

/** Keep the first spelling of each address, dropping `exclude` and duplicates. */
function uniqueAddresses(lists: string[][], exclude: Set<string> = new Set()): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const address of list) {
      const bare = bareAddress(address);
      if (!bare || exclude.has(bare) || seen.has(bare)) continue;
      seen.add(bare);
      out.push(address);
    }
  }
  return out;
}

/** Convert a plain-text body to a minimal HTML fragment. */
export function plainTextToHtml(body: string): string {
  const escaped = body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
  const paragraphs = escaped
    .split(/\r?\n[ \t]*\r?\n/)
    .map((p) => `<p>${p.replace(/\r?\n/g, "<br>")}</p>`)
    .join("");
  return `<div style="white-space:pre-wrap">${paragraphs}</div>`;
}

/**
 * Decide the MIME type and payload for an outgoing body.
 *
 * The default is HTML: a Workspace that enables the admin **Append footer**
 * renders that footer as HTML, and a `text/plain` message makes Gmail flatten
 * it and drop the logo image. Plain text is escaped and converted to
 * paragraphs (`bodyType` omitted), `bodyType: "html"` passes the caller's
 * markup through, and `bodyType: "text"` is the explicit opt-out.
 */
export function resolveBodyPart(opts: { body: string; bodyType?: "text" | "html" }): {
  contentType: string;
  payload: string;
} {
  if (opts.bodyType === "text") return { contentType: "text/plain", payload: opts.body };
  if (opts.bodyType === "html") return { contentType: "text/html", payload: opts.body };
  return { contentType: "text/html", payload: plainTextToHtml(opts.body) };
}

/** Build a raw RFC2822 message. Not base64-encoded yet. */
export function buildRawMessage(opts: SendGmailOptions): string {
  const to = joinRecipients(opts.to);
  if (!to) throw new Error("A recipient is required (to).");
  if (!opts.subject.trim() && !opts.body.trim()) {
    throw new Error("A subject or a body is required.");
  }
  const lines: string[] = [];
  lines.push(`To: ${to}`);
  const cc = joinRecipients(opts.cc);
  if (cc) lines.push(`Cc: ${cc}`);
  const bcc = joinRecipients(opts.bcc);
  if (bcc) lines.push(`Bcc: ${bcc}`);
  lines.push(`Subject: ${encodeSubject(opts.subject)}`);
  lines.push("MIME-Version: 1.0");
  const part = resolveBodyPart(opts);
  lines.push(`Content-Type: ${part.contentType}; charset=UTF-8`);
  lines.push("Content-Transfer-Encoding: quoted-printable");
  lines.push("");
  lines.push(quotedPrintableEncode(part.payload));
  return lines.join(CRLF);
}

/** RFC 2045 quoted-printable encoding with 76-char soft line breaks. */
function quotedPrintableEncode(input: string): string {
  const MAX_LINE = 76;
  const out: string[] = [];
  let line = "";
  const flush = () => {
    out.push(line);
    line = "";
  };
  // Iterate code points, not UTF-16 code units: surrogate pairs (emoji, rare
  // CJK) must encode as one codepoint, never as two lone surrogates.
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    if (code === 0x0d) continue; // normalize CRLF to LF below
    if (code === 0x0a) {
      flush();
      continue;
    }
    let enc: string;
    if (code === 0x3d) {
      enc = "=3D";
    } else if (code >= 33 && code <= 126) {
      enc = ch;
    } else if (code === 32) {
      enc = " "; // trailing spaces are trimmed by flush
    } else {
      // Encode UTF-8 bytes, not UTF-16 code units: RFC 2045 allows exactly
      // 2 hex digits per =XX escape. U+2014 (—) is E2 80 94 in UTF-8.
      enc =
        Buffer.from(ch, "utf8")
          .toString("hex")
          .match(/../g)
          ?.map((b) => `=${b.toUpperCase()}`)
          .join("") ?? "";
    }
    if (line.length + enc.length > MAX_LINE - 1) {
      line += "="; // soft break
      flush();
    }
    line += enc;
  }
  flush();
  // Trailing space would be stripped by receivers; encode it.
  return out.map((l) => (l.endsWith(" ") ? `${l.slice(0, -1)}=20` : l)).join(CRLF);
}

/** RFC 2047 encoded-word for non-ASCII subjects; ASCII passes through.
 *  Encoded-words are limited to 75 characters, so a long subject is split into
 *  several, joined by a folded line break. */
function encodeSubject(subject: string): string {
  const cleaned = subject.replace(/[\r\n]+/g, " ");
  // Byte length equals char length iff the string is pure ASCII.
  if (cleaned.length === Buffer.byteLength(cleaned, "utf8")) return cleaned;
  // 56 base64 characters keeps the first line ("Subject: " + word) inside the
  // 78-character soft limit; continuation lines start with one space.
  const MAX_BASE64 = 56;
  const words: string[] = [];
  let chunk = "";
  const flush = () => {
    if (chunk.length === 0) return;
    words.push(`=?UTF-8?B?${Buffer.from(chunk, "utf8").toString("base64")}?=`);
    chunk = "";
  };
  // Split on code points so a surrogate pair or multi-byte character is never
  // cut in half.
  for (const ch of cleaned) {
    if (Buffer.byteLength(Buffer.from(chunk + ch, "utf8").toString("base64")) > MAX_BASE64) {
      flush();
    }
    chunk += ch;
  }
  flush();
  return words.join(`${CRLF} `);
}

export function sanitizeFilename(name: string): string {
  return name.replace(/["\r\n]/g, "").trim() || "attachment";
}

/** Percent-encode an RFC 2231 parameter value (attr-char is narrower than
 *  encodeURIComponent's output, so a few characters are escaped by hand). */
function rfc2231Value(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `name="..."`, or an RFC 2231 extended value when the filename is not ASCII.
 *  An ASCII fallback is emitted as well for clients that ignore `name*`. */
function filenameParam(param: string, filename: string): string {
  if (/^[\x20-\x7e]*$/.test(filename)) return `${param}="${filename}"`;
  const fallback = filename.replace(/[^\x20-\x7e]/g, "_");
  return `${param}="${fallback}"; ${param}*=utf-8''${rfc2231Value(filename)}`;
}

/** Derive a Content-ID from a filename (non-alphanumerics become dashes). */
function cidFromFilename(filename: string): string {
  return `${filename.replace(/[^A-Za-z0-9._-]/g, "-")}@mcp`;
}

/** Reject CR/LF and other control characters that would break headers. */
export function sanitizeMimeType(mimeType: string): string {
  return MIME_TYPE_RE.test(mimeType) ? mimeType : "";
}

/** Collapse CR/LF (header injection) in a raw header value. */
function sanitizeHeaderValue(value: string | undefined): string {
  return value ? value.replace(/[\r\n]+/g, " ").trim() : "";
}

/** Best-effort MIME type guess by extension; binary fallback when unknown. */
export function guessMimeType(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const table: Record<string, string> = {
    txt: "text/plain",
    md: "text/markdown",
    csv: "text/csv",
    html: "text/html",
    htm: "text/html",
    json: "application/json",
    xml: "application/xml",
    yaml: "application/yaml",
    yml: "application/yaml",
    pdf: "application/pdf",
    zip: "application/zip",
    gz: "application/gzip",
    tar: "application/x-tar",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    webp: "image/webp",
    mp3: "audio/mpeg",
    mp4: "video/mp4",
    mov: "video/quicktime",
  };
  return table[ext] ?? "application/octet-stream";
}

function generateBoundary(): string {
  return `----=_Part_${randomBytes(12).toString("hex")}`;
}

/** RFC 2045: base64 bodies are wrapped at 76 columns with CRLF. */
function foldBase64(b64: string): string {
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    chunks.push(b64.slice(i, i + 76));
  }
  return chunks.join(CRLF);
}

/** Gmail rejects the whole message when the encoded raw form is too large;
 *  catch it here so the error names the real limit instead of a bare 400. */
function assertMessageSize(raw: string): string {
  const bytes = Buffer.byteLength(raw, "utf8");
  if (bytes > GMAIL_MESSAGE_LIMIT_BYTES) {
    throw new Error(
      `Message is ${bytes} bytes once encoded, over Gmail's ${GMAIL_MESSAGE_LIMIT_BYTES}-byte ` +
        "limit (25 MB). Attachments are base64-encoded, so they cost about a third more than " +
        "their file size. Remove or resize an attachment, or share a link instead.",
    );
  }
  return raw;
}

async function readAttachment(path: string): Promise<Buffer> {
  try {
    return await readFile(path);
  } catch {
    throw new Error(`Attachment not found or unreadable: ${path}`);
  }
}

interface ResolvedAttachment {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  disposition?: "attachment" | "inline";
  cid?: string;
}

/** Resolve Drive file IDs into attachment bytes under the Gmail size cap. */
/** Google-native files have no downloadable bytes; name them for the error. */
const NATIVE_DRIVE_MIME: Record<string, string> = {
  "application/vnd.google-apps.document": "Google Docs",
  "application/vnd.google-apps.spreadsheet": "Google Sheets",
  "application/vnd.google-apps.presentation": "Google Slides",
  "application/vnd.google-apps.drawing": "Google Drawings",
  "application/vnd.google-apps.form": "Google Forms",
  "application/vnd.google-apps.script": "Google Apps Script",
};

function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function md5Hex(buffer: Buffer): string {
  return createHash("md5").update(buffer).digest("hex");
}

async function resolveDriveAttachments(
  client: Auth.OAuth2Client,
  fileIds: string[],
  approved: ApprovedSendAttachments | undefined,
): Promise<ResolvedAttachment[]> {
  const out: ResolvedAttachment[] = [];
  for (const fileId of fileIds) {
    const meta = await getDriveFile(client, { fileId });
    if (!meta?.name) {
      throw new Error(`Drive file not found: ${fileId}`);
    }
    // Drive-native files (Docs/Sheets/Slides) have no bytes to download:
    // files.get?alt=media fails on them. Say so instead of surfacing that.
    const native = NATIVE_DRIVE_MIME[meta.mimeType ?? ""];
    if (native) {
      throw new Error(
        `Cannot attach ${native} file "${meta.name}" as-is: Google-native files have no raw bytes. ` +
          "Export it first (google_drive_export) and attach the exported file, or share the link.",
      );
    }
    if (meta.size && Number(meta.size) > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Drive file too large to attach: ${meta.name} (${meta.size} bytes). ` +
          "Share the file (google_drive_share) and insert its webViewLink in the body instead.",
      );
    }
    const dl = await downloadDriveFile(client, { fileId });
    if ("savedTo" in dl) {
      throw new Error(`Unexpected savedTo result while attaching Drive file ${fileId}`);
    }
    const buffer = dl.binary ? Buffer.from(dl.data, "base64") : Buffer.from(dl.data, "utf8");
    if (approved !== undefined) {
      const expected = approved.drive[fileId];
      if (expected === undefined) {
        throw new Error(
          `Drive file "${meta.name}" has no approved content digest; nothing was sent.`,
        );
      }
      const separator = expected.indexOf(":");
      const algorithm = expected.slice(0, separator);
      const hex = expected.slice(separator + 1);
      if (algorithm !== "md5" && algorithm !== "sha256") {
        throw new Error(
          `Drive file "${meta.name}" has an unrecognized approved digest; nothing was sent.`,
        );
      }
      const actual = algorithm === "md5" ? md5Hex(buffer) : sha256Hex(buffer);
      if (actual !== hex) {
        throw new Error(
          `Drive file "${meta.name}" changed after it was approved; nothing was sent.`,
        );
      }
    }
    out.push({
      buffer,
      filename: sanitizeFilename(meta.name),
      mimeType: sanitizeMimeType(meta.mimeType ?? "") || guessMimeType(meta.name),
    });
  }
  return out;
}

/** Resolve every attachment (local paths + Drive IDs) to buffers. */
async function resolveAttachments(
  client: Auth.OAuth2Client,
  opts: SendGmailOptions,
): Promise<ResolvedAttachment[]> {
  const local = await Promise.all(
    (opts.attachments ?? []).map(async (att) => {
      const buffer = await readAttachment(att.path);
      if (opts.approvedAttachments !== undefined) {
        const expected = opts.approvedAttachments.local[att.path];
        if (expected === undefined) {
          throw new Error(
            `Attachment ${att.path} has no approved content digest; nothing was sent.`,
          );
        }
        if (sha256Hex(buffer) !== expected) {
          throw new Error(
            `Attachment ${att.path} changed after it was approved; nothing was sent.`,
          );
        }
      }
      const filename = sanitizeFilename(att.filename ?? basename(att.path));
      return {
        buffer,
        filename,
        mimeType:
          sanitizeMimeType(att.mimeType || guessMimeType(filename)) || guessMimeType(filename),
        disposition: att.disposition,
        cid: att.cid,
      };
    }),
  );
  const drive = await resolveDriveAttachments(
    client,
    opts.driveFileIds ?? [],
    opts.approvedAttachments,
  );
  return [...local, ...drive];
}

/**
 * Build a raw RFC2822 message, emitting multipart/mixed when attachments are
 * present and the exact same single-part layout as `buildRawMessage` when not.
 * `extraHeaders` (raw header lines) are inserted between Subject and MIME-Version
 * (used by replies for In-Reply-To/References). `skipValidation` lets the reply
 * path reuse this without changing its previous behavior.
 */
async function buildRawEmail(
  opts: SendGmailOptions,
  client: Auth.OAuth2Client,
  extraHeaders?: string[],
  skipValidation = false,
): Promise<string> {
  const to = sanitizeHeaderValue(joinRecipients(opts.to));
  if (!skipValidation) {
    if (!to) throw new Error("A recipient is required (to).");
    if (!opts.subject.trim() && !opts.body.trim()) {
      throw new Error("A subject or a body is required.");
    }
  }
  const lines: string[] = [];
  const from = sanitizeHeaderValue(opts.from);
  if (from) lines.push(`From: ${from}`);
  lines.push(`To: ${to}`);
  const cc = sanitizeHeaderValue(joinRecipients(opts.cc));
  if (cc) lines.push(`Cc: ${cc}`);
  const bcc = sanitizeHeaderValue(joinRecipients(opts.bcc));
  if (bcc) lines.push(`Bcc: ${bcc}`);
  const replyTo = sanitizeHeaderValue(opts.replyTo);
  if (replyTo) lines.push(`Reply-To: ${replyTo}`);
  lines.push(`Subject: ${encodeSubject(opts.subject)}`);
  if (extraHeaders?.length) lines.push(...extraHeaders);

  const attachments = await resolveAttachments(client, opts);
  const part = resolveBodyPart(opts);

  if (attachments.length === 0) {
    lines.push("MIME-Version: 1.0");
    lines.push(`Content-Type: ${part.contentType}; charset=UTF-8`);
    lines.push("Content-Transfer-Encoding: quoted-printable");
    lines.push("");
    lines.push(quotedPrintableEncode(part.payload));
    return assertMessageSize(lines.join(CRLF));
  }

  const boundary = generateBoundary();
  lines.push("MIME-Version: 1.0");
  lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  lines.push("");
  // Body part
  lines.push(`--${boundary}`);
  lines.push(`Content-Type: ${part.contentType}; charset=UTF-8`);
  lines.push("Content-Transfer-Encoding: quoted-printable");
  lines.push("");
  lines.push(quotedPrintableEncode(part.payload));
  // Blank line terminates the body part so clients render it as a block
  // separate from the attachment parts (MIME requires the empty line).
  lines.push("");
  // Attachment parts (base64 always — safe for text and binary)
  for (const att of attachments) {
    const buf = att.buffer;
    if (buf.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(
        `Attachment too large: ${att.filename} (${buf.length} bytes); the per-attachment limit is ` +
          `${MAX_ATTACHMENT_BYTES} bytes. Gmail's total limit is ${GMAIL_MESSAGE_LIMIT_BYTES} bytes ` +
          "and base64 encoding a file inflates it by a third.",
      );
    }
    const filename = att.filename;
    const mimeType = att.mimeType;
    const disposition = att.disposition === "inline" ? "inline" : "attachment";
    lines.push(`--${boundary}`);
    lines.push(`Content-Type: ${mimeType}; ${filenameParam("name", filename)}`);
    lines.push(`Content-Disposition: ${disposition}; ${filenameParam("filename", filename)}`);
    if (disposition === "inline") {
      const cid = (att.cid ?? cidFromFilename(filename)).replace(/^<|>$/g, "");
      lines.push(`Content-ID: <${cid}>`);
    }
    lines.push("Content-Transfer-Encoding: base64");
    lines.push("");
    lines.push(foldBase64(buf.toString("base64")));
  }
  lines.push(`--${boundary}--`);
  return assertMessageSize(lines.join(CRLF));
}

function toBase64Url(raw: string): string {
  return Buffer.from(raw, "utf8").toString("base64url");
}

/** A part that carries attachment bytes rather than message content. */
function isAttachmentPart(part: gmail_v1.Schema$MessagePart): boolean {
  return part.filename !== undefined && part.filename !== null && part.filename.length > 0;
}

/** First part with this MIME type that holds inline body data. */
function findBodyPart(
  parts: gmail_v1.Schema$MessagePart[],
  mimeType: string,
): gmail_v1.Schema$MessagePart | undefined {
  for (const part of parts) {
    if (isAttachmentPart(part)) continue;
    if (part.mimeType === mimeType && part.body?.data) return part;
  }
  for (const part of parts) {
    if (isAttachmentPart(part) || !Array.isArray(part.parts)) continue;
    const found = findBodyPart(part.parts, mimeType);
    if (found) return found;
  }
  return undefined;
}

/**
 * Extract the best body (prefer text/plain, then text/html) from a Gmail
 * payload tree. Attachments are skipped: a `.txt` attachment is not the body,
 * and a leading attachment part must not shadow the alternative text part.
 */
function extractBody(payload: gmail_v1.Schema$MessagePart | null | undefined): string {
  if (!payload) return "";
  if (payload.body?.data) {
    return Buffer.from(payload.body.data, "base64url").toString("utf8");
  }
  if (!Array.isArray(payload.parts)) return "";
  const candidates = payload.parts.filter((p: gmail_v1.Schema$MessagePart) => !isAttachmentPart(p));
  const preferred = findBodyPart(candidates, "text/plain") ?? findBodyPart(candidates, "text/html");
  if (preferred?.body?.data) {
    return Buffer.from(preferred.body.data, "base64url").toString("utf8");
  }
  for (const part of candidates) {
    const body = extractBody(part);
    if (body) return body;
  }
  return "";
}

function parseHeaders(headers: Array<{ name?: string | null; value?: string | null }> | undefined) {
  return {
    from: headerValue(headers, "From"),
    replyTo: headerValue(headers, "Reply-To"),
    to: headerValue(headers, "To"),
    cc: headerValue(headers, "Cc"),
    bcc: headerValue(headers, "Bcc"),
    subject: headerValue(headers, "Subject"),
    date: headerValue(headers, "Date"),
    messageId: headerValue(headers, "Message-ID"),
    references: headerValue(headers, "References"),
  };
}

/** Send an email. Returns { id, threadId }. */
export async function sendGmail(client: Auth.OAuth2Client, opts: SendGmailOptions) {
  // An empty ID is never a valid thread: it would either be ignored (a new
  // conversation silently started) or rejected by the API with a bare 400.
  const threadId = opts.threadId?.trim();
  if (threadId === "") {
    throw new Error(
      "threadId must not be empty. Pass a Gmail thread ID (e.g. from google_gmail_threads_list " +
        "or a message's threadId) to join an existing conversation, or omit threadId to start a " +
        "new one.",
    );
  }
  const raw = toBase64Url(await buildRawEmail(opts, client));
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.messages.send({
    userId: "me",
    // Omit the key entirely when absent: `threadId: undefined` is not the same
    // request body, and the tests pin that.
    requestBody: { raw, ...(threadId ? { threadId } : {}) },
  });
  return res.data as { id: string; threadId?: string };
}

/** List messages, newest first, optionally filtered by a Gmail query. */
export async function listGmailMessages(
  client: Auth.OAuth2Client,
  opts: ListGmailOptions,
): Promise<ListPage<GmailMessageSummary>> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.messages.list({
    userId: "me",
    q: opts.query || undefined,
    maxResults: opts.maxResults ?? 25,
    ...(opts.pageToken !== undefined ? { pageToken: opts.pageToken } : {}),
  });
  return {
    items: (res.data.messages ?? []).map((m: gmail_v1.Schema$Message) => ({
      id: m.id as string,
      threadId: m.threadId as string | undefined,
      snippet: m.snippet as string | undefined,
    })),
    ...(res.data.nextPageToken ? { nextPageToken: res.data.nextPageToken } : {}),
  };
}

/** Get a single message with parsed headers, body and attachment flags. */
export async function getGmailMessage(
  client: Auth.OAuth2Client,
  opts: GetGmailOptions,
): Promise<GmailMessageDetail> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.messages.get({
    userId: "me",
    id: opts.id,
    format: opts.format ?? "full",
  });
  return mapGmailMessage(res.data);
}

/** Whether any part of the tree is an attachment, however deeply nested. */
function hasAttachmentParts(payload: gmail_v1.Schema$MessagePart | null | undefined): boolean {
  if (!payload) return false;
  if (isAttachmentPart(payload)) return true;
  return Array.isArray(payload.parts) && payload.parts.some(hasAttachmentParts);
}

/** Map a raw Gmail message into a parsed detail (headers, body, attachments). */
function mapGmailMessage(msg: gmail_v1.Schema$Message): GmailMessageDetail {
  const payload = msg.payload ?? ({} as gmail_v1.Schema$MessagePart);
  const headers = payload.headers ?? [];
  const parsed = parseHeaders(headers);
  const attachments = collectAttachments(payload);
  return {
    id: msg.id ?? "",
    threadId: msg.threadId ?? undefined,
    labelIds: msg.labelIds ?? [],
    snippet: msg.snippet ?? undefined,
    from: parsed.from,
    to: parsed.to,
    ...(parsed.cc !== undefined ? { cc: parsed.cc } : {}),
    ...(parsed.bcc !== undefined ? { bcc: parsed.bcc } : {}),
    ...(parsed.replyTo !== undefined ? { replyTo: parsed.replyTo } : {}),
    subject: parsed.subject,
    date: parsed.date,
    body: extractBody(payload),
    hasAttachments: hasAttachmentParts(payload),
    attachments,
  };
}

// ---- Threads --------------------------------------------------------------

export interface GmailThreadSummary {
  id: string;
  snippet?: string;
  historyId?: string;
}

export interface GmailThreadDetail extends GmailThreadSummary {
  messages: GmailMessageDetail[];
}

/** Get a thread with every message parsed (headers, body, attachments). */
export async function getGmailThread(
  client: Auth.OAuth2Client,
  opts: { id: string; format?: "full" | "metadata" | "minimal" },
): Promise<GmailThreadDetail> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.threads.get({
    userId: "me",
    id: opts.id,
    format: opts.format ?? "full",
  });
  const thread = res.data;
  return {
    id: thread.id ?? "",
    historyId: thread.historyId ?? undefined,
    messages: (thread.messages ?? []).map(mapGmailMessage),
  };
}

/** List threads, newest first, optionally filtered by a Gmail query. */
export async function listGmailThreads(
  client: Auth.OAuth2Client,
  opts: { query?: string; maxResults?: number; pageToken?: string },
): Promise<ListPage<GmailThreadSummary>> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.threads.list({
    userId: "me",
    q: opts.query || undefined,
    maxResults: opts.maxResults ?? 25,
    ...(opts.pageToken !== undefined ? { pageToken: opts.pageToken } : {}),
  });
  return {
    items: (res.data.threads ?? []).map((t: gmail_v1.Schema$Thread) => ({
      id: t.id as string,
      snippet: t.snippet as string | undefined,
      historyId: t.historyId as string | undefined,
    })),
    ...(res.data.nextPageToken ? { nextPageToken: res.data.nextPageToken } : {}),
  };
}

/** Add/remove labels on a message. Returns the updated labelIds. */
export async function modifyGmailMessage(client: Auth.OAuth2Client, opts: ModifyGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.messages.modify({
    userId: "me",
    id: opts.id,
    requestBody: {
      addLabelIds: opts.addLabels ?? [],
      removeLabelIds: opts.removeLabels ?? [],
    },
  });
  const data = res.data as { id?: string | null; labelIds?: string[] | null };
  return { id: data.id ?? opts.id, labelIds: data.labelIds ?? [] };
}

/** Reply to an existing message inside its thread, using proper In-Reply-To/References. */
export async function replyGmail(client: Auth.OAuth2Client, opts: ReplyGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  const orig = (await gmail.users.messages.get({ userId: "me", id: opts.messageId })).data;
  const headers = orig.payload?.headers ?? [];
  const parsed = parseHeaders(headers);

  // The profile round-trip happens only when replyAll needs the account's own
  // address to exclude.
  const accountEmail = opts.replyAll
    ? ((await gmail.users.getProfile({ userId: "me" })).data.emailAddress ?? undefined)
    : undefined;
  const { to, cc } = replyRecipients(
    { from: parsed.from, replyTo: parsed.replyTo, to: parsed.to, cc: parsed.cc },
    { cc: opts.cc, replyAll: opts.replyAll, from: opts.from, accountEmail },
  );

  const subject = (
    parsed.subject.startsWith("Re:") ? parsed.subject : `Re: ${parsed.subject}`
  ).replace(/[\r\n]+/g, " ");
  const raw = toBase64Url(
    await buildRawEmail(
      {
        to,
        cc,
        bcc: opts.bcc,
        subject,
        body: opts.body,
        bodyType: opts.bodyType,
        attachments: opts.attachments,
        driveFileIds: opts.driveFileIds,
        from: opts.from,
        replyTo: opts.replyTo,
        approvedAttachments: opts.approvedAttachments,
      },
      client,
      [
        `In-Reply-To: ${parsed.messageId}`,
        `References: ${[parsed.references, parsed.messageId].filter(Boolean).join(" ")}`,
      ],
      true,
    ),
  );

  const res = await gmail.users.messages.send({
    userId: "me",
    requestBody: { raw, threadId: opts.threadId },
  });
  return res.data as { id: string; threadId?: string };
}

// ---- Attachments ---------------------------------------------------------

export interface GmailAttachmentInfo {
  id: string;
  /** Stable across messages.get calls — use for lookups. Gmail rotates `id`. */
  partId?: string;
  filename: string;
  mimeType: string;
  size?: number;
}

export type GmailAttachmentData =
  | (GmailAttachmentInfo & {
      /** Decoded text, for text-like MIME types that decode cleanly as UTF-8. */
      kind: "text";
      text: string;
    })
  | (GmailAttachmentInfo & {
      /** Base64url-encoded raw bytes: binary MIME types, or text that is not UTF-8. */
      kind: "base64";
      dataBase64: string;
    })
  | (GmailAttachmentInfo & {
      /** Local path the raw bytes were written to. */
      kind: "saved";
      savedTo: string;
    });

/** Inline attachment payload cap. Larger attachments must be saved to disk. */
export const DEFAULT_GMAIL_ATTACHMENT_MAX_BYTES = 6 * 1024 * 1024;

function overCapError(filename: string, size: number, maxBytes: number): Error {
  return new Error(
    `Attachment "${filename}" is ${size} bytes, over the ${maxBytes}-byte inline limit. ` +
      "Pass saveToPath to write it to disk instead.",
  );
}

/**
 * Bytes the client receives for a result, measured the way it is actually sent:
 * the tool puts `JSON.stringify(result, null, 2)` into `content[0].text`
 * (util/result.ts), then the transport stringifies that envelope again — so the
 * payload is escaped twice. A NUL byte costs 7 bytes here, not 1 or 6.
 */
function inlineFrameBytes(result: GmailAttachmentData): number {
  const toolText = JSON.stringify(result, null, 2);
  return Buffer.byteLength(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      result: { content: [{ type: "text", text: toolText }] },
    }),
  );
}

function overFrameCapError(
  filename: string,
  frameBytes: number,
  rawBytes: number,
  maxBytes: number,
): Error {
  return new Error(
    `Attachment "${filename}" is ${rawBytes} bytes raw, ${frameBytes} bytes as a JSON-RPC frame, ` +
      `over the ${maxBytes}-byte inline limit (JSON escaping inflates NUL runs and base64). ` +
      "Pass saveToPath to write it to disk instead.",
  );
}
/** Walk a Gmail payload tree collecting attachment parts. */
function collectAttachments(
  payload: gmail_v1.Schema$MessagePart | null | undefined,
): GmailAttachmentInfo[] {
  const out: GmailAttachmentInfo[] = [];
  const walk = (p: gmail_v1.Schema$MessagePart | null | undefined) => {
    if (!p) return;
    if (p.filename && p.body?.attachmentId) {
      out.push({
        id: p.body.attachmentId,
        partId: p.partId as string | undefined,
        filename: p.filename as string,
        mimeType: p.mimeType ?? "application/octet-stream",
        size: p.body.size as number | undefined,
      });
    }
    if (Array.isArray(p.parts)) p.parts.forEach(walk);
  };
  walk(payload);
  return out;
}

/** A partId of "" is Gmail's root part; print it as something a reader can act on. */
function labelPart(partId: string | undefined): string {
  if (partId === "") return "<root>";
  return partId ?? "<unknown>";
}

function describeAttachmentPart(part: GmailAttachmentInfo): string {
  const size = part.size === undefined ? "" : `, ${part.size} bytes`;
  return `${labelPart(part.partId)} (${part.filename}, ${part.mimeType}${size})`;
}

/**
 * Pick the attachment the caller meant. `partId` is stable, so it is tried
 * first; `attachmentId` rotates on every `messages.get`, so it only works when
 * the caller's id happens to be from the same fetch. Beyond that, a lone
 * attachment is unambiguous, and metadata from `list_attachments` can separate
 * several parts. Guessing is never allowed: an unmatched id is an error.
 */
function resolveAttachment(
  atts: GmailAttachmentInfo[],
  opts: {
    attachmentId: string;
    partId?: string;
    filename?: string;
    mimeType?: string;
    size?: number;
  },
): GmailAttachmentInfo | undefined {
  // Match on presence, not truthiness: partId "" is the root part.
  if (opts.partId !== undefined) {
    const byPartId = atts.find((a) => a.partId === opts.partId);
    if (byPartId !== undefined) return byPartId;
  }
  const byAttachmentId = atts.find((a) => a.id === opts.attachmentId);
  if (byAttachmentId !== undefined) return byAttachmentId;
  if (atts.length === 1) return atts[0];
  if (opts.filename !== undefined) {
    const byMetadata = atts.find(
      (a) =>
        a.filename === opts.filename &&
        (opts.mimeType === undefined || a.mimeType === opts.mimeType) &&
        (opts.size === undefined || a.size === opts.size),
    );
    if (byMetadata !== undefined) return byMetadata;
  }
  return undefined;
}

function isTextMime(mime: string): boolean {
  return (
    mime.startsWith("text/") ||
    /(json|xml|csv|javascript|yaml|markdown|rtf)$/i.test(mime) ||
    mime.endsWith("+json") ||
    mime.endsWith("+xml")
  );
}

/** List attachments on a message (metadata only, no bytes). */
export async function listGmailAttachments(
  client: Auth.OAuth2Client,
  opts: GetGmailOptions,
): Promise<GmailAttachmentInfo[]> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.messages.get({ userId: "me", id: opts.id, format: "full" });
  return collectAttachments(res.data.payload);
}

/** One file-bearing part of a message with a SHA-256 digest of its bytes. */
export interface AttachmentDigest {
  filename: string;
  mimeType: string;
  size: number;
  sha256: string;
  /** True when Gmail returned the bytes inline (`body.data`) rather than by attachment id. */
  inline: boolean;
}

/**
 * Inventory every file-bearing part of a message (including small attachments
 * Gmail returns inline in `body.data` without an attachment id) and hash its
 * bytes. A part whose filename is set but whose bytes cannot be fetched
 * throws, so a caller can refuse the send.
 */
export async function listAttachmentDigests(
  client: Auth.OAuth2Client,
  messageId: string,
): Promise<AttachmentDigest[]> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const msg = (await gmail.users.messages.get({ userId: "me", id: messageId, format: "full" }))
    .data;
  const parts: gmail_v1.Schema$MessagePart[] = [];
  const walk = (p: gmail_v1.Schema$MessagePart | null | undefined) => {
    if (!p) return;
    if (p.filename && p.filename.length > 0) parts.push(p);
    if (Array.isArray(p.parts)) p.parts.forEach(walk);
  };
  walk(msg.payload);
  const out: AttachmentDigest[] = [];
  for (const part of parts) {
    const filename = part.filename as string;
    const mimeType = part.mimeType ?? "application/octet-stream";
    if (part.body?.attachmentId) {
      // Download with the fresh id from this fetch: Gmail rotates it per read.
      const res = await gmail.users.messages.attachments.get({
        userId: "me",
        messageId,
        id: part.body.attachmentId,
      });
      const raw = res.data.data;
      // A genuinely empty attachment returns `data: ""`; only a missing value
      // is unreadable.
      if (typeof raw !== "string") {
        throw new Error(`Gmail returned no bytes for attachment "${filename}".`);
      }
      const bytes = Buffer.from(raw, "base64url");
      out.push({
        filename,
        mimeType,
        size: bytes.length,
        sha256: sha256Hex(bytes),
        inline: false,
      });
      continue;
    }
    if (typeof part.body?.data === "string") {
      // An empty string is a valid zero-byte inline attachment.
      const bytes = Buffer.from(part.body.data, "base64url");
      out.push({
        filename,
        mimeType,
        size: bytes.length,
        sha256: sha256Hex(bytes),
        inline: true,
      });
      continue;
    }
    throw new Error(`Attachment "${filename}" has neither inline bytes nor an attachment id.`);
  }
  return out;
}

/** Download a single attachment by messageId + attachmentId (or stable partId). */
export async function getGmailAttachment(
  client: Auth.OAuth2Client,
  opts: GetGmailOptions & {
    attachmentId: string;
    partId?: string;
    /** Filename from list_attachments, used to disambiguate a rotated attachmentId. */
    filename?: string;
    /** MIME type from list_attachments, paired with filename for disambiguation. */
    mimeType?: string;
    /** Size in bytes from list_attachments, paired with filename for disambiguation. */
    size?: number;
    /** Write raw bytes here instead of returning them inline. */
    saveToPath?: string;
    /** Inline payload cap in raw bytes (default 6 MB). Ignored when saving to disk. */
    maxBytes?: number;
  },
): Promise<GmailAttachmentData> {
  const savePath =
    opts.saveToPath === undefined ? undefined : await resolveSavePath(opts.saveToPath);
  const maxBytes = opts.maxBytes ?? DEFAULT_GMAIL_ATTACHMENT_MAX_BYTES;
  const gmail = google.gmail({ version: "v1", auth: client });
  const msg = (await gmail.users.messages.get({ userId: "me", id: opts.id, format: "full" })).data;
  const atts = collectAttachments(msg.payload);
  // Gmail rotates body.attachmentId on every messages.get call, so a caller's
  // stored attachmentId may no longer match. resolveAttachment tries the stable
  // partId (including "" for the root part), then the id, then a lone part.
  const part = resolveAttachment(atts, opts);
  if (part === undefined) {
    const known = atts.map(describeAttachmentPart).join(", ");
    throw new Error(
      `Attachment not found on message ${opts.id} (attachmentId ${opts.attachmentId}` +
        `${opts.partId !== undefined ? `, partId ${labelPart(opts.partId)}` : ""}). ` +
        (atts.length > 0
          ? "Gmail rotates attachmentId on every messages.get, so a stored id can stop matching; " +
            "pass the stable partId from list_attachments. " +
            `Known parts: ${known}.`
          : "The message reports no attachments."),
    );
  }
  const filename = part.filename;
  if (savePath === undefined && part.size !== undefined && part.size > maxBytes) {
    throw overCapError(filename, part.size, maxBytes);
  }
  // Always download with the FRESH attachmentId from this fetch: Gmail rotates
  // it, so the caller's copy is only an identifier for the earlier response.
  const attachmentId = part.id;
  const res = await gmail.users.messages.attachments.get({
    userId: "me",
    messageId: opts.id,
    id: attachmentId,
  });
  // A missing body is not an empty attachment: returning `dataBase64: ""` for a
  // part whose metadata claims bytes would report a successful download of
  // nothing. An attachment that is genuinely empty returns `data: ""`.
  if (res.data.data === undefined || res.data.data === null) {
    throw new Error(
      `Attachment "${part.filename}" returned no data for message ${opts.id}; nothing was downloaded.`,
    );
  }
  const dataBase64 = res.data.data;
  const bytes = Buffer.from(dataBase64, "base64url");
  // The pre-download gate needs part.size; fall back to the decoded length,
  // which also covers a part that did not match metadata.
  if (savePath === undefined && bytes.length > maxBytes) {
    throw overCapError(filename, bytes.length, maxBytes);
  }
  const mimeType = part.mimeType;
  const info: GmailAttachmentInfo = {
    id: attachmentId,
    partId: part.partId,
    filename,
    mimeType,
    // The decoded length is the number of bytes in hand. The API's sizes are
    // not always present, and reporting 0 for a file we did download is wrong.
    size: bytes.length,
  };
  if (savePath !== undefined) {
    await mkdir(dirname(savePath), { recursive: true });
    await writeFile(savePath, bytes);
    return { ...info, kind: "saved", savedTo: savePath };
  }
  // Decode before deciding: an escaped payload can be far larger than the raw
  // bytes (NUL runs, quote-heavy JSON, CRLF-heavy CSV), and the frame is what
  // the client actually receives.
  let decoded: string | undefined;
  if (isTextMime(mimeType)) {
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      // Not valid UTF-8 (e.g. Latin-1 or UTF-16): return the bytes instead of
      // silently mangling them into U+FFFD replacement characters.
    }
  }
  if (decoded !== undefined) {
    const candidate: GmailAttachmentData = { ...info, kind: "text", text: decoded };
    const frame = inlineFrameBytes(candidate);
    if (frame > maxBytes) throw overFrameCapError(filename, frame, bytes.length, maxBytes);
    return candidate;
  }
  const candidate: GmailAttachmentData = { ...info, kind: "base64", dataBase64 };
  const frame = inlineFrameBytes(candidate);
  if (frame > maxBytes) throw overFrameCapError(filename, frame, bytes.length, maxBytes);
  return candidate;
}

/** HTML bodies above this size are refused rather than scanned by stripper regexes. */
export const MAX_PDF_HTML_BYTES = 2 * 1024 * 1024;

export interface GmailMessagePdfOptions {
  id: string;
  /** Local path for the PDF. Resolved against the save root like every saveToPath. */
  saveToPath: string;
  /** Replace a file already at that path. Default false. */
  overwrite?: boolean;
  /** Render even when the message already carries a PDF attachment. Default false. */
  force?: boolean;
}

export interface GmailMessagePdfResult {
  savedTo: string;
  bytes: number;
  /** Which body part the rendition came from. */
  source: "text/plain" | "text/html";
  /** Characters the built-in PDF fonts cannot draw; written as "?" instead. */
  replacedCharacters: number;
}

/** A PDF the sender already attached, found anywhere in the part tree. */
interface PdfPart {
  filename: string;
  partId?: string;
}

/**
 * Find a PDF part by MIME type or by a `.pdf` filename. `collectAttachments`
 * only lists parts with an attachment id, and Gmail leaves small parts inline
 * with `body.data` only, so the tree is walked directly. Either signal is
 * enough: a sender's file renamed to `application/octet-stream` is still the
 * document to file, and a part typed `application/pdf` is a PDF whatever it is
 * called.
 */
function findPdfPart(payload: gmail_v1.Schema$MessagePart | null | undefined): PdfPart | undefined {
  if (!payload) return undefined;
  const filename = payload.filename ?? "";
  const looksPdf =
    payload.mimeType?.toLowerCase() === "application/pdf" || /\.pdf$/i.test(filename);
  const hasContent = Boolean(payload.body?.attachmentId || payload.body?.data);
  if (looksPdf && hasContent) {
    return {
      filename: filename === "" ? "(unnamed)" : filename,
      partId: payload.partId ?? undefined,
    };
  }
  for (const part of payload.parts ?? []) {
    const found = findPdfPart(part);
    if (found) return found;
  }
  return undefined;
}

/**
 * Best body for a rendition, keeping the MIME type so an HTML part can be
 * stripped rather than written out as markup. Attachments are skipped: a
 * receipt's `.txt` sibling is not the body.
 */
function extractBodyForPdf(
  payload: gmail_v1.Schema$MessagePart | null | undefined,
): { source: "text/plain" | "text/html"; text: string } | undefined {
  if (!payload) return undefined;
  const mimeType = payload.mimeType;
  if (payload.body?.data && (mimeType === "text/plain" || mimeType === "text/html")) {
    return {
      source: mimeType,
      text: Buffer.from(payload.body.data, "base64url").toString("utf8"),
    };
  }
  if (!Array.isArray(payload.parts)) return undefined;
  const candidates = payload.parts.filter((p: gmail_v1.Schema$MessagePart) => !isAttachmentPart(p));
  const preferred = findBodyPart(candidates, "text/plain") ?? findBodyPart(candidates, "text/html");
  if (
    preferred?.body?.data &&
    (preferred.mimeType === "text/plain" || preferred.mimeType === "text/html")
  ) {
    return {
      source: preferred.mimeType,
      text: Buffer.from(preferred.body.data, "base64url").toString("utf8"),
    };
  }
  for (const part of candidates) {
    const found = extractBodyForPdf(part);
    if (found) return found;
  }
  return undefined;
}

async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

/**
 * Write a message to a PDF as plain text. Refuses when the sender already
 * attached a PDF, unless force is set: that file is the sender's document and
 * a rendition is a fallback. The write goes to a sibling temp file and is
 * renamed over the target, so a failure cannot leave a half-written PDF under
 * the final name.
 */
export async function gmailMessageToPdf(
  client: Auth.OAuth2Client,
  opts: GmailMessagePdfOptions,
): Promise<GmailMessagePdfResult> {
  const target = await resolveSavePath(opts.saveToPath);
  const gmail = google.gmail({ version: "v1", auth: client });
  const message = (await gmail.users.messages.get({ userId: "me", id: opts.id, format: "full" }))
    .data;
  const pdfPart = findPdfPart(message.payload);
  if (pdfPart !== undefined && opts.force !== true) {
    throw new Error(
      `Message ${opts.id} already carries the sender's PDF "${pdfPart.filename}"` +
        (pdfPart.partId === undefined ? "" : ` (part ${labelPart(pdfPart.partId)})`) +
        ". Download it with google_gmail_get_attachment so the sender's document is what gets filed. " +
        "Pass force: true to write a text rendition instead.",
    );
  }
  const extracted = extractBodyForPdf(message.payload);
  if (extracted === undefined) {
    throw new Error(
      `Message ${opts.id} has no text/plain or text/html part, only attachments or non-text parts, ` +
        "so there is no text to render. Nothing was written.",
    );
  }
  const bytes = Buffer.byteLength(extracted.text, "utf8");
  if (extracted.source === "text/html" && bytes > MAX_PDF_HTML_BYTES) {
    throw new Error(
      `Message ${opts.id} has a ${bytes}-byte HTML body, over the ${MAX_PDF_HTML_BYTES}-byte limit for a rendition. ` +
        "Read the body with google_gmail_get, or download the sender's own file with " +
        "google_gmail_get_attachment. Nothing was written.",
    );
  }
  const body = extracted.source === "text/html" ? stripHtml(extracted.text) : extracted.text;
  if (body.trim() === "") {
    throw new Error(
      `Message ${opts.id} produced no text: its ${extracted.source} part is ` +
        (extracted.source === "text/html" ? "empty once markup is removed" : "empty") +
        ". Nothing was written.",
    );
  }
  const headers = parseHeaders(message.payload?.headers);
  const { buffer, replacedCharacters } = await renderMessagePdf({
    from: headers.from ?? "",
    to: headers.to ?? "",
    subject: headers.subject ?? "",
    date: headers.date ?? "",
    // Fall back to the API's id: a message without a Message-ID header still
    // needs a footer that names something a reader can look up.
    messageId: headers.messageId ?? opts.id,
    body,
  });
  const existing = await statOrNull(target);
  if (existing?.isDirectory() === true) {
    throw new Error(`"${target}" is a directory. Pass a file path.`);
  }
  if (existing !== null && opts.overwrite !== true) {
    throw new Error(`"${target}" already exists. Pass overwrite: true to replace it.`);
  }
  await mkdir(dirname(target), { recursive: true });
  // Write beside the target and rename over it, so a failure mid-write cannot
  // leave a truncated PDF under the final name. rename() replacing a file that
  // appeared after the check above is accepted: the caller is the only writer
  // of a path it just named.
  const tempPath = `${dirname(target)}/${basename(target)}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(tempPath, buffer, { flag: "wx" });
    await rename(tempPath, target);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
  return {
    savedTo: target,
    bytes: buffer.length,
    source: extracted.source,
    replacedCharacters,
  };
}

// ---- Drafts ---------------------------------------------------------------

export interface DraftSummary {
  id: string;
  messageId?: string;
  threadId?: string;
  snippet?: string;
}

export interface DraftDetail extends GmailMessageDetail {
  draftId: string;
}

/** Create a draft (same options as send, but nothing is delivered). */
export async function createGmailDraft(
  client: Auth.OAuth2Client,
  opts: SendGmailOptions,
): Promise<DraftSummary> {
  const raw = toBase64Url(await buildRawEmail(opts, client));
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.drafts.create({
    userId: "me",
    requestBody: { message: { raw } },
  });
  return {
    id: res.data.id as string,
    messageId: res.data.message?.id as string | undefined,
    threadId: res.data.message?.threadId as string | undefined,
  };
}

/** Update an existing draft (replaces the raw message, preserving id/threadId). */
export async function updateGmailDraft(
  client: Auth.OAuth2Client,
  opts: SendGmailOptions & { id: string; threadId?: string },
): Promise<DraftSummary> {
  const raw = toBase64Url(await buildRawEmail(opts, client));
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.drafts.update({
    userId: "me",
    id: opts.id,
    requestBody: {
      id: opts.id,
      message: { raw, threadId: opts.threadId },
    },
  });
  return {
    id: res.data.id as string,
    messageId: res.data.message?.id as string | undefined,
    threadId: res.data.message?.threadId as string | undefined,
  };
}

/** List drafts, newest first. */
export async function listGmailDrafts(
  client: Auth.OAuth2Client,
  opts: { maxResults?: number; pageToken?: string },
): Promise<ListPage<DraftSummary>> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.drafts.list({
    userId: "me",
    maxResults: opts.maxResults ?? 25,
    ...(opts.pageToken !== undefined ? { pageToken: opts.pageToken } : {}),
  });
  return {
    items: (res.data.drafts ?? []).map((d: gmail_v1.Schema$Draft) => ({
      id: d.id as string,
      messageId: d.message?.id as string | undefined,
      threadId: d.message?.threadId as string | undefined,
      snippet: d.message?.snippet as string | undefined,
    })),
    ...(res.data.nextPageToken ? { nextPageToken: res.data.nextPageToken } : {}),
  };
}

/** Get a single draft with parsed headers and body. */
export async function getGmailDraft(
  client: Auth.OAuth2Client,
  opts: GetGmailOptions,
): Promise<DraftDetail> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.drafts.get({ userId: "me", id: opts.id, format: "full" });
  const draft = res.data;
  const msg = draft.message ?? ({} as gmail_v1.Schema$Message);
  const payload = msg.payload ?? ({} as gmail_v1.Schema$MessagePart);
  const headers = payload.headers ?? [];
  const parsed = parseHeaders(headers);
  return {
    draftId: draft.id ?? "",
    id: msg.id ?? "",
    threadId: msg.threadId ?? undefined,
    labelIds: msg.labelIds ?? [],
    snippet: msg.snippet ?? undefined,
    from: parsed.from,
    to: parsed.to,
    ...(parsed.cc !== undefined ? { cc: parsed.cc } : {}),
    ...(parsed.bcc !== undefined ? { bcc: parsed.bcc } : {}),
    ...(parsed.replyTo !== undefined ? { replyTo: parsed.replyTo } : {}),
    subject: parsed.subject,
    date: parsed.date,
    body: extractBody(payload),
    hasAttachments: hasAttachmentParts(payload),
    attachments: collectAttachments(payload),
  };
}

/** Send an existing draft. */
export async function sendGmailDraft(client: Auth.OAuth2Client, opts: GetGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.drafts.send({ userId: "me", requestBody: { id: opts.id } });
  return res.data as { id: string; threadId?: string };
}

/** Delete a draft. */
export async function deleteGmailDraft(client: Auth.OAuth2Client, opts: GetGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  await gmail.users.drafts.delete({ userId: "me", id: opts.id });
  return { deleted: true, id: opts.id };
}

// ---- Labels ---------------------------------------------------------------

export interface GmailLabel {
  id: string;
  name: string;
  type?: string;
  messageListVisibility?: string;
  labelListVisibility?: string;
}

export interface CreateGmailLabelOptions {
  name: string;
  messageListVisibility?: string;
  labelListVisibility?: string;
}

export interface UpdateGmailLabelOptions {
  id: string;
  name?: string;
  messageListVisibility?: string;
  labelListVisibility?: string;
}

/** List all labels. */
export async function listGmailLabels(client: Auth.OAuth2Client): Promise<GmailLabel[]> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.labels.list({ userId: "me" });
  return (res.data.labels ?? []).map((l: gmail_v1.Schema$Label) => ({
    id: l.id as string,
    name: l.name as string,
    type: l.type as string | undefined,
    messageListVisibility: l.messageListVisibility as string | undefined,
    labelListVisibility: l.labelListVisibility as string | undefined,
  }));
}

/** Create a custom label. */
export async function createGmailLabel(
  client: Auth.OAuth2Client,
  opts: CreateGmailLabelOptions,
): Promise<GmailLabel> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.labels.create({
    userId: "me",
    requestBody: {
      name: opts.name,
      messageListVisibility: opts.messageListVisibility,
      labelListVisibility: opts.labelListVisibility,
    },
  });
  return res.data as GmailLabel;
}

/** Delete a label. */
export async function deleteGmailLabel(client: Auth.OAuth2Client, opts: GetGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  await gmail.users.labels.delete({ userId: "me", id: opts.id });
  return { deleted: true, id: opts.id };
}

/** Update a custom label (name, message/label list visibility). */
export async function updateGmailLabel(
  client: Auth.OAuth2Client,
  opts: UpdateGmailLabelOptions,
): Promise<GmailLabel> {
  const requestBody: gmail_v1.Schema$Label = {};
  if (opts.name !== undefined) requestBody.name = opts.name;
  if (opts.messageListVisibility !== undefined) {
    requestBody.messageListVisibility = opts.messageListVisibility;
  }
  if (opts.labelListVisibility !== undefined) {
    requestBody.labelListVisibility = opts.labelListVisibility;
  }
  if (Object.keys(requestBody).length === 0) {
    throw new Error(
      "Nothing to update: provide at least one of name, messageListVisibility, or labelListVisibility.",
    );
  }
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.labels.update({
    userId: "me",
    id: opts.id,
    requestBody,
  });
  return res.data as GmailLabel;
}

// ---- Settings -------------------------------------------------------------

export interface VacationSettings {
  enableAutoReply?: boolean;
  responseSubject?: string;
  responseBodyPlainText?: string;
  responseBodyHtml?: string;
  startTime?: string;
  endTime?: string;
}

export interface UpdateVacationSettingsOptions {
  enableAutoReply?: boolean;
  responseSubject?: string;
  responseBodyPlainText?: string;
  responseBodyHtml?: string;
  startTime?: string;
  endTime?: string;
}

export interface SendAsInfo {
  sendAsEmail: string;
  displayName?: string;
  isDefault?: boolean;
  isPrimary?: boolean;
}

export interface GmailFilterInfo {
  id?: string;
  criteria?: Record<string, unknown>;
  action?: Record<string, unknown>;
}

export interface CreateFilterOptions {
  criteria?: Record<string, unknown>;
  action?: Record<string, unknown>;
}

/** Get the vacation (out-of-office) responder settings. */
export async function getVacationSettings(client: Auth.OAuth2Client): Promise<VacationSettings> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.settings.getVacation({ userId: "me" });
  return res.data as VacationSettings;
}

/** Update the vacation (out-of-office) responder settings. */
export async function updateVacationSettings(
  client: Auth.OAuth2Client,
  opts: UpdateVacationSettingsOptions,
): Promise<VacationSettings> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.settings.updateVacation({
    userId: "me",
    requestBody: {
      enableAutoReply: opts.enableAutoReply,
      responseSubject: opts.responseSubject,
      responseBodyPlainText: opts.responseBodyPlainText,
      responseBodyHtml: opts.responseBodyHtml,
      startTime: opts.startTime,
      endTime: opts.endTime,
    },
  });
  return res.data as VacationSettings;
}

/** List send-as aliases. */
export async function listSendAs(client: Auth.OAuth2Client): Promise<SendAsInfo[]> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.settings.sendAs.list({ userId: "me" });
  return (res.data.sendAs ?? []).map((s: gmail_v1.Schema$SendAs) => ({
    sendAsEmail: s.sendAsEmail as string,
    displayName: s.displayName as string | undefined,
    isDefault: s.isDefault as boolean | undefined,
    isPrimary: s.isPrimary as boolean | undefined,
  }));
}

/** List Gmail filters. */
export async function listGmailFilters(client: Auth.OAuth2Client): Promise<GmailFilterInfo[]> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.settings.filters.list({ userId: "me" });
  return (res.data.filter ?? []).map((f: gmail_v1.Schema$Filter) => ({
    id: f.id as string | undefined,
    criteria: f.criteria as Record<string, unknown> | undefined,
    action: f.action as Record<string, unknown> | undefined,
  }));
}

/** Create a Gmail filter (auto-archive/apply rules). */
export async function createGmailFilter(
  client: Auth.OAuth2Client,
  opts: CreateFilterOptions,
): Promise<GmailFilterInfo> {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.settings.filters.create({
    userId: "me",
    requestBody: {
      criteria: opts.criteria,
      action: opts.action,
    },
  });
  return res.data as GmailFilterInfo;
}

/** Delete a Gmail filter. */
export async function deleteGmailFilter(
  client: Auth.OAuth2Client,
  opts: GetGmailOptions,
): Promise<{ deleted: true; id: string }> {
  const gmail = google.gmail({ version: "v1", auth: client });
  await gmail.users.settings.filters.delete({ userId: "me", id: opts.id });
  return { deleted: true, id: opts.id };
}

// ---- Trash / delete -------------------------------------------------------

/** Move a message to trash. */
export async function trashGmailMessage(client: Auth.OAuth2Client, opts: GetGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.messages.trash({ userId: "me", id: opts.id });
  const data = res.data as { id?: string | null; labelIds?: string[] | null };
  return { id: data.id ?? opts.id, labelIds: data.labelIds ?? [] };
}

/** Restore a message from trash. */
export async function untrashGmailMessage(client: Auth.OAuth2Client, opts: GetGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  const res = await gmail.users.messages.untrash({ userId: "me", id: opts.id });
  const data = res.data as { id?: string | null; labelIds?: string[] | null };
  return { id: data.id ?? opts.id, labelIds: data.labelIds ?? [] };
}

/** Permanently delete a message. */
export async function deleteGmailMessage(client: Auth.OAuth2Client, opts: GetGmailOptions) {
  const gmail = google.gmail({ version: "v1", auth: client });
  await gmail.users.messages.delete({ userId: "me", id: opts.id });
  return { deleted: true, id: opts.id };
}
