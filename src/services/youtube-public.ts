/**
 * Public YouTube data over plain HTTPS: no OAuth account and no external
 * binary. YouTube has no official API for third-party captions or storyboards,
 * so this module reads the player response the watch page uses. It is the one
 * place to update when YouTube changes its client contract.
 */

export interface CaptionTrack {
  languageCode: string;
  /** `"asr"` marks an auto-generated track; manual tracks omit it. */
  kind?: string;
  name?: string;
  baseUrl: string;
}

export interface PlayerResponse {
  videoId: string;
  title?: string;
  captionTracks: CaptionTrack[];
  /** Raw storyboard spec template (`$L` level, `$N` sheet name). */
  storyboardSpec?: string;
}

export interface RetryOptions {
  fetchImpl?: typeof fetch;
  /** Total attempts, including the first (default 4). */
  maxAttempts?: number;
  /** Backoff base in milliseconds; doubles per attempt (default 500). */
  retryDelayMs?: number;
  /** Per-attempt deadline in milliseconds (default 15000). */
  timeoutMs?: number;
  /** Largest response body read in bytes (default 10 MiB). */
  maxResponseBytes?: number;
}

export type FetchPlayerOptions = RetryOptions;

/** Default cap for a response body read from YouTube, in bytes. */
export const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/** A response body passed the byte cap (callers may fall back on this). */
export class ResponseCapError extends Error {}

/**
 * Read a response body, refusing it when a declared Content-Length or the
 * streamed byte count passes `maxBytes`. A refusal cancels the stream.
 */
export async function readResponseBytes(
  response: Response,
  maxBytes: number = DEFAULT_MAX_RESPONSE_BYTES,
): Promise<Buffer> {
  if (!Number.isFinite(maxBytes) || maxBytes < 0) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("maxResponseBytes must be a non-negative finite number.");
  }
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const size = Number(declared);
    if (Number.isFinite(size) && size > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ResponseCapError(
        `YouTube response is ${size} bytes, over the ${maxBytes}-byte cap.`,
      );
    }
  }
  if (response.body === null) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ResponseCapError(`YouTube response exceeded the ${maxBytes}-byte cap.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export async function readResponseText(
  response: Response,
  maxBytes: number = DEFAULT_MAX_RESPONSE_BYTES,
): Promise<string> {
  const text = (await readResponseBytes(response, maxBytes)).toString("utf8");
  return text.replace(/^\uFEFF/, "");
}

interface RawCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
}

interface RawPlayerResponse {
  playabilityStatus?: { status?: string; reason?: string };
  videoDetails?: { title?: string };
  captions?: {
    playerCaptionsTracklistRenderer?: { captionTracks?: RawCaptionTrack[] };
  };
  storyboards?: { playerStoryboardSpecRenderer?: { spec?: string } };
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);

const INNERTUBE_PLAYER_URL = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";

/**
 * Pinned innertube client. Update the client fields and the user agent
 * together here when YouTube changes its player contract.
 */
const PLAYER_CLIENT = {
  clientName: "IOS",
  clientVersion: "20.10.4",
  deviceMake: "Apple",
  deviceModel: "iPhone16,2",
  osName: "iPhone",
  osVersion: "18.3.2.22D82",
  hl: "en",
  gl: "US",
};
const IOS_USER_AGENT =
  "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BOT_CHECK = /not a bot/i;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_BACKOFF_MS = 8_000;
const DEFAULT_TIMEOUT_MS = 15_000;

/** Extract the 11-character video ID from a bare ID or a YouTube URL. */
export function parseVideoId(input: string): string {
  const raw = input.trim();
  if (VIDEO_ID.test(raw)) return raw;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error(`Not a YouTube video ID or URL: ${input}`);
  }
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
    throw new Error(`Not a YouTube video ID or URL: ${input}`);
  }
  if (url.hostname.toLowerCase() === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    if (VIDEO_ID.test(id)) return id;
  }
  if (url.pathname === "/watch") {
    const id = url.searchParams.get("v") ?? "";
    if (VIDEO_ID.test(id)) return id;
  }
  const shorts = /^\/shorts\/([A-Za-z0-9_-]{11})(?:\/|$)/.exec(url.pathname);
  if (shorts !== null) return shorts[1] as string;
  throw new Error(`Not a YouTube video ID or URL: ${input}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get("retry-after");
  if (header === null) return undefined;
  const value = header.trim();
  if (/^[+-]?\d/.test(value)) {
    const seconds = Number(value);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
  }
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(date - Date.now(), 0);
}

