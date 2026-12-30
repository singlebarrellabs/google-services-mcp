/**
 * Transcripts for public YouTube videos: pick a caption track from the player
 * response, fetch its timedtext URL, and parse json3, srv3/XML or WebVTT.
 * Public data only: no account, no OAuth, no external binary.
 */

import { reserveSavePath } from "../util/save-path.js";
import {
  type CaptionTrack,
  fetchPlayerResponse,
  fetchWithRetry,
  parseVideoId,
  type RetryOptions,
  readResponseText,
} from "./youtube-public.js";

export interface TranscriptSegment {
  startMs: number;
  text: string;
}

export interface TranscriptResult {
  videoId: string;
  title?: string;
  language: string;
  kind: "manual" | "auto";
  segments: TranscriptSegment[];
  text: string;
}

export interface TranscriptArgs {
  videoId: string;
  /** Caption language code (default `en`). */
  lang?: string;
  /** Fall back to auto-generated captions when no manual track exists (default true). */
  includeAuto?: boolean;
  /** Prefix each line of `text` with a `[m:ss]` timestamp (default false). */
  timestamps?: boolean;
  /** Write the transcript to this path inside the save root instead of returning it. */
  saveToPath?: string;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  retryDelayMs?: number;
  maxResponseBytes?: number;
}

export type TranscriptOutput = TranscriptResult | { savedTo: string };

/**
 * Hosts a caption URL may use. Player-response data is scraped from YouTube
 * and untrusted, so the caption fetch stays on youtube.com; redirects are
 * refused in `fetchWithRetry`, so a 3xx cannot bounce it elsewhere either.
 */
function isAllowedCaptionHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "youtube.com" || host === "www.youtube.com";
}

/** Validate a track `baseUrl` and force `fmt=json3` on it. */
export function captionUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("Caption track URL is not a valid URL.");
  }
  if (
    url.protocol !== "https:" ||
    !isAllowedCaptionHost(url.hostname) ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error(
      `Refusing to fetch caption track from ${url.host}: only https youtube.com hosts are allowed.`,
    );
  }
  const withoutFragment = baseUrl.split("#")[0] as string;
  if (/([?&])fmt=[^&]*/.test(withoutFragment)) {
    return withoutFragment.replace(/([?&])fmt=[^&]*/, "$1fmt=json3");
  }
  return `${withoutFragment}${withoutFragment.includes("?") ? "&" : "?"}fmt=json3`;
}

/**
 * Pick a caption track for `lang`: a manual track first, then an
 * auto-generated one when allowed.
 */
export function selectCaptionTrack(
  tracks: CaptionTrack[],
  lang: string,
  includeAuto: boolean,
): { track: CaptionTrack; kind: "manual" | "auto" } {
  if (tracks.length === 0) throw new Error("This video has no caption tracks.");
  const want = lang.trim().toLowerCase();
  const matches = tracks.filter((track) => {
    const code = track.languageCode.toLowerCase();
    return code === want || code.startsWith(`${want}-`) || code.startsWith(`${want}_`);
  });
  const manual = matches.find((track) => track.kind !== "asr");
  if (manual !== undefined) return { track: manual, kind: "manual" };
  const auto = matches.find((track) => track.kind === "asr");
  if (auto !== undefined) {
    if (!includeAuto) {
      throw new Error(
        `Video has only auto-generated captions for "${lang}". Set includeAuto true to use them.`,
      );
    }
    return { track: auto, kind: "auto" };
  }
  const available = tracks
    .map((track) => `${track.languageCode}${track.kind === "asr" ? " (auto)" : ""}`)
    .join(", ");
  throw new Error(`No caption track for language "${lang}". Available: ${available}.`);
}

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g,
    (whole, code: string) => {
      switch (code) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        case "nbsp":
          return " ";
        default:
          break;
      }
      const value = code.startsWith("#x")
        ? Number.parseInt(code.slice(2), 16)
        : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value >= 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : whole;
    },
  );
}

interface Json3Event {
  tStartMs?: number;
  segs?: Array<{ utf8?: string }>;
}

function parseJson3(body: string): TranscriptSegment[] {
  let parsed: { events?: Json3Event[] };
  try {
    parsed = JSON.parse(body) as { events?: Json3Event[] };
  } catch {
    throw new Error("Unrecognized caption format in YouTube's response.");
  }
  const events = Array.isArray(parsed.events) ? parsed.events : [];
  const segments = events
    .map((event) => ({
      startMs: typeof event.tStartMs === "number" ? event.tStartMs : 0,
      text: (event.segs ?? [])
        .map((seg) => seg.utf8 ?? "")
        .join("")
        .trim(),
    }))
    .filter((segment) => segment.text.length > 0);
  if (segments.length === 0) throw new Error("YouTube returned caption data with no text.");
  return segments;
}

function xmlAttr(attrs: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return match?.[1];
}

