import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchPlayerResponse,
  parseVideoId,
  readResponseBytes,
  readResponseText,
} from "../src/services/youtube-public.js";

const PLAYER_FIXTURE = fs.readFileSync(
  new URL("./fixtures/youtube/player.json", import.meta.url),
  "utf8",
);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseVideoId", () => {
  it("accepts a bare 11-character ID", () => {
    expect(parseVideoId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
  });

  it("extracts the ID from watch, youtu.be and Shorts URLs", () => {
    expect(parseVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s")).toBe("dQw4w9WgXcQ");
    expect(parseVideoId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseVideoId("https://www.youtube.com/shorts/mJttoE8Vxns")).toBe("mJttoE8Vxns");
  });

  it("ignores the si tracking parameter", () => {
    expect(parseVideoId("https://youtu.be/dQw4w9WgXcQ?si=AbCdEf123")).toBe("dQw4w9WgXcQ");
    expect(parseVideoId("https://www.youtube.com/shorts/mJttoE8Vxns?si=AbCdEf123")).toBe(
      "mJttoE8Vxns",
    );
    expect(parseVideoId("https://www.youtube.com/watch?v=mJttoE8Vxns&si=AbCdEf123")).toBe(
      "mJttoE8Vxns",
    );
  });

  it("accepts mobile hosts and a missing scheme", () => {
    expect(parseVideoId("https://m.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseVideoId("youtube.com/shorts/mJttoE8Vxns")).toBe("mJttoE8Vxns");
  });

  it("rejects non-YouTube hosts, bad lengths and empty input", () => {
    expect(() => parseVideoId("https://example.com/watch?v=dQw4w9WgXcQ")).toThrow(/YouTube/);
    expect(() => parseVideoId("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ")).toThrow(
      /YouTube/,
    );
    expect(() => parseVideoId("short")).toThrow(/video ID/);
    expect(() => parseVideoId("dQw4w9WgXcQtooLong")).toThrow(/video ID/);
    expect(() => parseVideoId("   ")).toThrow(/video ID/);
  });
});

describe("response caps", () => {
  it("reads a body within the cap", async () => {
    const response = new Response("hello", { status: 200 });
    expect(await readResponseText(response, 10)).toBe("hello");
    expect((await readResponseBytes(new Response("hi"), 10)).toString("utf8")).toBe("hi");
  });

  it("rejects a declared Content-Length over the cap", async () => {
    const response = new Response("x", { headers: { "content-length": "100" } });
    await expect(readResponseText(response, 10)).rejects.toThrow(/100 bytes, over the 10-byte cap/);
  });

  it("strips a leading BOM before parsing the player response", async () => {
    const fetchImpl = vi.fn(async () => new Response(`\uFEFF${PLAYER_FIXTURE}`, { status: 200 }));
    const player = await fetchPlayerResponse("dQw4w9WgXcQ", {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(player.title).toBe("Fixture video");
  });

  it("rejects a streamed body that grows past the cap and cancels the stream", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8));
        controller.enqueue(new Uint8Array(8));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(readResponseBytes(new Response(stream), 10)).rejects.toThrow(
      /exceeded the 10-byte cap/,
    );
    expect(cancelled).toBe(true);
  });

  it("rejects a non-finite or negative cap instead of disabling it", async () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      await expect(readResponseText(new Response("hi"), bad)).rejects.toThrow(
        /non-negative finite number/,
      );
    }
  });

  it("caps the player response body", async () => {
    const fetchImpl = vi.fn(async () => new Response(PLAYER_FIXTURE, { status: 200 }));
    await expect(
      fetchPlayerResponse("dQw4w9WgXcQ", {
        fetchImpl: fetchImpl as unknown as typeof fetch,
        maxResponseBytes: 10,
        retryDelayMs: 1,
      }),
    ).rejects.toThrow(/over the 10-byte cap|exceeded the 10-byte cap/);
  });
});

