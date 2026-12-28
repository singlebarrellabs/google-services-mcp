import { constants } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { open } from "node:fs/promises";

export interface LocalFileReadErrors {
  notFound(path: string): Error;
  notRegular(path: string): Error;
  tooLarge(path: string, size: number, limit: number): Error;
}

/**
 * Open a local file once, verify the opened handle is a regular file inside the
 * size limit, and read from that same handle in bounded chunks. Binds the
 * limit check to the opened inode, so a path swap or growth cannot bypass it.
 */
export async function readLocalFileBounded(
  path: string,
  limit: number,
  errors: LocalFileReadErrors,
): Promise<Buffer> {
  let handle: FileHandle;
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch {
    throw errors.notFound(path);
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw errors.notRegular(path);
    if (info.size > limit) throw errors.tooLarge(path, info.size, limit);
    const chunks: Buffer[] = [];
    let total = 0;
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > limit) throw errors.tooLarge(path, total, limit);
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await handle.close().catch(() => undefined);
  }
}
