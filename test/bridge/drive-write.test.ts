import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { BridgedToolAdapter } from "../../src/bridge/adapter.js";
import { DriveWriteAdapters } from "../../src/bridge/adapters/drive-write.js";

function byLocalName(localName: string): BridgedToolAdapter {
  const found = DriveWriteAdapters.find((candidate) => candidate.localName === localName);
  if (found === undefined) throw new Error(`Adapter ${localName} is not exported`);
  return found;
}

const upload = byLocalName("google_drive_upload");
const update = byLocalName("google_drive_update");
const trash = byLocalName("google_drive_trash");
const copy = byLocalName("google_drive_copy");
const createFolder = byLocalName("google_drive_create_folder");
const share = byLocalName("google_drive_share");

function toolName(adapter: BridgedToolAdapter, args: Record<string, unknown>): string {
  return typeof adapter.googleTool === "function" ? adapter.googleTool(args) : adapter.googleTool;
}

describe("Drive write adapters", () => {
  it("exports the mapped writes", () => {
    expect(DriveWriteAdapters.map((entry) => [entry.localName, toolName(entry, {})])).toEqual([
      ["google_drive_upload", "create_file"],
      ["google_drive_update", "update_file"],
      ["google_drive_trash", "trash_file"],
      ["google_drive_copy", "copy_file"],
      ["google_drive_create_folder", "create_file"],
      ["google_drive_share", "share_file"],
    ]);
    expect(DriveWriteAdapters.every((entry) => !entry.readOnly)).toBe(true);
    expect(
      DriveWriteAdapters.filter((entry) => entry.parity === "partial").map((e) => e.localName),
    ).toEqual([
      "google_drive_upload",
      "google_drive_update",
      "google_drive_trash",
      "google_drive_copy",
      "google_drive_share",
    ]);
    expect(createFolder.parity).toBe("exact");
    expect(share.v1Only).toBe(true);
    expect(
      DriveWriteAdapters.filter((entry) => entry.v1Only === true).map((e) => e.localName),
    ).toEqual(["google_drive_share"]);
  });

  it("uploads text content as a blob without conversion", () => {
    expect(
      upload.mapArgs({
        name: "notes.txt",
        mimeType: "text/plain",
        content: "hello",
        parentFolderId: "folder-1",
      }),
    ).toEqual({
      title: "notes.txt",
      mimeType: "text/plain",
      textContent: "hello",
      contentMimeType: "text/plain",
      disableConversionToGoogleType: true,
      parentId: "folder-1",
    });
  });

  it("creates a blank Google-native file without the conversion flag", () => {
    expect(
      upload.mapArgs({ name: "Doc", mimeType: "application/vnd.google-apps.document" }),
    ).toEqual({
      title: "Doc",
      mimeType: "application/vnd.google-apps.document",
    });
  });

  it("refuses an empty non-Google-native upload, naming the REST fallback", () => {
    expect(() => upload.mapArgs({ name: "empty.txt", mimeType: "text/plain" })).toThrow(
      /--mode rest/,
    );
    expect(() =>
      upload.mapArgs({ name: "empty.txt", mimeType: "text/plain", content: "" }),
    ).toThrow(/--mode rest/);
    expect(() =>
      upload.mapArgs({ name: "empty.bin", mimeType: "application/octet-stream" }),
    ).toThrow(/--mode rest/);
  });

  it("creates a blank Google-native file when content is an empty string", () => {
    expect(
      upload.mapArgs({
        name: "Doc",
        mimeType: "application/vnd.google-apps.document",
        content: "",
      }),
    ).toEqual({
      title: "Doc",
      mimeType: "application/vnd.google-apps.document",
    });
  });

  it("refuses non-string content on a Google-native type instead of dropping it", () => {
    expect(() =>
      upload.mapArgs({
        name: "Doc",
        mimeType: "application/vnd.google-apps.document",
        content: 5,
      }),
    ).toThrow(/--mode rest/);
    expect(() =>
      upload.mapArgs({
        name: "Doc",
        mimeType: "application/vnd.google-apps.document",
        content: null,
      }),
    ).toThrow(/--mode rest/);
  });

  it("refuses non-string content on a non-native type with a content message", () => {
    expect(() => upload.mapArgs({ name: "notes.txt", mimeType: "text/plain", content: 5 })).toThrow(
      /inline content as a string/,
    );
  });

  it("omits an empty parentFolderId, matching REST root placement", () => {
    expect(
      upload.mapArgs({
        name: "notes.txt",
        mimeType: "text/plain",
        content: "hello",
        parentFolderId: "",
      }),
    ).toEqual({
      title: "notes.txt",
      mimeType: "text/plain",
      textContent: "hello",
      contentMimeType: "text/plain",
      disableConversionToGoogleType: true,
    });
  });

  it("refuses a non-string parentFolderId instead of dropping it", () => {
    expect(() =>
      upload.mapArgs({
        name: "notes.txt",
        mimeType: "text/plain",
        content: "hello",
        parentFolderId: 5,
      }),
    ).toThrow(/parentFolderId as a string/);
    expect(() => createFolder.mapArgs({ name: "Folder", parentFolderId: 5 })).toThrow(
      /parentFolderId as a string/,
    );
  });

  it("creates a blank Google-native file when content is omitted", () => {
    expect(
      upload.mapArgs({
        name: "Doc",
        mimeType: "application/vnd.google-apps.document",
      }),
    ).toEqual({
      title: "Doc",
      mimeType: "application/vnd.google-apps.document",
    });
  });

  it("refuses content on a Google-native type", () => {
    expect(() =>
      upload.mapArgs({
        name: "Doc",
        mimeType: " Application/VND.google-apps.document ",
        content: "text",
      }),
    ).toThrow(/no uploaded content/);
  });

  it("reads a local file path for upload and update as base64 content", async () => {
    const dir = await mkdtemp(join(tmpdir(), "drive-bridge-upload-"));
    try {
      const file = join(dir, "sheet.bin");
      const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]);
      await writeFile(file, bytes);
      await expect(
        upload.mapArgs({
          name: "sheet.bin",
          mimeType: "application/octet-stream",
          path: file,
          parentFolderId: "folder-1",
        }),
      ).resolves.toEqual({
        title: "sheet.bin",
        mimeType: "application/octet-stream",
        base64Content: bytes.toString("base64"),
        contentMimeType: "application/octet-stream",
        disableConversionToGoogleType: true,
        parentId: "folder-1",
      });
      await expect(
        update.mapArgs({
          fileId: "f1",
          mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          path: file,
        }),
      ).resolves.toEqual({
        fileId: "f1",
        base64Content: bytes.toString("base64"),
        contentMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      expect(toolName(update, { fileId: "f1", path: file })).toBe("upload_file_revision");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses a local path on a Google-native type and in v1self replacements", async () => {
    const dir = await mkdtemp(join(tmpdir(), "drive-bridge-upload-"));
    try {
      const file = join(dir, "sheet.bin");
      await writeFile(file, "x");
      await expect(
        upload.mapArgs({
          name: "Doc",
          mimeType: "application/vnd.google-apps.document",
          path: file,
        }),
      ).rejects.toThrow(/no uploaded content/);
      await expect(
        update.mapArgs({ fileId: "f1", path: file }, { variant: "v1self" }),
      ).rejects.toThrow(/only on v1/);
      await expect(upload.mapArgs({ name: "x", mimeType: "text/plain", path: 5 })).rejects.toThrow(
        /local file path/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("routes a content replacement to the revision tool", () => {
    expect(toolName(update, { fileId: "f1", content: "new" })).toBe("upload_file_revision");
    expect(() => update.mapArgs({ fileId: "f1", content: "new" }, { variant: "v1self" })).toThrow(
      /only on v1/,
    );
    expect(update.mapArgs({ fileId: "f1", content: "new" })).toEqual({
      fileId: "f1",
      textContent: "new",
      contentMimeType: "text/plain",
    });
    expect(toolName(update, { fileId: "f1", name: "Renamed" })).toBe("update_file");
    expect(update.mapArgs({ fileId: "f1", name: "Renamed" })).toEqual({
      fileId: "f1",
      title: "Renamed",
    });
  });

  it("refuses a combined rename and content replacement, and a type-only change", () => {
    expect(() => update.mapArgs({ fileId: "f1", name: "n", content: "c" })).toThrow(/two calls/);
    expect(() => update.mapArgs({ fileId: "f1", mimeType: "text/html" })).toThrow(/no mimeType/);
  });

  it("refuses an empty content replacement, naming the REST fallback", () => {
    expect(() => update.mapArgs({ fileId: "f1", content: "" })).toThrow(/--mode rest/);
    expect(() => update.mapArgs({ fileId: "f1", name: "n", content: "" })).toThrow(/--mode rest/);
  });

  it("refuses non-string content on update instead of forwarding it", () => {
    expect(() => update.mapArgs({ fileId: "f1", content: 5 })).toThrow(
      /inline content as a string/,
    );
  });

  it("reports a trashed file even though upstream returns nothing", () => {
    expect(trash.mapArgs({ fileId: "f1" })).toEqual({ fileId: "f1" });
    expect(trash.mapResult?.("", { fileId: "f1" })).toEqual({
      status: "trashed",
      fileId: "f1",
      trashed: true,
    });
  });

  it("maps copy titles and folder creation", () => {
    expect(copy.mapArgs({ fileId: "f1", name: "Copy" })).toEqual({ fileId: "f1", title: "Copy" });
    expect(copy.mapArgs({ fileId: "f1" })).toEqual({ fileId: "f1" });
    expect(copy.mapArgs({ fileId: "f1", name: "" })).toEqual({ fileId: "f1" });
    expect(createFolder.mapArgs({ name: "Folder", parentFolderId: "p1" })).toEqual({
      title: "Folder",
      mimeType: "application/vnd.google-apps.folder",
      parentId: "p1",
    });
    expect(createFolder.mapArgs({ name: "Folder", parentFolderId: "" })).toEqual({
      title: "Folder",
      mimeType: "application/vnd.google-apps.folder",
    });
  });

  it("normalizes the upstream File keys to the local record", () => {
    expect(
      upload.mapResult?.({
        id: "f1",
        title: "notes.txt",
        mimeType: "text/plain",
        fileSize: "12",
        createdTime: "2026-12-13T00:00:00Z",
        modifiedTime: "2026-12-13T00:00:00Z",
        viewUrl: "https://drive.google.com/file/d/f1",
        parentId: "folder-1",
        trashed: false,
      }),
    ).toEqual({
      id: "f1",
      name: "notes.txt",
      mimeType: "text/plain",
      size: "12",
      createdTime: "2026-12-13T00:00:00Z",
      modifiedTime: "2026-12-13T00:00:00Z",
      webViewLink: "https://drive.google.com/file/d/f1",
      parents: ["folder-1"],
      trashed: false,
    });
  });

  it("maps sharing to share_file and refuses arguments it cannot honor", () => {
    expect(share.mapArgs({ fileId: "f1", role: "reader", email: "recipient" })).toEqual({
      fileId: "f1",
      role: "reader",
      emailAddress: "recipient",
    });
    expect(
      share.mapArgs({
        fileId: "f1",
        role: "writer",
        type: "group",
        email: "team",
      }),
    ).toEqual({ fileId: "f1", role: "writer", emailAddress: "team" });
    expect(share.mapArgs({ fileId: "f1", role: "reader", type: "anyone" })).toEqual({
      fileId: "f1",
      role: "reader",
      permissionId: "anyoneWithLink",
    });
    expect(() => share.mapArgs({ fileId: "f1", role: "reader", type: "user" })).toThrow(
      /email is required/,
    );
    expect(() =>
      share.mapArgs({ fileId: "f1", role: "reader", type: "domain", domain: "x.com" }),
    ).toThrow(/domain sharing/);
    expect(() => share.mapArgs({ fileId: "f1", role: "reader", domain: "x.com" })).toThrow(
      /domain sharing/,
    );
    expect(() => share.mapArgs({ fileId: "f1", role: "owner", email: "recipient" })).toThrow(
      /ownership/,
    );
    expect(() =>
      share.mapArgs({
        fileId: "f1",
        role: "writer",
        email: "recipient",
        transferOwnership: true,
      }),
    ).toThrow(/ownership/);
    expect(() =>
      share.mapArgs({
        fileId: "f1",
        role: "reader",
        email: "recipient",
        sendNotificationEmail: false,
      }),
    ).toThrow(/notification/);
    expect(() =>
      share.mapArgs({
        fileId: "f1",
        role: "reader",
        type: "anyone",
        email: "recipient",
      }),
    ).toThrow(/email/);
  });

  it("returns only the permission id from the share result", async () => {
    expect(await share.mapResult?.({ id: "perm1" }, {})).toEqual({ id: "perm1" });
    expect(await share.mapResult?.({ permission: { permissionId: "perm2" } }, {})).toEqual({
      id: "perm2",
    });
    expect(
      await share.mapResult?.(
        { shareableLink: "https://drive.google.com/drive/folders/f1" },
        { type: "anyone" },
      ),
    ).toEqual({ id: "anyoneWithLink" });
  });

  it("reads a user or group share's permission id back from the file", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const result = await share.mapResult?.(
      {},
      { fileId: "f1", email: "recipient" },
      {
        callTool: async (tool, args) => {
          calls.push([tool, args]);
          return {
            permissions: [
              { id: "owner1", role: "owner", emailAddress: "owner" },
              { id: "perm3", role: "reader", emailAddress: "Recipient" },
            ],
          };
        },
      },
    );
    expect(result).toEqual({ id: "perm3" });
    expect(calls).toEqual([["get_file_permissions", { fileId: "f1" }]]);
    expect(await share.mapResult?.({}, { fileId: "f1", email: "recipient" })).toEqual({
      id: null,
      warning: expect.stringMatching(/may be in effect/),
    });
    expect(
      await share.mapResult?.(
        {},
        { fileId: "f1", email: "recipient" },
        { callTool: async () => ({ permissions: [] }) },
      ),
    ).toEqual({ id: null, warning: expect.stringMatching(/no matching permission/) });
    expect(
      await share.mapResult?.(
        {},
        { fileId: "f1", email: "recipient" },
        {
          callTool: async () => {
            throw new Error("readback failed");
          },
        },
      ),
    ).toEqual({ id: null, warning: expect.stringMatching(/readback failed/) });
    const missed = (await share.mapResult?.(
      {},
      { fileId: "f1", email: "recipient" },
      { callTool: async () => ({ permissions: [] }) },
    )) as { warning?: string };
    expect(missed.warning).toMatch(/--mode rest/);
    expect(missed.warning).toMatch(/may be in effect/);
  });

  it("drops the account id Google appends to native-file view URLs", () => {
    expect(
      upload.mapResult?.({
        id: "f1",
        title: "Doc",
        mimeType: "application/vnd.google-apps.document",
        viewUrl: "https://docs.google.com/document/d/f1/edit?usp=drivesdk&ouid=1234567890",
      }),
    ).toMatchObject({
      webViewLink: "https://docs.google.com/document/d/f1/edit?usp=drivesdk",
    });
  });
});
