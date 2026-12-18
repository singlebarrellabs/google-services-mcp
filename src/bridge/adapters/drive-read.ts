// Read-only Drive adapters.
//
// Measured against the live unauthenticated `tools/list` on 2026-12-11
// (`https://drivemcp.googleapis.com/mcp/v1`, 18 tools). Parameter names below
// are the upstream ones, not the local tool's:
//
//   search_files          query, pageSize, pageToken, orderBy, snippetVerbosity,
//                         excludeContentSnippets, includeRichMetadata,
//                         includeExternalityState
//   list_recent_files     pageSize, pageToken, orderBy, snippetVerbosity,
//                         excludeContentSnippets, includeExternalityState
//   get_file_metadata     fileId, excludeContentSnippets, includeRichMetadata,
//                         includeExternalityState, snippetVerbosity
//   get_file_permissions  fileId
//   download_file_content fileId, exportMimeType, revisionId
//                         (text payload is base64; no outputSchema declared)
//   read_file_content     fileId, includeComments
//                         (output: { fileContent, title, viewUrl, ... })
//
// Upstream file objects use `title`, `fileSize`, `viewUrl` and a single
// `parentId`; the local REST shape uses `name`, `size`, `webViewLink` and a
// `parents` array. Output keys measured 2026-12-11: `list_recent_files` ->
// `files`, `nextPageToken`; `get_file_permissions` -> `permissions`. mapResult translates so callers see one shape in both modes.
//
// Value-level audit 2026-12-17: `google_drive_export` matched REST's data,
// binary flag and save bytes after stripping the UTF-8 byte-order mark Google
// prepends to `download_file_content` text/plain exports (text/html, text/csv
// and application/pdf matched unchanged), so it is `exact`; it stays held from
// `auto` as a precaution for the strict surface's form-elicitation gate
// (docs/TOOLS.md), which did not prompt in the 2026-12-17 audit.
// `google_drive_list` stays `partial`: search_files with a query
// matched item values and order once `orderBy: modifiedTime desc` is sent, but
// list_recent_files returned a different item set from REST's Drive listing
// (8 of the top 10 matched core fields with the same sort order, with items 8
// and 9 differing), and the default upstream page size is 10 where the local
// tool defaults to 25. The adapter now sends pageSize 25 when omitted and the
// REST sort order.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { resolveSavePath } from "../../util/save-path.js";
import type { BridgedToolAdapter } from "../adapter.js";
import { arrayAt, recordFrom, stripOuid } from "./wire-shape.js";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Drop absent optional arguments; Google rejects explicit nulls. */
function compact(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function toLocalFile(raw: unknown): Record<string, unknown> {
  const file = asRecord(raw) ?? {};
  const parentId = typeof file.parentId === "string" ? file.parentId : undefined;
  return compact({
    id: file.id,
    name: file.title ?? file.name,
    mimeType: file.mimeType,
    size: file.fileSize ?? file.size,
    createdTime: file.createdTime,
    modifiedTime: file.modifiedTime,
    webViewLink: stripOuid(file.viewUrl ?? file.webViewLink),
    parents: parentId !== undefined ? [parentId] : file.parents,
    trashed: file.trashed,
  });
}

/** get_file_metadata declares the File object at the top level; accept a wrapper too. */
function filePayload(raw: unknown): unknown {
  const record = asRecord(raw);
  return record !== undefined && record.file !== undefined ? record.file : raw;
}

function filesFrom(raw: unknown): unknown[] {
  return arrayAt(raw, "files", "search_files");
}

function permissionsFrom(raw: unknown): Record<string, unknown>[] {
  if (typeof recordFrom(raw).nextPageToken === "string") {
    throw new Error(
      "Google returned more file permissions than one page; google_drive_list_permissions has no pageToken argument. Use --mode rest to see the rest.",
    );
  }
  const list = arrayAt(raw, "permissions", "get_file_permissions");
  return list.map((entry) => {
    const permission = asRecord(entry) ?? {};
    return compact({
      id: permission.id,
      type: permission.type,
      role: permission.role,
      emailAddress: permission.emailAddress,
      domain: permission.domain,
      allowFileDiscovery: permission.allowFileDiscovery,
    });
  });
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * `download_file_content` declares a base64-encoded text payload. Accept the
 * plain string the tool describes as well as the object/`image` shapes an MCP
 * server commonly wraps it in, so a schema drift cannot corrupt the bytes.
 */
function downloadPayload(raw: unknown): { text: string } {
  if (typeof raw === "string") return { text: raw };
  const record = asRecord(raw);
  if (record !== undefined) {
    for (const key of ["data", "content", "base64"]) {
      const value = record[key];
      if (typeof value === "string") return { text: value };
    }
  }
  throw new Error("download_file_content returned no usable payload");
}

interface DownloadBytes {
  bytes: Buffer;
  binary: boolean;
}

function decodeDownload(raw: unknown): DownloadBytes {
  const { text } = downloadPayload(raw);
  const dataUri = /^data:[^,]*;base64,/.exec(text);
  const body = (dataUri === null ? text : text.slice(dataUri[0].length)).replace(/\s+/g, "");
  if (body.length > 0 && body.length % 4 === 0 && BASE64.test(body)) {
    return { bytes: Buffer.from(body, "base64"), binary: true };
  }
  // The upstream is documented as base64. If it ever answers with plain text,
  // keep the text intact instead of writing a mangled binary blob.
  return { bytes: Buffer.from(text, "utf8"), binary: false };
}

/**
 * A MIME type whose bytes are meant to be read as text. Matched exactly rather
 * than by substring: `openxmlformats` contains "xml", and a DOCX is not text.
 */
function isTextMimeType(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const mime = value.split(";")[0]?.trim().toLowerCase() ?? "";
  return (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/x-yaml" ||
    mime === "application/yaml" ||
    mime === "application/csv"
  );
}

const PDF_MAGIC = Buffer.from("%PDF-", "latin1");
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const ALLOWED_CONTROLS = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1a, 0x1b]);
// Bytes Windows-1252 leaves undefined; a text file rarely contains them.
const UNDEFINED_CP1252 = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);

