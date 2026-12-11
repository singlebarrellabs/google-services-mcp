import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { executeBridgedTool } from "../../src/bridge/adapter.js";
import { DocsReadAdapters } from "../../src/bridge/adapters/docs-read.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

function json(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function adapter(localName: string) {
  const found = DocsReadAdapters.find((entry) => entry.localName === localName);
  if (found === undefined) throw new Error(`no Docs adapter named ${localName}`);
  return found;
}

const DOCUMENT = {
  documentId: "d1",
  title: "Plan",
  body: {
    content: [
      { paragraph: { elements: [{ textRun: { content: "Line one\n" } }] } },
      { paragraph: { elements: [{ textRun: { content: "Line two\n" } }] } },
    ],
  },
};

describe("Docs read adapters", () => {
  let mock: MockGoogleMcp;
  let pool: BridgeClientPool;

  beforeAll(async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "read_doc",
          inputSchema: { documentId: z.string() },
          handler: (args) =>
            args.documentId === "missing"
              ? { isError: true, content: [{ type: "text", text: "document not found" }] }
              : json({ content: DOCUMENT }),
        },
      ],
    });
  });

  afterAll(async () => {
    await mock.close();
  });

  beforeEach(() => {
    mock.calls.length = 0;
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ docs: mock.url });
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

  it("maps both local tools to read_doc with documentId", () => {
    for (const name of ["google_docs_get", "google_docs_read"]) {
      expect(adapter(name).googleTool).toBe("read_doc");
      expect(adapter(name).mapArgs({ documentId: "d1", account: "acct" })).toEqual({
        documentId: "d1",
      });
    }
  });

  it("unwraps the document from the upstream content envelope", () => {
    expect(adapter("google_docs_get").mapResult?.({ content: DOCUMENT }, {})).toEqual(DOCUMENT);
    expect(adapter("google_docs_get").mapResult?.(DOCUMENT, {})).toEqual(DOCUMENT);
  });

  it("derives plain text from textRun nodes for docs_read", () => {
    expect(adapter("google_docs_read").mapResult?.({ content: DOCUMENT }, {})).toBe(
      "Line one\nLine two\n",
    );
  });

  it("accepts a plain text payload instead of a document structure", () => {
    expect(adapter("google_docs_read").mapResult?.({ content: { text: "plain body" } }, {})).toBe(
      "plain body",
    );
    expect(adapter("google_docs_read").mapResult?.({ content: "verbatim" }, {})).toBe("verbatim");
  });

  it("reads a document as plain text end to end", async () => {
    const result = await call("google_docs_read", { documentId: "d1" });
    expect(mock.calls.at(-1)).toMatchObject({
      name: "read_doc",
      args: { documentId: "d1" },
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toBe("Line one\nLine two\n");
  });

  it("gets the structural document end to end", async () => {
    const result = await call("google_docs_get", { documentId: "d1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(DOCUMENT);
  });

  it("propagates an upstream tool error", async () => {
    const result = await call("google_docs_read", { documentId: "missing" });
    expect(result.content[0]?.text).toMatch(/^Error: /);
    expect(result.content[0]?.text).toMatch(/document not found/);
  });
});
