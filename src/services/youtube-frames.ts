/**
 * Frames for public YouTube videos over plain HTTPS: thumbnails from
 * i.ytimg.com and storyboard tile sheets from the player response. No video
 * download, no decoder, no Google account. Storyboard sheets are returned
 * whole; cropping a tile to exact timestamps is not supported.
 */

import { reserveSavePath, type SaveReservation } from "../util/save-path.js";
import {
  fetchPlayerResponse,
  fetchWithRetry,
  parseVideoId,
  ResponseCapError,
  type RetryOptions,
  readResponseBytes,
} from "./youtube-public.js";

export type FrameMode = "thumbnail" | "storyboard";

/** Most storyboard timestamps accepted in one call. */
export const MAX_FRAME_TIMES = 8;
/** Raw byte cap for frames returned inline; larger sets need `saveToPath`. */
export const MAX_INLINE_FRAME_BYTES = 2 * 1024 * 1024;

const IMAGE_HOST = "i.ytimg.com";
const THUMBNAIL_VARIANTS = ["maxresdefault", "sddefault", "hqdefault"] as const;

export interface StoryboardLevel {
  index: number;
  width: number;
  height: number;
  count: number;
  cols: number;
  rows: number;
  intervalMs: number;
  name: string;
  sigh: string;
}

export interface StoryboardSpec {
  template: string;
  levels: StoryboardLevel[];
}

export interface Frame {
  kind: FrameMode;
  url: string;
  mimeType: "image/jpeg";
  data: Buffer;
  timeSec?: number;
  level?: number;
  sheet?: number;
}

export type FramesOutput =
  | { videoId: string; mode: FrameMode; frames: Frame[] }
  | { videoId: string; mode: FrameMode; savedTo: string | string[] };

export interface FramesArgs {
  videoId: string;
  mode: FrameMode;
  /** Storyboard timestamps in seconds; defaults to `[0]`. */
  timesSec?: number[];
  /** Write the JPEG file(s) inside the save root instead of returning them inline. */
  saveToPath?: string;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  retryDelayMs?: number;
  maxResponseBytes?: number;
}

function assertAllowedImageUrl(raw: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("YouTube image URL is not a valid URL.");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== IMAGE_HOST ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error(
      `Refusing to fetch image from ${url.host}: only https ${IMAGE_HOST} is allowed.`,
    );
  }
}

/**
 * Parse `storyboards.playerStoryboardSpecRenderer.spec`: a URL template with
 * `$L` (level) and `$N` (sheet name) placeholders, then one `#`-separated
 * level record per `|` segment: width, height, count, cols, rows, interval in
 * milliseconds, name, sigh.
 */
export function parseStoryboardSpec(spec: string): StoryboardSpec {
  const [template, ...rawLevels] = spec.split("|");
  if (template === undefined || template.trim() === "") {
    throw new Error("Video storyboard spec is empty.");
  }
  assertAllowedImageUrl(template.replace(/\$[A-Z]/g, "0"));
  const levels: StoryboardLevel[] = [];
  for (const [index, raw] of rawLevels.entries()) {
    const parts = raw.split("#");
    if (parts.length < 8) continue;
    const [width, height, count, cols, rows, interval, name, sigh] = parts as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const numbers = [width, height, count, cols, rows, interval].map(Number);
    if (!numbers.every((value) => Number.isFinite(value))) continue;
    levels.push({
      index,
      width: numbers[0] as number,
      height: numbers[1] as number,
      count: numbers[2] as number,
      cols: numbers[3] as number,
      rows: numbers[4] as number,
      intervalMs: numbers[5] as number,
      name,
      sigh,
    });
  }
  if (levels.length === 0) {
    throw new Error("Video storyboard spec has no usable levels.");
  }
  return { template, levels };
}