/** BOM-less UTF-16 shows a zero byte in every other position for ASCII text. */
function bomlessUtf16(bytes: Buffer): "utf-16le" | "utf-16be" | null {
  if (bytes.length < 4) return null;
  let evenZeros = 0;
  let oddZeros = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] !== 0) continue;
    if (index % 2 === 0) evenZeros += 1;
    else oddZeros += 1;
  }
  const pairs = Math.floor(bytes.length / 2);
  if (oddZeros / pairs > 0.3 && evenZeros / pairs < 0.05) return "utf-16le";
  if (evenZeros / pairs > 0.3 && oddZeros / pairs < 0.05) return "utf-16be";
  return null;
}

/** Disallowed control characters make a decoded string binary, not text. */
function hasBinaryControls(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 && !ALLOWED_CONTROLS.has(code)) return true;
  }
  return false;
}

function decodeWith(bytes: Buffer, label: string): string | null {
  try {
    return new TextDecoder(label, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Decode a payload that carries no MIME type, or return null when the bytes
 * are binary. The whole buffer is checked, not a sample: an 8 KiB cut through
 * a multi-byte character would otherwise misclassify a valid text file.
 *
 * UTF-8 is tried first, then Windows-1252, which cannot fail and covers the
 * CSV or log file that one accented character keeps out of UTF-8.
 */
function cleanUtf16(bytes: Buffer, label: "utf-16le" | "utf-16be"): string | null {
  const decoded = decodeWith(bytes, label);
  if (decoded === null || hasBinaryControls(decoded)) return null;
  return decoded;
}

function decodeText(bytes: Buffer): string | null {
  if (bytes.length === 0) return "";
  if (bytes.subarray(0, 5).equals(PDF_MAGIC) || bytes.subarray(0, 4).equals(ZIP_MAGIC)) {
    return null;
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return cleanUtf16(bytes.subarray(2), "utf-16le");
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return cleanUtf16(bytes.subarray(2), "utf-16be");
  }
  const start =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const body = bytes.subarray(start);

  const utf16 = bomlessUtf16(body);
  if (utf16 !== null) return cleanUtf16(body, utf16);

  for (const byte of body) {
    if (byte < 0x20 && !ALLOWED_CONTROLS.has(byte)) return null;
  }

  // UTF-8 first: its continuation bytes include values Windows-1252 leaves
  // undefined, so screening before this would reject valid Japanese or
  // Cyrillic text.
  const utf8 = decodeWith(body, "utf-8");
  if (utf8 !== null) return utf8;

  if (body.some((byte) => UNDEFINED_CP1252.has(byte))) return null;
  // Dense high bytes are more likely BOM-less UTF-16 or binary than a
  // Windows-1252 document. Returning base64 is honest; decoding it as cp1252
  // would turn 日本 into mojibake.
  const highBytes = body.filter((byte) => byte >= 0x80).length;
  if (highBytes / body.length > 0.2) return null;
  // Every remaining byte is valid Windows-1252; the control-byte screen above
  // is what keeps binary payloads out of this branch.
  return new TextDecoder("windows-1252").decode(body);
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** Google prepends a UTF-8 byte-order mark to MCP text/plain exports; REST omits it. */
function stripUtf8Bom(bytes: Buffer): Buffer {
  return bytes.length >= 3 && bytes.subarray(0, 3).equals(UTF8_BOM) ? bytes.subarray(3) : bytes;
}

interface DownloadOptions {
  /** Remove a leading UTF-8 byte-order mark from text payloads (exports). */
  stripLeadingBomForText?: boolean;
}

async function downloadResult(
  raw: unknown,
  args: Record<string, unknown>,
  options: DownloadOptions = {},
): Promise<unknown> {
  // `download_file_content` base64-encodes every payload, including a text
  // export. Decode first; only the returned representation depends on the
  // MIME type, or on the bytes when a download has no MIME type.
  const payload = decodeDownload(raw);
  if (
    options.stripLeadingBomForText === true &&
    typeof args.mimeType === "string" &&
    isTextMimeType(args.mimeType)
  ) {
    payload.bytes = stripUtf8Bom(payload.bytes);
  }
  if (typeof args.saveToPath === "string" && args.saveToPath.length > 0) {
    return saveTo(args.saveToPath, payload.bytes);
  }
  if (payload.binary) {
    if (typeof args.mimeType === "string") {
      if (isTextMimeType(args.mimeType)) {
        return { data: payload.bytes.toString("utf8"), binary: false };
      }
    } else {
      const decoded = decodeText(payload.bytes);
      if (decoded !== null) return { data: decoded, binary: false };
    }
  }
  return {
    data: payload.binary ? payload.bytes.toString("base64") : payload.bytes.toString("utf8"),
    binary: payload.binary,
  };
}

async function saveTo(
  saveToPath: string,
  bytes: string | Uint8Array,
): Promise<{ savedTo: string }> {
  const target = await resolveSavePath(saveToPath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
  return { savedTo: target };
}

export const DriveReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_drive_list",
    domain: "drive",
    // `search_files` requires a query; `list_recent_files` is the recent-files
    // listing the local tool promises when no query is given.
    googleTool: (args) =>
      typeof args.query === "string" && args.query.length > 0
        ? "search_files"
        : "list_recent_files",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) =>
      compact({
        query: typeof args.query === "string" && args.query.length > 0 ? args.query : undefined,
        // Match the local default (25) instead of upstream's 10, and ask for
        // the local tool's newest-first order.
        pageSize: args.pageSize ?? 25,
        pageToken: args.pageToken,
        orderBy: "modifiedTime desc",
      }),
    mapResult: (raw) => {
      const record = asRecord(raw) ?? {};
      return compact({
        items: filesFrom(raw).map(toLocalFile),
        nextPageToken: record.nextPageToken,
      });
    },
  },
  {
    localName: "google_drive_get",
    domain: "drive",
    googleTool: "get_file_metadata",
    readOnly: true,
    parity: "additive",
    mapArgs: (args) => compact({ fileId: args.fileId }),
    mapResult: (raw) => toLocalFile(filePayload(raw)),
  },
  {
    localName: "google_drive_download",
    domain: "drive",
    googleTool: "download_file_content",
    readOnly: true,
    parity: "exact",
    // Upstream also accepts exportMimeType/revisionId; the local tool exposes
    // neither, so they are never sent.
    mapArgs: (args) => compact({ fileId: args.fileId }),
    mapResult: (raw, args) => downloadResult(raw, args),
  },
  {
    localName: "google_drive_list_permissions",
    domain: "drive",
    googleTool: "get_file_permissions",
    readOnly: true,
    parity: "additive",
    mapArgs: (args) => compact({ fileId: args.fileId }),
    mapResult: (raw) => permissionsFrom(raw),
  },
  {
    localName: "google_drive_export",
    domain: "drive",
    // Export bytes come from `download_file_content` with `exportMimeType`;
    // `read_file_content` is a natural-language reader and cannot export. The
    // local `mimeType` maps onto `exportMimeType`, so the requested format is
    // honored rather than dropped.
    googleTool: "download_file_content",
    readOnly: true,
    parity: "exact",
    // Precautionary hold: upstream may ask for form elicitation on files the
    // app cannot open directly (not triggered in the 2026-12-17 audit); keep
    // the tool on REST in auto so those files still work.
    holdFromAuto: true,
    mapArgs: (args) => compact({ fileId: args.fileId, exportMimeType: args.mimeType }),
    mapResult: (raw, args) => downloadResult(raw, args, { stripLeadingBomForText: true }),
  },
];
