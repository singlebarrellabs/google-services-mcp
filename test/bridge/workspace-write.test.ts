import { afterEach, describe, expect, it } from "vitest";
import type { BridgedToolAdapter } from "../../src/bridge/adapter.js";
import { WorkspaceWriteAdapters } from "../../src/bridge/adapters/workspace-write.js";

function byLocalName(localName: string): BridgedToolAdapter {
  const found = WorkspaceWriteAdapters.find((candidate) => candidate.localName === localName);
  if (found === undefined) throw new Error(`Adapter ${localName} is not exported`);
  return found;
}

const write = byLocalName("google_sheets_write");
const append = byLocalName("google_sheets_append");
const sheetsBatch = byLocalName("google_sheets_batch_update");
const docsBatch = byLocalName("google_docs_batch_update");
const slidesBatch = byLocalName("google_slides_batch_update");

describe("Workspace write adapters", () => {
  it("exports the batch and value writers", () => {
    expect(WorkspaceWriteAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_sheets_write", "update_values"],
      ["google_sheets_append", "append_values"],
      ["google_sheets_batch_update", "update_spreadsheet"],
      ["google_docs_batch_update", "update_doc"],
      ["google_slides_batch_update", "update_presentation"],
    ]);
    expect(WorkspaceWriteAdapters.every((entry) => !entry.readOnly)).toBe(true);
    // The value writers cannot honor RAW. The Sheets batch passed its audit;
    // the Docs and Slides batches omit result keys.
    for (const name of ["google_sheets_write", "google_sheets_append"]) {
      expect(byLocalName(name).parity, name).toBe("partial");
    }
    expect(byLocalName("google_sheets_batch_update").parity).toBe("additive");
    expect(byLocalName("google_sheets_batch_update").holdFromAuto).toBeUndefined();
    for (const name of ["google_docs_batch_update", "google_slides_batch_update"]) {
      expect(byLocalName(name).parity, name).toBe("partial");
    }
  });

  it("maps the value writers and refuses RAW", () => {
    const values = [
      ["a", "b"],
      ["c", "d"],
    ];
    expect(write.mapArgs({ spreadsheetId: "s1", range: "Sheet1!A1", values })).toEqual({
      spreadsheetId: "s1",
      range: "Sheet1!A1",
      values,
    });
    expect(
      append.mapArgs({
        spreadsheetId: "s1",
        range: "Sheet1!A1",
        values,
        valueInputOption: "USER_ENTERED",
      }),
    ).toEqual({ spreadsheetId: "s1", range: "Sheet1!A1", values });
    expect(() =>
      write.mapArgs({ spreadsheetId: "s1", range: "Sheet1!A1", values, valueInputOption: "RAW" }),
    ).toThrow(/RAW/);
  });

  it("unwraps the Sheets content wrapper and restores the missing ids", () => {
    expect(
      write.mapResult?.({ content: { spreadsheetId: "s1", updatedRange: "Sheet1!A1" } }, {}),
    ).toEqual({ spreadsheetId: "s1", updatedRange: "Sheet1!A1" });
    expect(sheetsBatch.mapResult?.({ content: { spreadsheetId: "s1", replies: [] } }, {})).toEqual({
      spreadsheetId: "s1",
      replies: [],
    });
    expect(docsBatch.mapResult?.({ replies: [] }, { documentId: "d1" })).toEqual({
      documentId: "d1",
      replies: [],
    });
    expect(slidesBatch.mapResult?.({ replies: [] }, { presentationId: "p1" })).toEqual({
      presentationId: "p1",
      replies: [],
    });
    expect(() => docsBatch.mapResult?.("nope", { documentId: "d1" })).toThrow(/non-object/);
    expect(() => write.mapResult?.([], {})).toThrow(/non-object/);
  });

  it("passes the batch request arrays through unchanged", () => {
    const requests = [{ addSheet: { properties: { title: "Tab" } } }];
    expect(sheetsBatch.mapArgs({ spreadsheetId: "s1", requests })).toEqual({
      spreadsheetId: "s1",
      requests,
    });
    const docsRequests = [{ insertText: { text: "hi", location: { index: 1 } } }];
    expect(docsBatch.mapArgs({ documentId: "d1", requests: docsRequests })).toEqual({
      documentId: "d1",
      requests: docsRequests,
    });
    const slidesRequests = [{ createSlide: {} }];
    expect(slidesBatch.mapArgs({ presentationId: "p1", requests: slidesRequests })).toEqual({
      presentationId: "p1",
      requests: slidesRequests,
    });
  });
});

describe("Workspace write dispatch", () => {
  let mock:
    | Awaited<ReturnType<typeof import("../helpers/mock-google-mcp.js").startMockGoogleMcp>>
    | undefined;
  let pool: import("../../src/bridge/client.js").BridgeClientPool | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await pool?.closeAll();
    await mock?.close();
    pool = undefined;
    mock = undefined;
  });

  it("sends a Docs batch to Google and restores the document id", async () => {
    const { executeBridgedTool } = await import("../../src/bridge/adapter.js");
    const { BridgeClientPool } = await import("../../src/bridge/client.js");
    const { startMockGoogleMcp } = await import("../helpers/mock-google-mcp.js");
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "update_doc",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ replies: [{ insertText: {} }] }) }],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ docs: mock.url });
    const adapter = byLocalName("google_docs_batch_update");
    const requests = [{ insertText: { text: "hi", location: { index: 1 } } }];

    const result = await executeBridgedTool(
      adapter,
      { documentId: "d1", requests, account: "acct" },
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(mock.calls[0]?.name).toBe("update_doc");
    expect(mock.calls[0]?.args).toEqual({ documentId: "d1", requests });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      documentId: "d1",
      replies: [{ insertText: {} }],
    });
  });
});