/**
 * URL of one storyboard sheet. Level 0 names its single sheet `default`; every
 * other level numbers its sheets from `M0`. Checked against i.ytimg.com on
 * 2026-12-30 with video 9bZkp7q19f0: level 1 serves `M0` (800x450) and `M1`
 * (800x135); level 2 serves `M0` through `M5`, with `M5` a 480x90 partial
 * sheet (128 tiles at 25 per sheet).
 */
export function storyboardSheetUrl(
  spec: StoryboardSpec,
  level: StoryboardLevel,
  sheet: number,
): string {
  const name = level.index === 0 ? "default" : `M${sheet}`;
  const url = spec.template
    .replace(/\$L/g, String(level.index))
    .replace(/\$N/g, name)
    .replace(/\$M/g, String(sheet));
  return `${url}${url.includes("?") ? "&" : "?"}sigh=${level.sigh}`;
}

export function thumbnailUrl(videoId: string, variant: string): string {
  return `https://${IMAGE_HOST}/vi/${videoId}/${variant}.jpg`;
}

function failoverDelays(args: FramesArgs): RetryOptions {
  return {
    ...(args.fetchImpl !== undefined ? { fetchImpl: args.fetchImpl } : {}),
    ...(args.maxAttempts !== undefined ? { maxAttempts: args.maxAttempts } : {}),
    ...(args.retryDelayMs !== undefined ? { retryDelayMs: args.retryDelayMs } : {}),
    ...(args.maxResponseBytes !== undefined ? { maxResponseBytes: args.maxResponseBytes } : {}),
  };
}

function lastTileMs(level: StoryboardLevel): number {
  return Math.max(level.count - 1, 0) * level.intervalMs;
}

function locateSheet(
  spec: StoryboardSpec,
  timeSec: number,
): { level: StoryboardLevel; sheet: number } {
  const timed = spec.levels.filter((level) => level.intervalMs > 0);
  if (timed.length === 0) throw new Error("Video storyboard has no timed levels.");
  const timeMs = Math.round(timeSec * 1000);
  const covering = timed.filter((level) => timeMs <= lastTileMs(level));
  if (covering.length === 0) {
    const maxSec = Math.max(...timed.map((level) => lastTileMs(level) / 1000));
    throw new Error(`Storyboard covers up to ${maxSec}s; timeSec ${timeSec} is past its end.`);
  }
  const level = [...covering].sort(
    (a, b) => b.width - a.width || b.height - a.height || a.intervalMs - b.intervalMs,
  )[0] as StoryboardLevel;
  const tile = Math.min(Math.round(timeMs / level.intervalMs), Math.max(level.count - 1, 0));
  const tilesPerSheet = Math.max(level.cols * level.rows, 1);
  return { level, sheet: Math.floor(tile / tilesPerSheet) };
}

async function fetchThumbnail(id: string, options: RetryOptions): Promise<Frame> {
  let capFailure: Error | undefined;
  for (const variant of THUMBNAIL_VARIANTS) {
    const url = thumbnailUrl(id, variant);
    assertAllowedImageUrl(url);
    const response = await fetchWithRetry(url, {}, options);
    if (!response.ok) continue;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("image/")) continue;
    let data: Buffer;
    try {
      data = await readResponseBytes(response, options.maxResponseBytes);
    } catch (error) {
      if (!(error instanceof ResponseCapError)) throw error;
      capFailure = error;
      continue;
    }
    if (data.length === 0) continue;
    return { kind: "thumbnail", url, mimeType: "image/jpeg", data };
  }
  if (capFailure !== undefined) throw capFailure;
  throw new Error(
    `YouTube has no thumbnail for video ${id} (tried ${THUMBNAIL_VARIANTS.join(", ")}).`,
  );
}

