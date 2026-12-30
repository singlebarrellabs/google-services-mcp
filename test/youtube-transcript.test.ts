import fs, { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authManager } from "../src/auth/manager.js";
import {
  captionUrl,
  getTranscript,
  parseCaptionBody,
  selectCaptionTrack,
} from "../src/services/youtube-transcript.js";
import { parseServices } from "../src/tool-filter.js";
import { registerTools } from "../src/tools/index.js";

const fixture = (name: string): string =>
  fs.readFileSync(new URL(`./fixtures/youtube/${name}`, import.meta.url), "utf8");

const PLAYER = JSON.parse(fixture("player.json"));
const JSON3 = fixture("captions.json3");
const SRV3 = fixture("captions.srv3");
const VTT = fixture("captions.vtt");

const SEGMENTS = [
  { startMs: 0, text: "hello world" },
  { startMs: 1500, text: "second line" },
];

function playerWith(tracks: unknown[]): string {
  return JSON.stringify({
    playabilityStatus: { status: "OK" },
    videoDetails: { title: "Fixture video" },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
  });
}

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function stubFetch(
  caption: (url: string, attempt: number) => Response,
  playerJson: string = JSON.stringify(PLAYER),
): FetchCall[] {
  const calls: FetchCall[] = [];
  let captionAttempts = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/youtubei/v1/player")) return new Response(playerJson, { status: 200 });
      if (url.includes("/api/timedtext")) {
        captionAttempts += 1;
        return caption(url, captionAttempts);
      }
      return new Response("not found", { status: 404 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("selectCaptionTrack", () => {
  const tracks = PLAYER.captions.playerCaptionsTracklistRenderer.captionTracks;

  it("prefers a manual track over an auto-generated one in the same language", () => {
    const picked = selectCaptionTrack(tracks, "en", true);
    expect(picked.kind).toBe("manual");
    expect(picked.track.baseUrl).not.toContain("kind=asr");
  });

  it("falls back to an auto-generated track when no manual track exists", () => {
    const picked = selectCaptionTrack(tracks, "es", true);
    expect(picked.kind).toBe("auto");
    expect(picked.track.languageCode).toBe("es");
  });

  it("refuses the auto fallback when includeAuto is false", () => {
    expect(() => selectCaptionTrack(tracks, "es", false)).toThrow(/auto-generated/);
  });

  it("names the available languages when the requested one is missing", () => {
    expect(() => selectCaptionTrack(tracks, "fr", true)).toThrow(/Available: .*en/);
  });
});

describe("captionUrl", () => {
  it("appends fmt=json3 to a youtube.com caption URL", () => {
    const url = captionUrl("https://www.youtube.com/api/timedtext?v=abc&lang=en");
    expect(url).toBe("https://www.youtube.com/api/timedtext?v=abc&lang=en&fmt=json3");
    expect(captionUrl("https://youtube.com/api/timedtext?v=abc&fmt=vtt")).toBe(
      "https://youtube.com/api/timedtext?v=abc&fmt=json3",
    );
  });

  it("rejects off-allowlist hosts, insecure schemes and userinfo", () => {
    expect(() => captionUrl("https://evil.example/api/timedtext?v=abc")).toThrow(/youtube\.com/);
    expect(() => captionUrl("https://youtube.com.evil.example/api/timedtext?v=abc")).toThrow(
      /youtube\.com/,
    );
    expect(() => captionUrl("http://www.youtube.com/api/timedtext?v=abc")).toThrow(/youtube\.com/);
    expect(() => captionUrl("https://evil.youtube.com/api/timedtext?v=abc")).toThrow(
      /youtube\.com/,
    );
    expect(() => captionUrl("https://www.youtube.com:8443/api/timedtext?v=abc")).toThrow(
      /youtube\.com/,
    );
    const user = "user";
    expect(() => captionUrl(`https://${user}@www.youtube.com/api/timedtext?v=abc`)).toThrow(
      /youtube\.com/,
    );
  });
});

describe("parseCaptionBody", () => {
  it("parses json3 events and drops whitespace-only segments", () => {
    expect(parseCaptionBody(JSON3)).toEqual(SEGMENTS);
  });

  it("parses srv3 XML", () => {
    expect(parseCaptionBody(SRV3)).toEqual(SEGMENTS);
  });

  it("parses WebVTT with inline timestamps and entities", () => {
    expect(parseCaptionBody(VTT)).toEqual([
      { startMs: 0, text: "hello world" },
      { startMs: 1500, text: "second & line" },
    ]);
  });

  it("parses legacy timedtext XML with second-based start times", () => {
    const xml =
      '<transcript><text start="1.5" dur="2.0">one &amp; two</text><text start="3.5">three</text></transcript>';
    expect(parseCaptionBody(xml)).toEqual([
      { startMs: 1500, text: "one & two" },
      { startMs: 3500, text: "three" },
    ]);
  });

  it("leaves an out-of-range numeric entity as literal text", () => {
    const xml = '<transcript><text start="0">A&#x110000;B&#65;</text></transcript>';
    expect(parseCaptionBody(xml)).toEqual([{ startMs: 0, text: "A&#x110000;BA" }]);
  });

  it("rejects an unrecognized body", () => {
    expect(() => parseCaptionBody("not a caption file")).toThrow(/caption format/i);
  });
});

describe("getTranscript", () => {
  it("returns the manual transcript with segments and joined text", async () => {
    const calls = stubFetch(() => new Response(JSON3, { status: 200 }));
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ" });
    expect(result).toEqual({
      videoId: "dQw4w9WgXcQ",
      title: "Fixture video",
      language: "en",
      kind: "manual",
      segments: SEGMENTS,
      text: "hello world second line",
    });
    const captionCall = calls.find((c) => c.url.includes("/api/timedtext"));
    expect(captionCall?.url).toContain("lang=en&fmt=json3");
    expect(captionCall?.url).not.toContain("kind=asr");
  });

  it("accepts any supported video URL form", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }));
    const result = await getTranscript({ videoId: "https://youtu.be/dQw4w9WgXcQ?si=x" });
    expect(result.videoId).toBe("dQw4w9WgXcQ");
  });

  it("prefixes timestamps in text when timestamps is true", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }));
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ", timestamps: true });
    expect(result.text).toBe("[0:00] hello world\n[0:01] second line");
  });

  it("uses the auto-generated track when no manual track exists", async () => {
    const player = playerWith([
      {
        baseUrl: "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&kind=asr",
        languageCode: "en",
        kind: "asr",
      },
    ]);
    stubFetch(() => new Response(JSON3, { status: 200 }), player);
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ" });
    expect(result.kind).toBe("auto");
    expect(result.language).toBe("en");
  });

  it("honours includeAuto: false", async () => {
    const player = playerWith([
      {
        baseUrl: "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&kind=asr",
        languageCode: "en",
        kind: "asr",
      },
    ]);
    stubFetch(() => new Response(JSON3, { status: 200 }), player);
    await expect(getTranscript({ videoId: "dQw4w9WgXcQ", includeAuto: false })).rejects.toThrow(
      /auto-generated/,
    );
  });

  it("selects the requested language", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }));
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ", lang: "es" });
    expect(result.language).toBe("es");
    expect(result.kind).toBe("auto");
  });

  it("errors clearly when the video has no caption tracks", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }), playerWith([]));
    await expect(getTranscript({ videoId: "dQw4w9WgXcQ" })).rejects.toThrow(/no caption tracks/i);
  });

  it("refuses an off-allowlist caption URL from the player response", async () => {
    const player = playerWith([
      { baseUrl: "https://evil.example/api/timedtext?v=dQw4w9WgXcQ", languageCode: "en" },
    ]);
    const calls = stubFetch(() => new Response(JSON3, { status: 200 }), player);
    await expect(getTranscript({ videoId: "dQw4w9WgXcQ" })).rejects.toThrow(/youtube\.com/);
    expect(calls.some((c) => c.url.includes("evil.example"))).toBe(false);
  });

  it("retries 429 responses and succeeds", async () => {
    const calls = stubFetch((_url, attempt) =>
      attempt < 3 ? new Response("slow down", { status: 429 }) : new Response(JSON3),
    );
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ", retryDelayMs: 1 });
    expect(result.segments).toEqual(SEGMENTS);
    expect(calls.filter((c) => c.url.includes("/api/timedtext"))).toHaveLength(3);
  });

  it("honors Retry-After on 429 instead of the backoff delay", async () => {
    stubFetch((_url, attempt) =>
      attempt < 2
        ? new Response("slow down", { status: 429, headers: { "retry-after": "0" } })
        : new Response(JSON3),
    );
    const started = Date.now();
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ", retryDelayMs: 10_000 });
    expect(result.segments).toEqual(SEGMENTS);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("honors an HTTP-date Retry-After value", async () => {
    stubFetch((_url, attempt) =>
      attempt < 2
        ? new Response("slow down", {
            status: 429,
            headers: { "retry-after": "Wed, 21 Oct 2015 07:28:00 GMT" },
          })
        : new Response(JSON3),
    );
    const started = Date.now();
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ", retryDelayMs: 10_000 });
    expect(result.segments).toEqual(SEGMENTS);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("falls back to backoff for a negative Retry-After value", async () => {
    stubFetch((_url, attempt) =>
      attempt < 2
        ? new Response("slow down", { status: 429, headers: { "retry-after": "-5" } })
        : new Response(JSON3),
    );
    const started = Date.now();
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ", retryDelayMs: 50 });
    expect(result.segments).toEqual(SEGMENTS);
    expect(Date.now() - started).toBeGreaterThanOrEqual(40);
  });

  it("fails with a clear error when retries are exhausted", async () => {
    stubFetch(() => new Response("slow down", { status: 429 }));
    await expect(
      getTranscript({ videoId: "dQw4w9WgXcQ", maxAttempts: 3, retryDelayMs: 1 }),
    ).rejects.toThrow(/HTTP 429 after 3 attempts/);
  });

  it("errors when the caption response is empty", async () => {
    stubFetch(() => new Response("", { status: 200 }));
    await expect(getTranscript({ videoId: "dQw4w9WgXcQ" })).rejects.toThrow(/empty caption/i);
  });

  it("rejects a caption body over the response cap", async () => {
    const smallPlayer = playerWith([
      {
        baseUrl: "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en",
        languageCode: "en",
      },
    ]);
    const cap = 300;
    expect(smallPlayer.length).toBeLessThan(cap);
    expect(JSON3.length).toBeGreaterThan(cap);
    stubFetch((url) =>
      url.includes("/api/timedtext")
        ? new Response(JSON3, {
            status: 200,
            headers: { "content-length": String(JSON3.length) },
          })
        : new Response(smallPlayer, { status: 200 }),
    );
    await expect(getTranscript({ videoId: "dQw4w9WgXcQ", maxResponseBytes: cap })).rejects.toThrow(
      new RegExp(`${JSON3.length} bytes, over the ${cap}-byte cap|exceeded the ${cap}-byte cap`),
    );
  });

  it("refuses a caption redirect instead of following it off-host", async () => {
    const calls = stubFetch(
      () =>
        new Response(null, { status: 302, headers: { location: "https://evil.example/captions" } }),
    );
    await expect(getTranscript({ videoId: "dQw4w9WgXcQ" })).rejects.toThrow(/HTTP 302/);
    expect(calls.some((c) => c.url.includes("evil.example"))).toBe(false);
  });

  it("accepts srv3 and vtt caption bodies", async () => {
    stubFetch(() => new Response(SRV3, { status: 200 }));
    expect((await getTranscript({ videoId: "dQw4w9WgXcQ" })).segments).toEqual(SEGMENTS);
    stubFetch(() => new Response(VTT, { status: 200 }));
    const vtt = await getTranscript({ videoId: "dQw4w9WgXcQ" });
    expect(vtt.segments[1]).toEqual({ startMs: 1500, text: "second & line" });
  });
});

describe("getTranscript saveToPath", () => {
  let base: string;
  let root: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "yt-transcript-"));
    root = join(base, "Downloads");
    fs.mkdirSync(root, { recursive: true });
    vi.stubEnv("GOOGLE_MCP_SAVE_ROOT", root);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(base, { recursive: true, force: true });
  });

  it("writes the transcript inside the save root and returns savedTo", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }));
    const result = await getTranscript({ videoId: "dQw4w9WgXcQ", saveToPath: "notes/t.txt" });
    const target = join(root, "notes/t.txt");
    expect(result).toEqual({ savedTo: target });
    expect(readFileSync(target, "utf8")).toBe("hello world second line\n");
  });

  it("writes timestamped text when timestamps is true", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }));
    await getTranscript({
      videoId: "dQw4w9WgXcQ",
      timestamps: true,
      saveToPath: "stamped.txt",
    });
    expect(readFileSync(join(root, "stamped.txt"), "utf8")).toBe(
      "[0:00] hello world\n[0:01] second line\n",
    );
  });

  it("refuses a save path outside the root", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }));
    await expect(
      getTranscript({ videoId: "dQw4w9WgXcQ", saveToPath: join(base, "outside.txt") }),
    ).rejects.toThrow(/saveToPath must stay inside/);
  });
});

