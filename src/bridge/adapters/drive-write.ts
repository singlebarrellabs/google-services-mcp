// Drive write adapters. All but create_folder are partial: upstream names File
// fields `title`, `fileSize`, `parentId` and `viewUrl`, takes content inline or
// base64-encoded (a local `path` is read and sent as `base64Content`), and
// moves a file by replacing its parent rather than adding one. create_folder
// matched REST result, readback and link in the 2026-12-17 audit and is exact.
//
// Measured 2026-12-13 with an authenticated `tools/list` and live calls on the
// personal account:
//
//   create_file:           title (required), mimeType, textContent, base64Content,
//                          contentMimeType, parentId, disableConversionToGoogleType
//   update_file:           fileId (required), title, parentId, starred, ...
//                          no mimeType and no content
//   trash_file:            fileId (required); empty result
//   copy_file:             fileId (required), title, parentId
//   upload_file_revision:  fileId (required), textContent/base64Content,
//                          contentMimeType; result has no title or parent
//
// File results carry: id, title, mimeType, fileSize, createdTime, modifiedTime,
// viewUrl, parentId, trashed. `update_file` with `parentId` was measured to
// leave exactly that parent, i.e. it moves the file and drops every other
// parent. The local move removes only the named parent, so a file with several
// parents would lose them; google_drive_move stays on REST.
//
// `/mcp/v1self` was listed on 2026-12-13 and serves create_file, copy_file,
// trash_file and update_file; share_file, upload_file_revision, request_access
// and the comment tools are v1-only. A content replacement through
// google_drive_update is refused on v1self, because the upstream tool it needs
// is not served there.

import { readFile, stat } from "node:fs/promises";
import { configuredMaxUploadBytes } from "../../util/upload-limit.js";
import type { BridgeCallContext, BridgedToolAdapter } from "../adapter.js";
import { compact, recordFrom, stripOuid } from "./wire-shape.js";

type Args = Record<string, unknown>;

const GOOGLE_NATIVE_CONTENT_ERROR =
  "A Google-native file takes no uploaded content; create it blank and write to it " +
  "with google_docs_batch_update, google_sheets_batch_update or google_slides_batch_update, " +
  "or use --mode rest.";

function isGoogleNative(mimeType: unknown): boolean {
  return (
    typeof mimeType === "string" &&
    mimeType.trim().toLowerCase().startsWith("application/vnd.google-apps.")
  );
}

function uploadTooLarge(path: string, size: number, limit: number): Error {
  return new Error(
    `Upload file ${path} is ${size} bytes, over the ${limit}-byte bridge upload limit. ` +
      "Use --mode rest to stream a larger file or raise GOOGLE_MCP_MAX_UPLOAD_BYTES.",
  );
}

async function readUploadPath(path: unknown): Promise<Buffer> {
  if (typeof path !== "string" || path.length === 0) {
    throw new Error(
      "Google's Drive MCP takes path as a local file path string. Use --mode rest for other " +
        "values.",
    );
  }
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(path);
  } catch {
    throw new Error(`Upload file not found or unreadable: ${path}`);
  }
  if (!info.isFile()) throw new Error(`Upload path must be a regular file: ${path}`);
  const limit = configuredMaxUploadBytes();
  if (info.size > limit) throw uploadTooLarge(path, info.size, limit);
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch {
    throw new Error(`Upload file not found or unreadable: ${path}`);
  }
  if (bytes.length > limit) throw uploadTooLarge(path, bytes.length, limit);
  return bytes;
}

async function uploadWithPath(args: Args): Promise<Args> {
  if (isGoogleNative(args.mimeType)) {
    throw new Error(GOOGLE_NATIVE_CONTENT_ERROR);
  }
  const bytes = await readUploadPath(args.path);
  const mapped: Args = {
    title: args.name,
    mimeType: args.mimeType,
    base64Content: bytes.toString("base64"),
    contentMimeType: args.mimeType,
    // Keep a blob a blob, matching the inline-text mapping.
    disableConversionToGoogleType: true,
  };
  if (typeof args.parentFolderId === "string" && args.parentFolderId.length > 0) {
    mapped.parentId = args.parentFolderId;
  }
  return mapped;
}

