import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { executeBridgedTool } from "../../src/bridge/adapter.js";
import { SlidesReadAdapters } from "../../src/bridge/adapters/slides-read.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function adapter(localName: string) {
  const found = SlidesReadAdapters.find((entry) => entry.localName === localName);
  if (found === undefined) throw new Error(`no Slides adapter named ${localName}`);
  return found;
}

const PRESENTATION = {
  presentationId: "p1",
  title: "Deck",
  slides: [{ objectId: "slide1" }],
};

const PAGE = {
  objectId: "slide1",
  pageElements: [{ objectId: "element1", shape: { shapeType: "TEXT_BOX" } }],
};

describe("Slides read adapters", () => {
  let mock: MockGoogleMcp;
  let pool: BridgeClientPool;

  beforeAll(async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "read_presentation",
          inputSchema: { presentationId: z.string() },
          handler: () => json({ content: PRESENTATION }),
        },
        {
          name: "read_slide_page",
          inputSchema: { presentationId: z.string(), pageId: z.string() },
          handler: (args) =>
            args.pageId === "missing"
              ? { isError: true, content: [{ type: "text", text: "page not found" }] }
              : json({ content: PAGE }),
        },
      ],
    });
  });

  afterAll(async () => {
    await mock.close();
  });

  beforeEach(() => {
    mock.calls.length = 0;
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ slides: mock.url });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
  });

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await pool.closeAll();
  });

  async function call(localName: string, args: Record<string, unknown>) {
    return executeBridgedTool(adapter(localName), args, {
      pool,
      variant: "v1",
      resolveAccountName: async (requested) => requested ?? "default",
    });
  }

  it("maps presentation arguments and unwraps content", () => {
    expect(adapter("google_slides_get").mapArgs({ presentationId: "p1", account: "acct" })).toEqual(
      { presentationId: "p1" },
    );
    expect(adapter("google_slides_get").mapResult?.({ content: PRESENTATION }, {})).toEqual(
      PRESENTATION,
    );
  });

  it("renames pageObjectId to upstream pageId", () => {
    expect(
      adapter("google_slides_get_page").mapArgs({
        presentationId: "p1",
        pageObjectId: "slide1",
        account: "acct",
      }),
    ).toEqual({ presentationId: "p1", pageId: "slide1" });
    expect(adapter("google_slides_get_page").mapResult?.({ content: PAGE }, {})).toEqual(PAGE);
  });

  it("reads a presentation end to end", async () => {
    const result = await call("google_slides_get", { presentationId: "p1" });
    expect(mock.calls.at(-1)).toMatchObject({
      name: "read_presentation",
      args: { presentationId: "p1" },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(PRESENTATION);
  });

  it("reads a slide page end to end with pageId", async () => {
    const result = await call("google_slides_get_page", {
      presentationId: "p1",
      pageObjectId: "slide1",
    });

    expect(mock.calls.at(-1)).toMatchObject({
      name: "read_slide_page",
      args: { presentationId: "p1", pageId: "slide1" },
    });
    expect(mock.calls.at(-1)?.args).not.toHaveProperty("pageObjectId");
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(PAGE);
  });

  it("propagates an upstream tool error", async () => {
    const result = await call("google_slides_get_page", {
      presentationId: "p1",
      pageObjectId: "missing",
    });
    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/page not found/);
  });
});
