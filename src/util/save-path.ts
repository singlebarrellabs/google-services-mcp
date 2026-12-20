import { constants } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { lstat, mkdir, open, realpath, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/**
 * Writable root for `saveToPath`. Defaults to the user's Downloads folder so a
 * prompt-injected tool call cannot steer bytes into shell rc files or SSH keys.
 */
export function saveRoot(): string {
  const configured = process.env.GOOGLE_MCP_SAVE_ROOT?.trim();
  return resolve(expandHome(configured || join(homedir(), "Downloads")));
}

/**
 * Readable root for dynamic REST `upload.path`. Defaults to the save root;
 * set `GOOGLE_MCP_UPLOAD_ROOT` to read uploads from another directory.
 */
export function uploadRoot(): string {
  const configured = process.env.GOOGLE_MCP_UPLOAD_ROOT?.trim();
  return configured ? resolve(expandHome(configured)) : saveRoot();
}

function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return join(homedir(), p.slice(2));
  return p;
}

function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

async function realpathOrNull(p: string): Promise<string | null> {
  try {
    return await realpath(p);
  } catch {
    return null;
  }
}

/** Deepest ancestor of `p` that exists on disk (walks up, stops at the root). */
async function existingAncestor(p: string): Promise<string> {
  let cur = p;
  for (;;) {
    if ((await realpathOrNull(cur)) !== null) return cur;
    const parent = dirname(cur);
    if (parent === cur) return cur;
    cur = parent;
  }
}

function outsideError(root: string, label: string, envName: string, verb: string): Error {
  return new Error(`${label} must stay inside ${root}. Set ${envName} to ${verb} somewhere else.`);
}

async function resolveContained(
  target: string,
  root: string,
  label: string,
  envName: string,
  verb: string,
): Promise<string> {
  const abs = resolve(expandHome(target));
  if (!within(root, abs)) throw outsideError(root, label, envName, verb);

  const realRoot = (await realpathOrNull(root)) ?? root;
  const ancestor = await existingAncestor(dirname(abs));
  const realAncestor = (await realpathOrNull(ancestor)) ?? ancestor;
  if (!within(realRoot, realAncestor)) throw outsideError(root, label, envName, verb);

  const realTarget = await realpathOrNull(abs);
  if (realTarget !== null && !within(realRoot, realTarget)) {
    throw outsideError(root, label, envName, verb);
  }

  return abs;
}

/**
 * Resolve a caller-supplied save path and reject it unless it lands inside the
 * save root. Symlinks are followed: a link inside the root that points out of
 * it is refused, both for the target itself and for an existing parent.
 */
export async function resolveSavePath(target: string): Promise<string> {
  return resolveContained(target, saveRoot(), "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
}

/**
 * Resolve a caller-supplied upload path and reject it unless it lands inside
 * the upload root, with the same symlink checks as `resolveSavePath`.
 */
export async function resolveUploadPath(target: string): Promise<string> {
  return resolveContained(target, uploadRoot(), "upload.path", "GOOGLE_MCP_UPLOAD_ROOT", "read");
}

function translateNoFollow(
  error: unknown,
  root: string,
  label: string,
  envName: string,
  verb: string,
): unknown {
  return (error as NodeJS.ErrnoException).code === "ELOOP"
    ? outsideError(root, label, envName, verb)
    : error;
}

/**
 * Open an upload file for reading. The resolved file identity is recorded
 * before opening and checked on the opened descriptor, so a file or parent
 * swapped between validation and open is refused; the caller reads only this
 * descriptor.
 */
export async function openUploadFile(target: string): Promise<FileHandle> {
  const root = uploadRoot();
  const abs = await resolveContained(target, root, "upload.path", "GOOGLE_MCP_UPLOAD_ROOT", "read");
  const realRoot = (await realpathOrNull(root)) ?? resolve(root);
  const real = await realpathOrNull(abs);
  if (real === null) {
    await stat(abs);
    throw outsideError(root, "upload.path", "GOOGLE_MCP_UPLOAD_ROOT", "read");
  }
  if (!within(realRoot, real)) {
    throw outsideError(root, "upload.path", "GOOGLE_MCP_UPLOAD_ROOT", "read");
  }
  const expected = await stat(real);
  if (!expected.isFile()) {
    throw new Error("upload.path must be a regular file.");
  }
  let handle: FileHandle;
  try {
    handle = await open(
      real,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
  } catch (error) {
    throw translateNoFollow(error, root, "upload.path", "GOOGLE_MCP_UPLOAD_ROOT", "read");
  }
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) {
      throw new Error("upload.path must be a regular file.");
    }
    if (opened.dev !== expected.dev || opened.ino !== expected.ino) {
      throw outsideError(root, "upload.path", "GOOGLE_MCP_UPLOAD_ROOT", "read");
    }
    return handle;
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Open a save destination inside the save root without following a final
 * symlink. Existing files are opened without truncation, checked against the
 * inode seen during validation, and only then truncated; new files are created
 * exclusively and checked against the root after opening.
 */
export async function openSaveFile(target: string): Promise<FileHandle> {
  const root = saveRoot();
  let abs = await resolveContained(target, root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  await mkdir(root, { recursive: true, mode: 0o700 }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  await mkdir(dirname(abs), { recursive: true, mode: 0o700 });
  abs = await resolveContained(target, root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  const realRoot = (await realpathOrNull(root)) ?? resolve(root);
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const existing = await lstat(abs).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });

  if (existing !== undefined) {
    if (existing.isSymbolicLink()) {
      throw outsideError(root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
    }
    if (!existing.isFile()) {
      throw new Error("saveToPath destination must be a regular file.");
    }
    let handle: FileHandle;
    try {
      handle = await open(abs, constants.O_WRONLY | noFollow | (constants.O_NONBLOCK ?? 0));
    } catch (error) {
      throw translateNoFollow(error, root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
    }
    try {
      const opened = await handle.stat();
      const real = await realpathOrNull(abs);
      if (!opened.isFile()) {
        throw new Error("saveToPath destination must be a regular file.");
      }
      if (
        opened.dev !== existing.dev ||
        opened.ino !== existing.ino ||
        real === null ||
        !within(realRoot, real)
      ) {
        throw outsideError(root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
      }
      await handle.truncate(0);
      return handle;
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  let handle: FileHandle;
  try {
    handle = await open(
      abs,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        noFollow |
        (constants.O_NONBLOCK ?? 0),
      0o600,
    );
  } catch (error) {
    throw translateNoFollow(error, root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  }
  try {
    const real = await realpathOrNull(abs);
    if (real === null || !within(realRoot, real)) {
      await handle.close().catch(() => undefined);
      await unlink(abs).catch(() => undefined);
      throw outsideError(root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
    }
    return handle;
  } catch (error) {
    await handle.close().catch(() => undefined);
    throw error;
  }
}
