import fs, { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authManager } from "../src/auth/manager.js";
import {
  getFrames,
  MAX_FRAME_TIMES,
  parseStoryboardSpec,
  storyboardSheetUrl,
} from "../src/services/youtube-frames.js";
import { parseServices } from "../src/tool-filter.js";
import { registerTools } from "../src/tools/index.js";

const fixture = (name: string): string =>
  fs.readFileSync(new URL(`./fixtures/youtube/${name}`, import.meta.url), "utf8");

const PLAYER = JSON.parse(fixture("player.json"));
const STORYBOARD_SPEC: string = PLAYER.storyboards.playerStoryboardSpecRenderer.spec;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

function jpegResponse(bytes: Buffer = JPEG): Response {
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: { "content-type": "image/jpeg" },
  });
}

function playerWith(storyboardSpec: string | undefined): string {
  const base = { playabilityStatus: { status: "OK" }, videoDetails: { title: "Fixture video" } };
  return JSON.stringify(
    storyboardSpec === undefined
      ? base
      : {
          ...base,
          storyboards: { playerStoryboardSpecRenderer: { spec: storyboardSpec } },
        },
  );
}

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function stubFetch(
  image: (url: string, attempt: number) => Response,
  playerJson: string = JSON.stringify(PLAYER),
): FetchCall[] {
  const calls: FetchCall[] = [];
  let attempts = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/youtubei/v1/player")) return new Response(playerJson, { status: 200 });
      if (url.startsWith("https://i.ytimg.com/")) {
        attempts += 1;
        return image(url, attempts);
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

describe("parseStoryboardSpec", () => {
  it("extracts the levels from the fixture player response", () => {
    const spec = parseStoryboardSpec(STORYBOARD_SPEC);
    expect(spec.levels).toHaveLength(3);
    expect(spec.levels[0]).toMatchObject({
      index: 0,
      width: 48,
      height: 27,
      count: 100,
      cols: 10,
      rows: 10,
      intervalMs: 0,
      name: "default",
    });
    expect(spec.levels[2]).toMatchObject({
      index: 2,
      width: 50,
      height: 90,
      count: 82,
      cols: 5,
      rows: 5,
      intervalMs: 1000,
      name: "M$M",
    });
  });

  it("builds sheet URLs for each level and sheet", () => {
    const spec = parseStoryboardSpec(STORYBOARD_SPEC);
    expect(storyboardSheetUrl(spec, spec.levels[0] as never, 0)).toBe(
      "https://i.ytimg.com/sb/dQw4w9WgXcQ/storyboard3_L0/default.jpg?sqp=abc123&sigh=rs$SIG0",
    );
    expect(storyboardSheetUrl(spec, spec.levels[2] as never, 0)).toBe(
      "https://i.ytimg.com/sb/dQw4w9WgXcQ/storyboard3_L2/M0.jpg?sqp=abc123&sigh=rs$SIG2",
    );
    expect(storyboardSheetUrl(spec, spec.levels[2] as never, 2)).toBe(
      "https://i.ytimg.com/sb/dQw4w9WgXcQ/storyboard3_L2/M2.jpg?sqp=abc123&sigh=rs$SIG2",
    );
  });

  it("rejects a spec whose template host is not i.ytimg.com", () => {
    expect(() =>
      parseStoryboardSpec(
        "https://evil.example/sb/x/storyboard3_L$L/$N.jpg|25#45#82#10#10#1000#M$M#rs$x",
      ),
    ).toThrow(/i\.ytimg\.com/);
  });

  it("rejects a spec whose template names a non-default port", () => {
    expect(() =>
      parseStoryboardSpec(
        "https://i.ytimg.com:8443/sb/x/storyboard3_L$L/$N.jpg|25#45#82#10#10#1000#M$M#rs$x",
      ),
    ).toThrow(/i\.ytimg\.com/);
  });

  it("rejects a spec with no usable levels", () => {
    expect(() => parseStoryboardSpec("https://i.ytimg.com/sb/x/storyboard3_L$L/$N.jpg")).toThrow(
      /storyboard/i,
    );
  });
});

describe("getFrames thumbnails", () => {
  it("returns the maxres thumbnail when present", async () => {
    const calls = stubFetch(() => jpegResponse());
    const result = await getFrames({ videoId: "dQw4w9WgXcQ", mode: "thumbnail" });
    expect(result.savedTo).toBeUndefined();
    expect(result.frames).toHaveLength(1);
    expect(result.frames[0]?.url).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg");
    expect(result.frames[0]?.kind).toBe("thumbnail");
    expect(result.frames[0]?.data.equals(JPEG)).toBe(true);
    expect(calls.filter((c) => c.url.startsWith("https://i.ytimg.com/"))).toHaveLength(1);
  });

  it("falls back to sddefault then hqdefault when maxres is absent", async () => {
    const calls = stubFetch((url) => {
      if (url.includes("maxresdefault")) return new Response(" ", { status: 404 });
      if (url.includes("sddefault")) return new Response(" ", { status: 404 });
      return jpegResponse();
    });
    const result = await getFrames({ videoId: "dQw4w9WgXcQ", mode: "thumbnail" });
    expect(result.frames[0]?.url).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    const imageCalls = calls.filter((c) => c.url.startsWith("https://i.ytimg.com/"));
    expect(imageCalls.map((c) => c.url)).toEqual([
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    ]);
  });

  it("accepts a video URL and does not touch authManager", async () => {
    const getClient = vi.spyOn(authManager, "getClient").mockRejectedValue(new Error("no account"));
    stubFetch(() => jpegResponse());
    const result = await getFrames({
      videoId: "https://www.youtube.com/shorts/dQw4w9WgXcQ?si=x",
      mode: "thumbnail",
    });
    expect(result.videoId).toBe("dQw4w9WgXcQ");
    expect(getClient).not.toHaveBeenCalled();
  });

  it("rejects an image over the response cap when no variant fits", async () => {
    stubFetch(
      () =>
        new Response(new Uint8Array(JPEG), {
          status: 200,
          headers: { "content-type": "image/jpeg", "content-length": String(JPEG.length) },
        }),
    );
    await expect(
      getFrames({ videoId: "dQw4w9WgXcQ", mode: "thumbnail", maxResponseBytes: 4 }),
    ).rejects.toThrow(new RegExp(`${JPEG.length} bytes, over the 4-byte cap`));
  });

  it("rethrows a non-cap thumbnail read error instead of trying the next variant", async () => {
    const calls = stubFetch((url) => {
      if (!url.includes("maxresdefault")) return jpegResponse();
      const failing = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("connection reset"));
        },
      });
      return new Response(failing, { status: 200, headers: { "content-type": "image/jpeg" } });
    });
    await expect(getFrames({ videoId: "dQw4w9WgXcQ", mode: "thumbnail" })).rejects.toThrow(
      /connection reset/,
    );
    expect(calls.filter((c) => c.url.startsWith("https://i.ytimg.com/"))).toHaveLength(1);
  });

  it("skips an over-cap thumbnail variant and uses the next one that fits", async () => {
    const calls = stubFetch((url) =>
      url.includes("maxresdefault")
        ? new Response(new Uint8Array(64), {
            status: 200,
            headers: { "content-type": "image/jpeg", "content-length": "64" },
          })
        : jpegResponse(),
    );
    const result = await getFrames({
      videoId: "dQw4w9WgXcQ",
      mode: "thumbnail",
      maxResponseBytes: 20,
    });
    expect(result.frames[0]?.url).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg");
    expect(calls.filter((c) => c.url.startsWith("https://i.ytimg.com/"))).toHaveLength(2);
  });

  it("errors when every thumbnail variant is missing", async () => {
    stubFetch(() => new Response(" ", { status: 404 }));
    await expect(getFrames({ videoId: "dQw4w9WgXcQ", mode: "thumbnail" })).rejects.toThrow(
      /no thumbnail/i,
    );
  });
});