/**
 * Fetch with backoff on 429, server errors and network failures. Redirects
 * are never followed: a 3xx comes back as a non-ok response so a caller that
 * validated the URL's host cannot be bounced to another host. Each attempt
 * has a deadline. Retry-After is honored up to the backoff cap.
 * Non-retryable responses are returned as they are; exhausted retries throw
 * an error naming the last failure.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: RetryOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxAttempts = options.maxAttempts ?? 4;
  const baseDelay = options.retryDelayMs ?? 500;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let lastFailure = "no attempt made";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let serverDelay: number | undefined;
    const requestInit: RequestInit = {
      ...init,
      redirect: "manual",
      ...(init.signal !== undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
    };
    try {
      const response = await fetchImpl(url, requestInit);
      if (!RETRYABLE_STATUS.has(response.status)) return response;
      lastFailure = `HTTP ${response.status}`;
      serverDelay = retryAfterMs(response);
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      lastFailure = error instanceof Error ? error.message : String(error);
    }
    if (attempt < maxAttempts) {
      const backoff = Math.min(baseDelay * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      await sleep(serverDelay !== undefined ? Math.min(serverDelay, MAX_BACKOFF_MS) : backoff);
    }
  }
  throw new Error(`YouTube request ${lastFailure} after ${maxAttempts} attempts`);
}

function trackName(track: RawCaptionTrack): string | undefined {
  return track.name?.simpleText ?? track.name?.runs?.[0]?.text;
}

function normalizePlayer(id: string, raw: RawPlayerResponse): PlayerResponse {
  const tracks = (raw.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [])
    .filter(
      (track): track is RawCaptionTrack & { baseUrl: string; languageCode: string } =>
        typeof track.baseUrl === "string" && typeof track.languageCode === "string",
    )
    .map((track): CaptionTrack => {
      const name = trackName(track);
      return {
        languageCode: track.languageCode,
        baseUrl: track.baseUrl,
        ...(typeof track.kind === "string" ? { kind: track.kind } : {}),
        ...(name !== undefined ? { name } : {}),
      };
    });
  const spec = raw.storyboards?.playerStoryboardSpecRenderer?.spec;
  return {
    videoId: id,
    ...(typeof raw.videoDetails?.title === "string" ? { title: raw.videoDetails.title } : {}),
    captionTracks: tracks,
    ...(typeof spec === "string" ? { storyboardSpec: spec } : {}),
  };
}

function playabilityError(status: RawPlayerResponse["playabilityStatus"]): Error | undefined {
  if (status === undefined || status.status === undefined || status.status === "OK")
    return undefined;
  const reason = status.reason;
  if (reason !== undefined && BOT_CHECK.test(reason)) {
    return new Error(`YouTube refused the request with a bot check (${reason}). Try again later.`);
  }
  if (status.status === "LOGIN_REQUIRED") {
    return new Error(
      `YouTube requires sign-in for this video: ${reason ?? "LOGIN_REQUIRED"}. Only public videos work here.`,
    );
  }
  return new Error(`YouTube cannot play this video: ${reason ?? status.status}.`);
}

function isBotCheckError(error: unknown): boolean {
  return error instanceof Error && BOT_CHECK.test(error.message);
}

/** Slice one balanced JSON object starting at `start`, string-aware. */
function sliceJsonObject(text: string, start: number): string | undefined {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return undefined;
}

