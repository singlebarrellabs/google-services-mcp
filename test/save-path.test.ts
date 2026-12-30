import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  openUploadFile,
  reserveSavePath,
  resolveSavePath,
  resolveUploadPath,
  saveRoot,
  uploadRoot,
} from "../src/util/save-path.js";

let base: string;
let root: string;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "save-root-"));
  root = join(base, "Downloads");
  mkdirSync(root, { recursive: true });
  vi.stubEnv("GOOGLE_MCP_SAVE_ROOT", root);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

describe("saveRoot", () => {
  it("uses the env override when set", () => {
    expect(saveRoot()).toBe(root);
  });

  it("defaults to Downloads under the home directory", () => {
    vi.stubEnv("GOOGLE_MCP_SAVE_ROOT", "");
    expect(saveRoot()).toBe(join(process.env.HOME ?? "", "Downloads"));
  });
});

describe("uploadRoot and resolveUploadPath", () => {
  it("defaults to the save root and honors its own override", async () => {
    vi.stubEnv("GOOGLE_MCP_UPLOAD_ROOT", "");
    expect(uploadRoot()).toBe(root);
    const uploads = join(base, "uploads");
    mkdirSync(uploads, { recursive: true });
    vi.stubEnv("GOOGLE_MCP_UPLOAD_ROOT", uploads);
    expect(uploadRoot()).toBe(uploads);
    const file = join(uploads, "file.bin");
    writeFileSync(file, "x");
    expect(await resolveUploadPath(file)).toBe(file);
  });

  it("resolves a relative upload path against the upload root", async () => {
    const uploads = join(base, "uploads");
    mkdirSync(uploads, { recursive: true });
    vi.stubEnv("GOOGLE_MCP_UPLOAD_ROOT", uploads);
    const file = join(uploads, "relative.bin");
    writeFileSync(file, "relative");
    expect(await resolveUploadPath("relative.bin")).toBe(file);
    const handle = await openUploadFile("relative.bin");
    expect((await handle.stat()).size).toBe(8);
    await handle.close();
    await expect(resolveUploadPath("../outside.txt")).rejects.toThrow(
      /upload\.path must stay inside/,
    );
  });

  it("refuses upload paths outside the upload root and symlink escapes", async () => {
    const uploads = join(base, "uploads");
    mkdirSync(uploads, { recursive: true });
    vi.stubEnv("GOOGLE_MCP_UPLOAD_ROOT", uploads);
    const outside = join(base, "outside.txt");
    writeFileSync(outside, "x");
    await expect(resolveUploadPath(outside)).rejects.toThrow(/upload\.path must stay inside/);
    const link = join(uploads, "escape");
    symlinkSync(outside, link);
    await expect(resolveUploadPath(link)).rejects.toThrow(/upload\.path must stay inside/);
  });

  it("rejects FIFOs without blocking in upload and save open helpers", async () => {
    const uploads = join(base, "uploads");
    mkdirSync(uploads, { recursive: true });
    vi.stubEnv("GOOGLE_MCP_UPLOAD_ROOT", uploads);
    const uploadPipe = join(uploads, "upload.fifo");
    execFileSync("mkfifo", [uploadPipe]);
    await expect(openUploadFile(uploadPipe)).rejects.toThrow(/regular file/);

    const savePipe = join(root, "save.fifo");
    execFileSync("mkfifo", [savePipe]);
    await expect(reserveSavePath(savePipe)).rejects.toThrow(/regular file/);
  });

  it("refuses commit when the parent directory is swapped for an outside symlink", async () => {
    const reservation = await reserveSavePath(join(root, "dir", "file.txt"));
    const outside = join(base, "outside");
    mkdirSync(outside);
    // A file at the reserved temp name and an existing target in the outside
    // directory would both be visible if the rename ran through the swap.
    writeFileSync(join(outside, basename(reservation.tempPath)), "sentinel");
    writeFileSync(join(outside, "file.txt"), "victim");
    rmSync(join(root, "dir"), { recursive: true, force: true });
    symlinkSync(outside, join(root, "dir"));
    await expect(reservation.commit()).rejects.toThrow(/must stay inside/);
    expect(readFileSync(join(outside, "file.txt"), "utf8")).toBe("victim");
    expect(readFileSync(join(outside, basename(reservation.tempPath)), "utf8")).toBe("sentinel");
  });

  it("does not publish when closing the temp file fails", async () => {
    const target = join(root, "closed.txt");
    const reservation = await reserveSavePath(target);
    const realClose = reservation.handle.close.bind(reservation.handle);
    reservation.handle.close = async () => {
      await realClose();
      throw new Error("close failed");
    };
    await expect(reservation.commit()).rejects.toThrow(/close failed/);
    expect(existsSync(target)).toBe(false);
    expect(readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("removes the temp file when a contained commit fails on the leaf target", async () => {
    const target = join(root, "leaf.txt");
    const reservation = await reserveSavePath(target);
    mkdirSync(target);
    await expect(reservation.commit()).rejects.toThrow(/regular file/);
    expect(readdirSync(root).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("reserves a temp save file and leaves an existing target intact on abort", async () => {
    const target = join(root, "keep.bin");
    writeFileSync(target, "old");
    const reservation = await reserveSavePath(target);
    expect(reservation.absPath).toBe(target);
    await reservation.handle.writeFile("new");
    await reservation.abort();
    expect(readFileSync(target, "utf8")).toBe("old");
  });

  it("creates a missing save root before validating containment", async () => {
    const missingRoot = join(base, "new-save-root");
    vi.stubEnv("GOOGLE_MCP_SAVE_ROOT", missingRoot);
    const target = join(missingRoot, "nested", "out.txt");
    const reservation = await reserveSavePath(target);
    await reservation.handle.writeFile("saved");
    await reservation.commit();
    expect(readFileSync(target, "utf8")).toBe("saved");
  });

  it("opens regular upload files and refuses swaps to another inode", async () => {
    const uploads = join(base, "uploads");
    mkdirSync(uploads, { recursive: true });
    vi.stubEnv("GOOGLE_MCP_UPLOAD_ROOT", uploads);
    const file = join(uploads, "upload.bin");
    writeFileSync(file, "content");
    const handle = await openUploadFile(file);
    expect((await handle.stat()).isFile()).toBe(true);
    await handle.close();

    const dir = join(uploads, "folder");
    mkdirSync(dir);
    await expect(openUploadFile(dir)).rejects.toThrow(/regular file/);
  });
});

describe("resolveSavePath", () => {
  it("accepts a path inside the root and returns it absolute", async () => {
    expect(await resolveSavePath(join(root, "nested", "file.bin"))).toBe(
      join(root, "nested", "file.bin"),
    );
  });

  it("accepts a path expressed with ~ when the root is the home directory", async () => {
    vi.stubEnv("GOOGLE_MCP_SAVE_ROOT", process.env.HOME ?? "");
    expect(await resolveSavePath("~/Downloads/file.bin")).toBe(
      join(process.env.HOME ?? "", "Downloads", "file.bin"),
    );
  });

  it("resolves a relative save path against the save root", async () => {
    expect(await resolveSavePath("nested/file.bin")).toBe(join(root, "nested", "file.bin"));
    await expect(resolveSavePath("../outside.bin")).rejects.toThrow(/saveToPath must stay inside/);
  });

  it("refuses a path outside the root", async () => {
    await expect(resolveSavePath(join(base, "elsewhere", "file.bin"))).rejects.toThrow(
      /inside .*Downloads/,
    );
  });

  it("refuses a traversal that climbs out of the root", async () => {
    await expect(resolveSavePath(join(root, "..", "..", "tmp", "x"))).rejects.toThrow(
      /inside .*Downloads/,
    );
  });

  it("refuses an existing symlink that points outside the root", async () => {
    const outside = join(base, "outside");
    mkdirSync(outside);
    const link = join(root, "link");
    symlinkSync(outside, link);
    await expect(resolveSavePath(join(link, "file.bin"))).rejects.toThrow(/inside .*Downloads/);
  });

  it("refuses a symlinked parent directory that points outside the root", async () => {
    const outside = join(base, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(root, "dirlink"));
    await expect(resolveSavePath(join(root, "dirlink", "file.bin"))).rejects.toThrow(
      /inside .*Downloads/,
    );
  });

  it("accepts a symlink that stays inside the root", async () => {
    const inside = join(root, "real");
    mkdirSync(inside);
    symlinkSync(inside, join(root, "alias"));
    expect(await resolveSavePath(join(root, "alias", "file.bin"))).toBe(
      join(root, "alias", "file.bin"),
    );
  });

  it("accepts an existing regular file inside the root", async () => {
    const file = join(root, "existing.txt");
    writeFileSync(file, "x");
    expect(await resolveSavePath(file)).toBe(file);
  });
});