describe("getFrames storyboards", () => {
  it("picks the nearest tile sheet for each time at the best covering level", async () => {
    const calls = stubFetch(() => jpegResponse());
    const result = await getFrames({
      videoId: "dQw4w9WgXcQ",
      mode: "storyboard",
      timesSec: [0, 5, 60],
    });
    expect(result.frames.map((f) => f.url)).toEqual([
      "https://i.ytimg.com/sb/dQw4w9WgXcQ/storyboard3_L2/M0.jpg?sqp=abc123&sigh=rs$SIG2",
      "https://i.ytimg.com/sb/dQw4w9WgXcQ/storyboard3_L2/M2.jpg?sqp=abc123&sigh=rs$SIG2",
    ]);
    expect(result.frames[0]).toMatchObject({ kind: "storyboard", level: 2, sheet: 0, timeSec: 0 });
    expect(result.frames[1]).toMatchObject({ kind: "storyboard", level: 2, sheet: 2, timeSec: 60 });
    expect(calls.filter((c) => c.url.startsWith("https://i.ytimg.com/"))).toHaveLength(2);
  });

  it("fetches one sheet when times land on the same sheet", async () => {
    stubFetch(() => jpegResponse());
    const result = await getFrames({
      videoId: "dQw4w9WgXcQ",
      mode: "storyboard",
      timesSec: [0, 5],
    });
    expect(result.frames).toHaveLength(1);
    expect(result.frames[0]?.timeSec).toBe(0);
  });

  it("defaults to the first sheet when timesSec is omitted", async () => {
    stubFetch(() => jpegResponse());
    const result = await getFrames({ videoId: "dQw4w9WgXcQ", mode: "storyboard" });
    expect(result.frames).toHaveLength(1);
    expect(result.frames[0]?.sheet).toBe(0);
  });

  it("rounds to the nearest tile rather than the floor", async () => {
    stubFetch(() => jpegResponse());
    const result = await getFrames({
      videoId: "dQw4w9WgXcQ",
      mode: "storyboard",
      timesSec: [24.6],
    });
    // Tile 25 (nearest to 24.6 s) starts sheet 1; the floor, tile 24, is sheet 0.
    expect(result.frames[0]).toMatchObject({ level: 2, sheet: 1, timeSec: 24.6 });
    expect(result.frames[0]?.url).toContain("/storyboard3_L2/M1.jpg");
  });

  it("errors for a time past the storyboard's coverage", async () => {
    stubFetch(() => jpegResponse());
    const error = await getFrames({
      videoId: "dQw4w9WgXcQ",
      mode: "storyboard",
      timesSec: [500],
    }).catch((caught: unknown) => caught as Error);
    expect(error.message).toMatch(/covers up to 81s/);
    expect(error.message).toMatch(/500/);
  });

  it("rejects an empty timesSec list", async () => {
    stubFetch(() => jpegResponse());
    await expect(
      getFrames({ videoId: "dQw4w9WgXcQ", mode: "storyboard", timesSec: [] }),
    ).rejects.toThrow(/at least one timestamp/);
  });

  it("rejects more than the frame cap in timesSec", async () => {
    stubFetch(() => jpegResponse());
    const timesSec = Array.from({ length: MAX_FRAME_TIMES + 1 }, (_, i) => i);
    await expect(
      getFrames({ videoId: "dQw4w9WgXcQ", mode: "storyboard", timesSec }),
    ).rejects.toThrow(/at most 8/);
  });

  it("rejects negative times", async () => {
    stubFetch(() => jpegResponse());
    await expect(
      getFrames({ videoId: "dQw4w9WgXcQ", mode: "storyboard", timesSec: [-1] }),
    ).rejects.toThrow(/non-negative/);
  });

  it("errors clearly when the video has no storyboard", async () => {
    stubFetch(() => jpegResponse(), playerWith(undefined));
    await expect(getFrames({ videoId: "dQw4w9WgXcQ", mode: "storyboard" })).rejects.toThrow(
      /no storyboard/i,
    );
  });

  it("errors when a storyboard sheet request fails", async () => {
    stubFetch(() => new Response("gone", { status: 404 }));
    await expect(getFrames({ videoId: "dQw4w9WgXcQ", mode: "storyboard" })).rejects.toThrow(
      /HTTP 404/,
    );
  });
});