async function updateWithPath(args: Args, context?: { variant: "v1" | "v1self" }): Promise<Args> {
  if (context?.variant === "v1self") {
    throw new Error(
      "A content replacement uses upload_file_revision, which Google serves only on v1. " +
        "Rename on v1self, or use --mcp-variant v1.",
    );
  }
  if (args.name !== undefined) {
    throw new Error(
      "Google splits a rename and a content replacement into two calls, so they cannot be " +
        "combined here. Do them separately, or use --mode rest.",
    );
  }
  if (isGoogleNative(args.mimeType)) {
    throw new Error(
      "A Google-native file takes no uploaded content, so its type cannot be set with a " +
        "content replacement. Use --mode rest.",
    );
  }
  const bytes = await readUploadPath(args.path);
  return {
    fileId: args.fileId,
    base64Content: bytes.toString("base64"),
    contentMimeType:
      typeof args.mimeType === "string" && args.mimeType.length > 0
        ? args.mimeType
        : "application/octet-stream",
  };
}

/** The local tools return a Drive file record; upstream renames several keys. */
function driveFile(raw: unknown): Args {
  const record = recordFrom(raw);
  const file = record.file === undefined ? record : recordFrom(record.file);
  const parentId = typeof file.parentId === "string" ? file.parentId : undefined;
  return compact({
    id: file.id,
    name: file.name ?? file.title,
    mimeType: file.mimeType,
    size: file.size ?? file.fileSize,
    createdTime: file.createdTime,
    modifiedTime: file.modifiedTime,
    webViewLink: stripOuid(file.webViewLink ?? file.viewUrl),
    parents: file.parents ?? (parentId !== undefined ? [parentId] : undefined),
    trashed: file.trashed,
  });
}

/**
 * The local share tool returns `{ id }`, the created permission id.
 * `share_file` returns only `{shareableLink}` for link sharing (whose Drive
 * permission id is the fixed `anyoneWithLink`) and an empty object for other
 * recipients, so a user or group share reads the permission id back from
 * `get_file_permissions`. When that readback fails or finds no match, the
 * result is `{ id: null, warning }` because the share may be in effect.
 */
function unconfirmedShare(warning: string): Args {
  return { id: null, warning };
}

async function sharedPermissionId(
  raw: unknown,
  args: Args,
  context: BridgeCallContext | undefined,
): Promise<Args> {
  const record = recordFrom(raw);
  const permission = record.permission === undefined ? record : recordFrom(record.permission);
  const direct = permission.id ?? permission.permissionId;
  if (typeof direct === "string" && direct.length > 0) return { id: direct };
  if (args.type === "anyone") return { id: "anyoneWithLink" };
  const email = typeof args.email === "string" ? args.email.toLowerCase() : undefined;
  if (context !== undefined && typeof args.fileId === "string" && email !== undefined) {
    let listing: unknown;
    try {
      // get_file_permissions accepts only fileId (no page token), so the
      // readback searches the listing that tool returns.
      listing = await context.callTool("get_file_permissions", { fileId: args.fileId });
    } catch {
      return unconfirmedShare(
        "Google's share_file reported success but the permission readback failed. The share " +
          "may be in effect; check permissions with --mode rest before retrying.",
      );
    }
    const permissions = recordFrom(listing).permissions;
    const entries = Array.isArray(permissions) ? permissions : [];
    const match = entries
      .map((entry) => recordFrom(entry))
      .find(
        (entry) =>
          typeof entry.emailAddress === "string" && entry.emailAddress.toLowerCase() === email,
      );
    if (match !== undefined && typeof match.id === "string" && match.id.length > 0) {
      return { id: match.id };
    }
    return unconfirmedShare(
      "Google's share_file reported success but returned no permission id, and no matching " +
        "permission was listed by get_file_permissions. The share may be in effect; check " +
        "permissions with --mode rest before retrying.",
    );
  }
  return unconfirmedShare(
    "Google's share_file reported success without a permission id, and no permission readback " +
      "was available. The share may be in effect; check permissions with --mode rest before " +
      "retrying.",
  );
}