describe("fetchPlayerResponse", () => {
  function fetchStub(routes: (url: string, init?: RequestInit) => Response): typeof fetch {
    return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      routes(String(input), init),
    ) as unknown as typeof fetch;
  }

  it("posts the innertube player request with the pinned client and normalizes the response", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = fetchStub((url, init) => {
      calls.push({ url, init });
      return new Response(PLAYER_FIXTURE, { status: 200 });
    });
    const player = await fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl });
    expect(player.videoId).toBe("dQw4w9WgXcQ");
    expect(player.title).toBe("Fixture video");
    expect(player.captionTracks).toHaveLength(3);
    expect(player.captionTracks[0]?.kind).toBe("asr");
    expect(player.storyboardSpec).toContain("storyboard3_L$L/$N.jpg");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("https://www.youtube.com/youtubei/v1/player");
    expect(calls[0]?.init?.method).toBe("POST");
    const body = JSON.parse(String(calls[0]?.init?.body));
    expect(body.videoId).toBe("dQw4w9WgXcQ");
    expect(body.context.client.clientName).toBe("IOS");
  });

  it("falls back to the watch page when the innertube request fails", async () => {
    const html = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: "OK" },
      videoDetails: { title: "From the page" },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            { baseUrl: "https://www.youtube.com/api/timedtext?v=x", languageCode: "en" },
          ],
        },
      },
    })};</script></html>`;
    const fetchImpl = fetchStub((url) =>
      url.includes("/youtubei/v1/player")
        ? new Response("oops", { status: 500 })
        : new Response(html, { status: 200 }),
    );
    const player = await fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl, retryDelayMs: 1 });
    expect(player.title).toBe("From the page");
    expect(player.captionTracks).toHaveLength(1);
  });

  it("retries a transient player failure before giving up", async () => {
    let innertubeCalls = 0;
    const fetchImpl = fetchStub((url) => {
      if (url.includes("/youtubei/v1/player")) {
        innertubeCalls += 1;
        if (innertubeCalls === 1) return new Response("slow down", { status: 429 });
        return new Response(PLAYER_FIXTURE, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    const player = await fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl, retryDelayMs: 1 });
    expect(innertubeCalls).toBe(2);
    expect(player.captionTracks).toHaveLength(3);
  });

  it("gives each retry attempt its own deadline", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    let calls = 0;
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      calls += 1;
      signals.push(init?.signal ?? undefined);
      if (calls === 1) {
        return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      }
      return new Response(PLAYER_FIXTURE, { status: 200 });
    }) as unknown as typeof fetch;
    await fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl, retryDelayMs: 1 });
    expect(signals).toHaveLength(2);
    expect(signals[0]).not.toBe(signals[1]);
    expect(signals[1]?.aborted).toBe(false);
  });

  it("refuses redirects instead of following them", async () => {
    const fetchImpl = fetchStub(
      () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
    );
    await expect(
      fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl, retryDelayMs: 1 }),
    ).rejects.toThrow(/HTTP 302/);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("treats an age gate as sign-in and still tries the watch page", async () => {
    const calls: string[] = [];
    const html = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: "OK" },
      videoDetails: { title: "From the page" },
    })};</script></html>`;
    const fetchImpl = fetchStub((url) => {
      calls.push(url);
      return url.includes("/youtubei/v1/player")
        ? new Response(
            JSON.stringify({
              playabilityStatus: {
                status: "LOGIN_REQUIRED",
                reason: "Sign in to confirm your age",
              },
            }),
            { status: 200 },
          )
        : new Response(html, { status: 200 });
    });
    const player = await fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl, retryDelayMs: 1 });
    expect(player.title).toBe("From the page");
    expect(calls.some((url) => url.includes("/watch?v="))).toBe(true);
  });

  it("reports an age gate as a sign-in error when no page data is available", async () => {
    const fetchImpl = fetchStub((url) =>
      url.includes("/youtubei/v1/player")
        ? new Response(
            JSON.stringify({
              playabilityStatus: {
                status: "LOGIN_REQUIRED",
                reason: "Sign in to confirm your age",
              },
            }),
            { status: 200 },
          )
        : new Response("<html><body>no player response</body></html>", { status: 200 }),
    );
    const error = await fetchPlayerResponse("dQw4w9WgXcQ", {
      fetchImpl,
      retryDelayMs: 1,
    }).catch((caught: unknown) => caught as Error);
    expect(error.message).toMatch(/requires sign-in/);
    expect(error.message).not.toMatch(/bot check/);
  });

  it("reports a bot check with a clear error", async () => {
    const fetchImpl = fetchStub((url) =>
      url.includes("/youtubei/v1/player")
        ? new Response(
            JSON.stringify({
              playabilityStatus: {
                status: "LOGIN_REQUIRED",
                reason: "Sign in to confirm you're not a bot",
              },
            }),
            { status: 200 },
          )
        : new Response("<html><body>Sign in to confirm you're not a bot</body></html>", {
            status: 200,
          }),
    );
    await expect(
      fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl, retryDelayMs: 1 }),
    ).rejects.toThrow(/bot check/i);
  });

  it("reports an unavailable video with YouTube's reason", async () => {
    const fetchImpl = fetchStub((url) =>
      url.includes("/youtubei/v1/player")
        ? new Response(
            JSON.stringify({
              playabilityStatus: { status: "ERROR", reason: "Video unavailable" },
            }),
            { status: 200 },
          )
        : new Response("<html><body>no player response here</body></html>", { status: 200 }),
    );
    await expect(
      fetchPlayerResponse("dQw4w9WgXcQ", { fetchImpl, retryDelayMs: 1 }),
    ).rejects.toThrow(/Video unavailable/);
  });
});