describe("getFrames size cap and saveToPath", () => {
  let base: string;
  let root: string;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "yt-frames-"));
    root = join(base, "Downloads");
    fs.mkdirSync(root, { recursive: true });
    vi.stubEnv("GOOGLE_MCP_SAVE_ROOT", root);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(base, { recursive: true, force: true });
  });

  it("refuses an inline result over the size cap and points at saveToPath", async () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 1);
    stubFetch(() => jpegResponse(big));
    await expect(getFrames({ videoId: "dQw4w9WgXcQ", mode: "thumbnail" })).rejects.toThrow(
      /inline cap.*saveToPath/i,
    );
  });

  it("writes a large thumbnail to saveToPath without hitting the inline cap", async () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 7);
    stubFetch(() => jpegResponse(big));
    const result = await getFrames({
      videoId: "dQw4w9WgXcQ",
      mode: "thumbnail",
      saveToPath: "frames/thumb.jpg",
    });
    const target = join(root, "frames/thumb.jpg");
    expect(result).toMatchObject({ savedTo: target });
    expect(readFileSync(target).equals(big)).toBe(true);
  });

  it("numbers multiple storyboard sheets written to saveToPath", async () => {
    stubFetch(() => jpegResponse());
    const result = await getFrames({
      videoId: "dQw4w9WgXcQ",
      mode: "storyboard",
      timesSec: [0, 60],
      saveToPath: "sheet.jpg",
    });
    expect(result).toMatchObject({
      savedTo: [join(root, "sheet-1.jpg"), join(root, "sheet-2.jpg")],
    });
    expect(readFileSync(join(root, "sheet-1.jpg")).equals(JPEG)).toBe(true);
    expect(readFileSync(join(root, "sheet-2.jpg")).equals(JPEG)).toBe(true);
  });

  it("writes nothing when a later sheet's target cannot be reserved", async () => {
    stubFetch(() => jpegResponse());
    fs.mkdirSync(join(root, "sheet-2.jpg"));
    await expect(
      getFrames({
        videoId: "dQw4w9WgXcQ",
        mode: "storyboard",
        timesSec: [0, 60],
        saveToPath: "sheet.jpg",
      }),
    ).rejects.toThrow(/regular file/);
    expect(fs.existsSync(join(root, "sheet-1.jpg"))).toBe(false);
  });

  it("refuses a save path outside the root", async () => {
    stubFetch(() => jpegResponse());
    await expect(
      getFrames({
        videoId: "dQw4w9WgXcQ",
        mode: "thumbnail",
        saveToPath: join(base, "outside.jpg"),
      }),
    ).rejects.toThrow(/saveToPath must stay inside/);
  });
});