export const DriveWriteAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_drive_upload",
    domain: "drive",
    googleTool: "create_file",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      if (args.parentFolderId !== undefined && typeof args.parentFolderId !== "string") {
        throw new Error(
          "Google's Drive MCP takes parentFolderId as a string. Use --mode rest for other " +
            "values.",
        );
      }
      if (args.path !== undefined) return uploadWithPath(args);
      const isNativeMime = isGoogleNative(args.mimeType);
      const hasContent = typeof args.content === "string" && args.content.length > 0;
      const hasAnyContent = args.content !== undefined && args.content !== "";
      if (isNativeMime && hasAnyContent) {
        throw new Error(GOOGLE_NATIVE_CONTENT_ERROR);
      }
      if (!isNativeMime) {
        if (args.content !== undefined && typeof args.content !== "string") {
          throw new Error(
            "Google's Drive MCP takes inline content as a string. Use --mode rest to send " +
              "other content.",
          );
        }
        if (!hasContent) {
          throw new Error(
            "Google's Drive MCP creates an empty file only for Google-native types. For an " +
              "empty file of another type, use --mode rest.",
          );
        }
      }
      const mapped: Args = { title: args.name, mimeType: args.mimeType };
      if (hasContent) {
        mapped.textContent = args.content;
        mapped.contentMimeType = args.mimeType;
        // Keep a blob a blob: the upstream default converts known text types
        // to Google-native files, which the local upload does not.
        mapped.disableConversionToGoogleType = true;
      }
      if (typeof args.parentFolderId === "string" && args.parentFolderId.length > 0) {
        mapped.parentId = args.parentFolderId;
      }
      return mapped;
    },
    mapResult: (raw) => driveFile(raw),
  },
  {
    localName: "google_drive_update",
    domain: "drive",
    // Replacing content is a different upstream tool from renaming.
    googleTool: (args, context) =>
      context?.variant !== "v1self" && (args.content !== undefined || args.path !== undefined)
        ? "upload_file_revision"
        : "update_file",
    readOnly: false,
    parity: "partial",
    mapArgs: (args, context) => {
      if (args.path !== undefined) return updateWithPath(args, context);
      if (args.content !== undefined && typeof args.content !== "string") {
        throw new Error(
          "Google's Drive MCP takes inline content as a string. Use --mode rest to send " +
            "other content.",
        );
      }
      const hasContent = args.content !== undefined;
      if (hasContent && context?.variant === "v1self") {
        throw new Error(
          "A content replacement uses upload_file_revision, which Google serves only on v1. " +
            "Rename on v1self, or use --mcp-variant v1.",
        );
      }
      if (hasContent && args.content === "") {
        throw new Error(
          "Google's upload_file_revision needs non-empty content. Omit content to rename, or " +
            "use --mode rest.",
        );
      }
      if (hasContent && args.name !== undefined) {
        throw new Error(
          "Google splits a rename and a content replacement into two calls, so they cannot be " +
            "combined here. Do them separately, or use --mode rest.",
        );
      }
      if (hasContent) {
        if (
          typeof args.mimeType === "string" &&
          args.mimeType.trim().toLowerCase().startsWith("application/vnd.google-apps.")
        ) {
          throw new Error(
            "A Google-native file takes no uploaded content, so its type cannot be set with a " +
              "content replacement. Use --mode rest.",
          );
        }
        return {
          fileId: args.fileId,
          textContent: args.content,
          // The local update defaults a text replacement to text/plain.
          contentMimeType: args.mimeType ?? "text/plain",
        };
      }
      if (args.mimeType !== undefined) {
        throw new Error(
          "Google's update_file has no mimeType field; a type change needs a content revision. " +
            "Pass content with the new mimeType, or use --mode rest.",
        );
      }
      const mapped: Args = { fileId: args.fileId };
      if (args.name !== undefined) mapped.title = args.name;
      return mapped;
    },
    mapResult: (raw) => driveFile(raw),
  },
  {
    localName: "google_drive_trash",
    domain: "drive",
    googleTool: "trash_file",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => ({ fileId: args.fileId }),
    // Upstream returns an empty result; the local tool reports the trashed file.
    mapResult: (_raw, args) => ({ status: "trashed", fileId: args.fileId, trashed: true }),
  },
  {
    localName: "google_drive_copy",
    domain: "drive",
    googleTool: "copy_file",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      const mapped: Args = { fileId: args.fileId };
      // The local copy omits an empty name rather than sending a blank title.
      if (typeof args.name === "string" && args.name.length > 0) mapped.title = args.name;
      return mapped;
    },
    mapResult: (raw) => driveFile(raw),
  },
  {
    localName: "google_drive_create_folder",
    domain: "drive",
    googleTool: "create_file",
    readOnly: false,
    parity: "exact",
    mapArgs: (args) => {
      if (args.parentFolderId !== undefined && typeof args.parentFolderId !== "string") {
        throw new Error(
          "Google's Drive MCP takes parentFolderId as a string. Use --mode rest for other " +
            "values.",
        );
      }
      return {
        title: args.name,
        mimeType: "application/vnd.google-apps.folder",
        ...(args.parentFolderId !== undefined && args.parentFolderId.length > 0
          ? { parentId: args.parentFolderId }
          : {}),
      };
    },
    mapResult: (raw) => driveFile(raw),
  },
  {
    localName: "google_drive_share",
    domain: "drive",
    googleTool: "share_file",
    readOnly: false,
    v1Only: true,
    // Value-level audit 2026-12-18: link sharing matched REST result (`id`
    // `anyoneWithLink`) and permission readback on v1; the call prompted for
    // an approval_choice once. Domain sharing, ownership transfer, and
    // sendNotificationEmail: false are refused, so it stays partial.
    parity: "partial",
    mapArgs: (args) => {
      if (args.type === "domain" || args.domain !== undefined) {
        throw new Error(
          "Google's share_file has no domain sharing field, so domain sharing cannot be " +
            "honored. Remove domain sharing, or use --mode rest.",
        );
      }
      if (args.role === "owner" || args.transferOwnership === true) {
        throw new Error(
          "Google's share_file cannot grant ownership or transfer ownership. " +
            "Use role writer, commenter or reader, or use --mode rest.",
        );
      }
      if (args.sendNotificationEmail === false) {
        throw new Error(
          "Google's share_file exposes no notification option, so sendNotificationEmail: false " +
            "cannot be honored. Leave it unset, or use --mode rest.",
        );
      }
      const role = args.role;
      if (typeof role !== "string" || role.length === 0) {
        throw new Error("share_file requires a role.");
      }
      const mapped: Args = { fileId: args.fileId, role };
      const type = args.type === undefined ? "user" : args.type;
      if (type === "anyone") {
        if (args.email !== undefined) {
          throw new Error(
            "Google's share_file takes exactly one recipient, so type anyone cannot also carry " +
              "an email. Remove email, or use --mode rest.",
          );
        }
        mapped.permissionId = "anyoneWithLink";
        return mapped;
      }
      if (type !== "user" && type !== "group") {
        throw new Error(
          `Google's share_file cannot share with permission type ${String(type)}. ` +
            "Use --mode rest.",
        );
      }
      if (typeof args.email !== "string" || args.email.length === 0) {
        throw new Error(
          `email is required for permission type ${type}. Add email, or use --mode rest.`,
        );
      }
      mapped.emailAddress = args.email;
      return mapped;
    },
    mapResult: (raw, args, context) => sharedPermissionId(raw, args, context),
  },
];
