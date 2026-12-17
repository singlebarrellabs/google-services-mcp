// Drive write adapters. All but create_folder are partial: upstream names File
// fields `title`, `fileSize`, `parentId` and `viewUrl`, takes inline content
// instead of local paths, and moves a file by replacing its parent rather than
// adding one. create_folder matched REST result, readback and link in the
// 2026-12-17 audit and is exact.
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

import type { BridgedToolAdapter } from "../adapter.js";
import { compact, recordFrom, stripOuid } from "./wire-shape.js";

type Args = Record<string, unknown>;

function rejectLocalPath(args: Args): void {
  if (args.path !== undefined) {
    throw new Error(
      "Google's Drive MCP takes inline content, not a local file path. " +
        "Use --mode rest to upload a file from disk.",
    );
  }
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

export const DriveWriteAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_drive_upload",
    domain: "drive",
    googleTool: "create_file",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      rejectLocalPath(args);
      if (args.parentFolderId !== undefined && typeof args.parentFolderId !== "string") {
        throw new Error(
          "Google's Drive MCP takes parentFolderId as a string. Use --mode rest for other " +
            "values.",
        );
      }
      const isNativeMime =
        typeof args.mimeType === "string" &&
        args.mimeType.trim().toLowerCase().startsWith("application/vnd.google-apps.");
      const hasContent = typeof args.content === "string" && args.content.length > 0;
      const hasAnyContent = args.content !== undefined && args.content !== "";
      if (isNativeMime && hasAnyContent) {
        throw new Error(
          "A Google-native file takes no uploaded content; create it blank and write to it " +
            "with google_docs_batch_update, google_sheets_batch_update or " +
            "google_slides_batch_update, or use --mode rest.",
        );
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
    googleTool: (args) =>
      args.content !== undefined || args.path !== undefined
        ? "upload_file_revision"
        : "update_file",
    readOnly: false,
    parity: "partial",
    mapArgs: (args, context) => {
      rejectLocalPath(args);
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
];