async function fetchStoryboards(
  id: string,
  timesSec: number[] | undefined,
  options: RetryOptions,
): Promise<Frame[]> {
  const times = timesSec ?? [0];
  if (times.length === 0) {
    throw new Error("timesSec must list at least one timestamp.");
  }
  if (times.length > MAX_FRAME_TIMES) {
    throw new Error(
      `timesSec accepts at most ${MAX_FRAME_TIMES} timestamps (got ${times.length}).`,
    );
  }
  if (times.some((time) => !Number.isFinite(time) || time < 0)) {
    throw new Error("timesSec values must be non-negative numbers of seconds.");
  }
  const player = await fetchPlayerResponse(id, options);
  if (player.storyboardSpec === undefined) {
    throw new Error(`Video ${id} has no storyboard.`);
  }
  const spec = parseStoryboardSpec(player.storyboardSpec);
  const frames: Frame[] = [];
  const seen = new Set<string>();
  for (const timeSec of times) {
    const { level, sheet } = locateSheet(spec, timeSec);
    const url = storyboardSheetUrl(spec, level, sheet);
    if (seen.has(url)) continue;
    seen.add(url);
    assertAllowedImageUrl(url);
    const response = await fetchWithRetry(url, {}, options);
    if (!response.ok) {
      throw new Error(`YouTube storyboard request returned HTTP ${response.status}.`);
    }
    const data = await readResponseBytes(response, options.maxResponseBytes);
    if (data.length === 0) throw new Error("YouTube returned an empty storyboard image.");
    frames.push({
      kind: "storyboard",
      url,
      mimeType: "image/jpeg",
      data,
      timeSec,
      level: level.index,
      sheet,
    });
  }
  return frames;
}

function numberedPath(target: string, number: number): string {
  const dot = target.lastIndexOf(".");
  const slash = target.lastIndexOf("/");
  if (dot <= slash) return `${target}-${number}`;
  return `${target.slice(0, dot)}-${number}${target.slice(dot)}`;
}

/**
 * Write every frame inside the save root. All targets are reserved before any
 * byte is written, so a bad later target leaves nothing on disk. If a commit
 * fails partway, the error names the files already written.
 */
async function saveFrames(frames: Frame[], saveToPath: string): Promise<string[]> {
  const targets = frames.map((_frame, index) =>
    frames.length === 1 ? saveToPath : numberedPath(saveToPath, index + 1),
  );
  const reservations: SaveReservation[] = [];
  try {
    for (const target of targets) reservations.push(await reserveSavePath(target));
  } catch (error) {
    for (const reservation of reservations) await reservation.abort();
    throw error;
  }
  const written: string[] = [];
  try {
    for (const [index, reservation] of reservations.entries()) {
      const frame = frames[index] as Frame;
      await reservation.handle.writeFile(frame.data);
      await reservation.commit();
      written.push(reservation.absPath);
    }
  } catch (error) {
    for (const reservation of reservations.slice(written.length)) await reservation.abort();
    const message = error instanceof Error ? error.message : String(error);
    if (written.length > 0) throw new Error(`${message} (already wrote ${written.join(", ")})`);
    throw error;
  }
  return written;
}

/**
 * Fetch thumbnail or storyboard frames for a public video. With `saveToPath`,
 * writes the JPEG bytes inside the save root and returns `{ savedTo }`;
 * otherwise returns the frames inline under the size cap.
 */
export async function getFrames(args: FramesArgs): Promise<FramesOutput> {
  const id = parseVideoId(args.videoId);
  const options = failoverDelays(args);
  const frames =
    args.mode === "thumbnail"
      ? [await fetchThumbnail(id, options)]
      : await fetchStoryboards(id, args.timesSec, options);

  if (args.saveToPath !== undefined) {
    const paths = await saveFrames(frames, args.saveToPath);
    return {
      videoId: id,
      mode: args.mode,
      savedTo: paths.length === 1 ? (paths[0] as string) : paths,
    };
  }

  const total = frames.reduce((sum, frame) => sum + frame.data.length, 0);
  if (total > MAX_INLINE_FRAME_BYTES) {
    throw new Error(
      `Frames total ${total} bytes, over the ${MAX_INLINE_FRAME_BYTES}-byte inline cap. Pass saveToPath to write them to disk.`,
    );
  }
  return { videoId: id, mode: args.mode, frames };
}