function parseXmlCaptions(body: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  const element = /<(text|p)\b([^>]*)>([\s\S]*?)<\/\1>/g;
  for (const match of body.matchAll(element)) {
    const attrs = match[2] ?? "";
    const inner = match[3] ?? "";
    const text = decodeEntities(inner.replace(/<[^>]*>/g, ""))
      .replace(/\s+/g, " ")
      .trim();
    if (text === "") continue;
    const millis = xmlAttr(attrs, "t");
    const seconds = xmlAttr(attrs, "start");
    const startMs =
      millis !== undefined
        ? Number(millis)
        : seconds !== undefined
          ? Math.round(Number(seconds) * 1000)
          : 0;
    if (!Number.isFinite(startMs)) continue;
    segments.push({ startMs, text });
  }
  if (segments.length === 0) {
    throw new Error("Unrecognized caption format in YouTube's response.");
  }
  return segments;
}

function parseVtt(body: string): TranscriptSegment[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const segments: TranscriptSegment[] = [];
  let pendingStart: number | undefined;
  let buffer: string[] = [];
  const flush = () => {
    if (pendingStart !== undefined) {
      const text = decodeEntities(buffer.join(" ").replace(/<[^>]*>/g, ""))
        .replace(/\s+/g, " ")
        .trim();
      if (text !== "") segments.push({ startMs: pendingStart, text });
    }
    pendingStart = undefined;
    buffer = [];
  };
  for (const line of lines) {
    const timing = /^(?:(\d+):)?(\d{1,2}):(\d{2})\.(\d{3})\s+-->/.exec(line.trim());
    if (timing !== null) {
      flush();
      const hours = timing[1] !== undefined ? Number.parseInt(timing[1], 10) : 0;
      pendingStart =
        ((hours * 60 + Number.parseInt(timing[2] as string, 10)) * 60 +
          Number.parseInt(timing[3] as string, 10)) *
          1000 +
        Number.parseInt(timing[4] as string, 10);
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    if (pendingStart !== undefined) buffer.push(line);
  }
  flush();
  if (segments.length === 0) {
    throw new Error("Unrecognized caption format in YouTube's response.");
  }
  return segments;
}

/** Parse a caption body: json3 (primary), srv3/XML, or WebVTT. */
export function parseCaptionBody(body: string): TranscriptSegment[] {
  const trimmed = body.trimStart();
  if (trimmed === "") throw new Error("YouTube returned an empty caption response.");
  if (trimmed.startsWith("WEBVTT")) return parseVtt(trimmed);
  if (trimmed.startsWith("{")) return parseJson3(trimmed);
  if (trimmed.startsWith("<")) return parseXmlCaptions(trimmed);
  throw new Error("Unrecognized caption format in YouTube's response.");
}

export function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(hours > 0 ? 2 : 1, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function renderTranscriptText(segments: TranscriptSegment[], timestamps: boolean): string {
  if (!timestamps) return segments.map((segment) => segment.text).join(" ");
  return segments
    .map((segment) => `[${formatTimestamp(segment.startMs)}] ${segment.text}`)
    .join("\n");
}

async function fetchCaption(bodyUrl: string, options: RetryOptions): Promise<string> {
  const response = await fetchWithRetry(bodyUrl, {}, options);
  if (!response.ok) {
    throw new Error(`YouTube caption request returned HTTP ${response.status}.`);
  }
  const body = await readResponseText(response, options.maxResponseBytes);
  if (body.trim() === "") throw new Error("YouTube returned an empty caption response.");
  return body;
}

/**
 * Fetch the transcript for a public video. Writes the text to `saveToPath`
 * and returns `{ savedTo }` when that is set; otherwise returns the metadata,
 * segments and joined text.
 */
export async function getTranscript(args: TranscriptArgs): Promise<TranscriptOutput> {
  const id = parseVideoId(args.videoId);
  const lang = (args.lang ?? "en").trim();
  const includeAuto = args.includeAuto ?? true;
  const fetchOptions: RetryOptions = {
    ...(args.fetchImpl !== undefined ? { fetchImpl: args.fetchImpl } : {}),
    ...(args.maxAttempts !== undefined ? { maxAttempts: args.maxAttempts } : {}),
    ...(args.retryDelayMs !== undefined ? { retryDelayMs: args.retryDelayMs } : {}),
    ...(args.maxResponseBytes !== undefined ? { maxResponseBytes: args.maxResponseBytes } : {}),
  };

  const player = await fetchPlayerResponse(id, fetchOptions);
  const { track, kind } = selectCaptionTrack(player.captionTracks, lang, includeAuto);
  const body = await fetchCaption(captionUrl(track.baseUrl), fetchOptions);
  const segments = parseCaptionBody(body);
  const text = renderTranscriptText(segments, args.timestamps === true);

  if (args.saveToPath !== undefined) {
    const reservation = await reserveSavePath(args.saveToPath);
    try {
      await reservation.handle.writeFile(`${text}\n`, "utf8");
      await reservation.commit();
    } catch (error) {
      await reservation.abort();
      throw error;
    }
    return { savedTo: reservation.absPath };
  }

  return {
    videoId: id,
    ...(player.title !== undefined ? { title: player.title } : {}),
    language: track.languageCode,
    kind,
    segments,
    text,
  };
}