/** Read `ytInitialPlayerResponse` out of a watch-page HTML document. */
export function extractInitialPlayerResponse(html: string): RawPlayerResponse | undefined {
  const marker = "ytInitialPlayerResponse";
  let at = html.indexOf(marker);
  while (at !== -1) {
    const brace = html.indexOf("{", at + marker.length);
    if (brace === -1) return undefined;
    const json = sliceJsonObject(html, brace);
    if (json !== undefined) {
      try {
        return JSON.parse(json) as RawPlayerResponse;
      } catch {
        // Not the assignment this time; keep looking.
      }
    }
    at = html.indexOf(marker, at + marker.length);
  }
  return undefined;
}

function innertubeRequest(id: string): RequestInit {
  return {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": IOS_USER_AGENT,
    },
    body: JSON.stringify({
      context: { client: PLAYER_CLIENT },
      videoId: id,
      contentCheckOk: true,
      racyCheckOk: true,
    }),
  };
}

/**
 * Fetch the player response for a public video: the pinned innertube client
 * first, then the watch page's embedded `ytInitialPlayerResponse`. Throws a
 * clear error for bot checks, sign-in requirements and unavailable videos.
 */
export async function fetchPlayerResponse(
  videoId: string,
  options: FetchPlayerOptions = {},
): Promise<PlayerResponse> {
  const id = parseVideoId(videoId);
  const fetchImpl = options.fetchImpl ?? fetch;
  const retryOptions: RetryOptions = {
    fetchImpl,
    ...(options.maxAttempts !== undefined ? { maxAttempts: options.maxAttempts } : {}),
    ...(options.retryDelayMs !== undefined ? { retryDelayMs: options.retryDelayMs } : {}),
    ...(options.maxResponseBytes !== undefined
      ? { maxResponseBytes: options.maxResponseBytes }
      : {}),
  };
  const maxBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  let failure: Error | undefined;

  try {
    const response = await fetchWithRetry(INNERTUBE_PLAYER_URL, innertubeRequest(id), retryOptions);
    if (response.ok) {
      const body = await readResponseText(response, maxBytes);
      let raw: RawPlayerResponse | null = null;
      try {
        raw = JSON.parse(body) as RawPlayerResponse;
      } catch {
        raw = null;
      }
      if (raw === null) {
        failure = new Error("YouTube returned a player response that was not JSON.");
      } else {
        const statusError = playabilityError(raw.playabilityStatus);
        if (statusError === undefined) return normalizePlayer(id, raw);
        if (isBotCheckError(statusError)) throw statusError;
        failure = statusError;
      }
    } else {
      failure = new Error(`YouTube player request returned HTTP ${response.status}.`);
    }
  } catch (error) {
    if (isBotCheckError(error)) throw error;
    failure = error instanceof Error ? error : new Error(String(error));
  }

  try {
    const page = await fetchWithRetry(
      `https://www.youtube.com/watch?v=${id}`,
      { headers: { "user-agent": BROWSER_USER_AGENT, "accept-language": "en-US,en;q=0.9" } },
      retryOptions,
    );
    if (page.ok) {
      const html = await readResponseText(page, maxBytes);
      const raw = extractInitialPlayerResponse(html);
      if (raw !== undefined) {
        const statusError = playabilityError(raw.playabilityStatus);
        if (statusError === undefined) return normalizePlayer(id, raw);
        if (isBotCheckError(statusError)) throw statusError;
        failure = statusError;
      } else if (BOT_CHECK.test(html)) {
        throw new Error("YouTube refused the request with a bot check. Try again later.");
      } else if (failure === undefined) {
        failure = new Error(`YouTube returned no player response for video ${id}.`);
      }
    } else if (failure === undefined) {
      failure = new Error(`YouTube watch page returned HTTP ${page.status}.`);
    }
  } catch (error) {
    if (isBotCheckError(error)) throw error;
    if (failure === undefined) failure = error instanceof Error ? error : new Error(String(error));
  }

  throw failure ?? new Error(`YouTube returned no player response for video ${id}.`);
}
