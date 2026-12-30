import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { lstat, mkdir, open, realpath, rename, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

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
  const expanded = expandHome(target);
  const abs = isAbsolute(expanded) ? resolve(expanded) : resolve(root, expanded);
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

export interface SaveReservation {
  /** Final destination resolved inside the save root. */
  absPath: string;
  /** Temporary file in the destination directory until commit. */
  tempPath: string;
  /** Open descriptor for writing the response bytes. */
  handle: FileHandle;
  /** Close the descriptor and publish the temp file at absPath. */
  commit(): Promise<void>;
  /** Close the descriptor and remove the temp file, leaving the target intact. */
  abort(): Promise<void>;
}

async function assertParentContained(root: string, abs: string, realRoot: string): Promise<void> {
  const realParent = await realpathOrNull(dirname(abs));
  if (realParent === null || !within(realRoot, realParent)) {
    throw outsideError(root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  }
}

async function assertSaveTarget(root: string, abs: string, realRoot: string): Promise<void> {
  const existing = await lstat(abs).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  });
  if (existing === undefined) return;
  if (existing.isSymbolicLink()) {
    throw outsideError(root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  }
  if (!existing.isFile()) {
    throw new Error("saveToPath destination must be a regular file.");
  }
  const real = await realpathOrNull(abs);
  if (real === null || !within(realRoot, real)) {
    throw outsideError(root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  }
}

/**
 * Preflight a save destination and reserve a hidden temporary file in the same
 * directory before the API request runs. The destination type, containment,
 * and writability are checked now; bytes go to the temp file and replace the
 * target only after a complete response, leaving an existing target intact on
 * any API or transfer failure.
 */
export async function reserveSavePath(target: string): Promise<SaveReservation> {
  const root = saveRoot();
  await mkdir(root, { recursive: true, mode: 0o700 }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  let abs = await resolveContained(target, root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  await mkdir(dirname(abs), { recursive: true, mode: 0o700 });
  abs = await resolveContained(target, root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  const realRoot = (await realpathOrNull(root)) ?? resolve(root);
  await assertSaveTarget(root, abs, realRoot);

  const tempPath = join(dirname(abs), `.${basename(abs)}.${randomUUID()}.tmp`);
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const handle = await open(
    tempPath,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      noFollow |
      (constants.O_NONBLOCK ?? 0),
    0o600,
  ).catch((error: unknown) => {
    throw translateNoFollow(error, root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
  });
  try {
    const real = await realpathOrNull(tempPath);
    const info = await handle.stat();
    if (real === null || !within(realRoot, real) || !info.isFile()) {
      throw outsideError(root, "saveToPath", "GOOGLE_MCP_SAVE_ROOT", "write");
    }
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }

  let settled = false;
  return {
    absPath: abs,
    tempPath,
    handle,
    async commit(): Promise<void> {
      if (settled) return;
      settled = true;
      // Only remove the temp file while the parent is still inside the root;
      // after a swap, tempPath resolves outside and could name an unrelated
      // file.
      const parentContained = (): Promise<boolean> =>
        assertParentContained(root, abs, realRoot).then(
          () => true,
          () => false,
        );
      try {
        await handle.close();
      } catch (error) {
        await handle.close().catch(() => undefined);
        if (await parentContained()) await unlink(tempPath).catch(() => undefined);
        throw error;
      }
      // Node's fs API has no dirfd-relative rename, so the parent check and
      // rename cannot be one atomic step; a swap in between is a known
      // residual for a local writer inside the save root. When the parent
      // check fails, leave the temp path alone: it now resolves outside.
      await assertParentContained(root, abs, realRoot);
      try {
        await assertSaveTarget(root, abs, realRoot);
        await rename(tempPath, abs);
      } catch (error) {
        if (await parentContained()) await unlink(tempPath).catch(() => undefined);
        throw error;
      }
    },
    async abort(): Promise<void> {
      if (settled) return;
      settled = true;
      await handle.close().catch(() => undefined);
      await unlink(tempPath).catch(() => undefined);
    },
  };
}