describe("google_youtube_transcript tool", () => {
  type ToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean };

  function toolHandler(name: string): (args: Record<string, unknown>) => Promise<ToolResult> {
    let found: unknown;
    const stub = {
      registerTool: (toolName: string, _definition: unknown, toolHandlerFn: unknown) => {
        if (toolName === name) found = toolHandlerFn;
        return {};
      },
    } as never;
    registerTools(stub, parseServices("youtube"));
    expect(found).toEqual(expect.any(Function));
    return found as (args: Record<string, unknown>) => Promise<ToolResult>;
  }

  it("registers google_youtube_transcript under --services youtube", () => {
    const names: string[] = [];
    const stub = {
      registerTool: (toolName: string) => {
        names.push(toolName);
        return {};
      },
    } as never;
    registerTools(stub, parseServices("youtube"));
    expect(names).toContain("google_youtube_transcript");
    expect(names.every((n) => n.startsWith("google_youtube_"))).toBe(true);
  });

  it("runs with no Google account configured and never asks authManager for a client", async () => {
    const getClient = vi.spyOn(authManager, "getClient").mockRejectedValue(new Error("no account"));
    const listAccounts = vi.spyOn(authManager, "listAccounts").mockResolvedValue([]);
    stubFetch(() => new Response(JSON3, { status: 200 }));
    const handler = toolHandler("google_youtube_transcript");
    const res = await handler({ videoId: "dQw4w9WgXcQ" });
    expect(res.isError).toBeUndefined();
    const payload = JSON.parse(res.content[0]?.text ?? "{}");
    expect(payload).toMatchObject({
      videoId: "dQw4w9WgXcQ",
      kind: "manual",
      text: "hello world second line",
    });
    expect(getClient).not.toHaveBeenCalled();
    expect(listAccounts).not.toHaveBeenCalled();
  });

  it("returns an Error result when the video has no captions", async () => {
    stubFetch(() => new Response(JSON3, { status: 200 }), playerWith([]));
    const handler = toolHandler("google_youtube_transcript");
    const res = await handler({ videoId: "dQw4w9WgXcQ" });
    expect(res.content[0]?.text).toMatch(/^Error: .*no caption tracks/i);
  });
});