describe("google_youtube_frames tool", () => {
  type ContentBlock =
    { type: "text"; text?: string } | { type: "image"; data?: string; mimeType?: string };
  type ToolResult = { content: ContentBlock[]; isError?: boolean };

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

  it("registers google_youtube_frames under --services youtube", () => {
    const names: string[] = [];
    const stub = {
      registerTool: (toolName: string) => {
        names.push(toolName);
        return {};
      },
    } as never;
    registerTools(stub, parseServices("youtube"));
    expect(names).toContain("google_youtube_frames");
    expect(names.every((n) => n.startsWith("google_youtube_"))).toBe(true);
  });

  it("returns a metadata text block and a JPEG image block", async () => {
    stubFetch(() => jpegResponse());
    const res = await toolHandler("google_youtube_frames")({
      videoId: "dQw4w9WgXcQ",
      mode: "thumbnail",
    });
    expect(res.isError).toBeUndefined();
    expect(res.content[0]?.type).toBe("text");
    const meta = JSON.parse((res.content[0] as { text: string }).text);
    expect(meta).toMatchObject({ videoId: "dQw4w9WgXcQ", mode: "thumbnail" });
    expect(meta.frames[0]).toMatchObject({
      url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
      mimeType: "image/jpeg",
      bytes: JPEG.length,
    });
    const image = res.content[1] as { type: string; data: string; mimeType: string };
    expect(image.type).toBe("image");
    expect(image.mimeType).toBe("image/jpeg");
    expect(Buffer.from(image.data, "base64").equals(JPEG)).toBe(true);
  });

  it("returns an Error result for an unsupported video ID", async () => {
    stubFetch(() => jpegResponse());
    const res = await toolHandler("google_youtube_frames")({ videoId: "nope", mode: "thumbnail" });
    expect((res.content[0] as { text: string }).text).toMatch(/^Error: /);
  });
});
