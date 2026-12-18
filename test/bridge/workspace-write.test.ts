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
const addSheet = byLocalName("google_sheets_add_sheet");
const deleteSheet = byLocalName("google_sheets_delete_sheet");
const renameSheet = byLocalName("google_sheets_rename_sheet");
const insertRows = byLocalName("google_sheets_insert_rows");
const deleteRows = byLocalName("google_sheets_delete_rows");
const setNamedRange = byLocalName("google_sheets_set_named_range");
const docsBatch = byLocalName("google_docs_batch_update");
const docsInsertText = byLocalName("google_docs_insert_text");
const docsReplaceText = byLocalName("google_docs_replace_text");
const docsDeleteRange = byLocalName("google_docs_delete_range");
const docsInsertTable = byLocalName("google_docs_insert_table");
const docsInsertImage = byLocalName("google_docs_insert_inline_image");
const slidesBatch = byLocalName("google_slides_batch_update");
const slidesReplaceText = byLocalName("google_slides_replace_text");
const slidesAddSlide = byLocalName("google_slides_add_slide");
const slidesDeleteSlide = byLocalName("google_slides_delete_slide");
const slidesDuplicateSlide = byLocalName("google_slides_duplicate_slide");
const slidesMoveSlide = byLocalName("google_slides_move_slide");
const slidesCreateTextbox = byLocalName("google_slides_create_textbox");
const slidesCreateImage = byLocalName("google_slides_create_image");

describe("Workspace write adapters", () => {
  it("exports the batch, value and granular writers", () => {
    expect(WorkspaceWriteAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_sheets_write", "update_values"],
      ["google_sheets_append", "append_values"],
      ["google_sheets_batch_update", "update_spreadsheet"],
      ["google_sheets_add_sheet", "update_spreadsheet"],
      ["google_sheets_delete_sheet", "update_spreadsheet"],
      ["google_sheets_rename_sheet", "update_spreadsheet"],
      ["google_sheets_insert_rows", "update_spreadsheet"],
      ["google_sheets_delete_rows", "update_spreadsheet"],
      ["google_sheets_set_named_range", "update_spreadsheet"],
      ["google_docs_batch_update", "update_doc"],
      ["google_docs_insert_text", "update_doc"],
      ["google_docs_replace_text", "update_doc"],
      ["google_docs_delete_range", "update_doc"],
      ["google_docs_insert_table", "update_doc"],
      ["google_docs_insert_inline_image", "update_doc"],
      ["google_slides_batch_update", "update_presentation"],
      ["google_slides_replace_text", "update_presentation"],
      ["google_slides_add_slide", "update_presentation"],
      ["google_slides_delete_slide", "update_presentation"],
      ["google_slides_duplicate_slide", "update_presentation"],
      ["google_slides_move_slide", "update_presentation"],
      ["google_slides_create_textbox", "update_presentation"],
      ["google_slides_create_image", "update_presentation"],
    ]);
    expect(WorkspaceWriteAdapters.every((entry) => !entry.readOnly)).toBe(true);
    // The value writers cannot honor RAW; the Docs and Slides batch tools omit
    // result keys. The audited granular writers are additive or exact.
    for (const name of [
      "google_sheets_write",
      "google_sheets_append",
      "google_docs_batch_update",
      "google_slides_batch_update",
    ]) {
      expect(byLocalName(name).parity, name).toBe("partial");
    }
    for (const name of [
      "google_sheets_batch_update",
      "google_sheets_add_sheet",
      "google_sheets_rename_sheet",
      "google_sheets_insert_rows",
      "google_sheets_delete_rows",
    ]) {
      expect(byLocalName(name).parity, name).toBe("additive");
    }
    for (const name of [
      "google_sheets_delete_sheet",
      "google_sheets_set_named_range",
      "google_docs_insert_text",
      "google_docs_replace_text",
      "google_docs_delete_range",
      "google_docs_insert_table",
      "google_docs_insert_inline_image",
      "google_slides_replace_text",
      "google_slides_add_slide",
      "google_slides_delete_slide",
      "google_slides_duplicate_slide",
      "google_slides_move_slide",
      "google_slides_create_textbox",
      "google_slides_create_image",
    ]) {
      expect(byLocalName(name).parity, name).toBe("exact");
    }
    // The two Sheets deletes prompt for an approval_choice on both variants.
    expect(byLocalName("google_sheets_delete_sheet").holdFromAuto).toBe(true);
    expect(byLocalName("google_sheets_delete_rows").holdFromAuto).toBe(true);
    expect(byLocalName("google_sheets_batch_update").holdFromAuto).toBeUndefined();
    expect(byLocalName("google_sheets_add_sheet").holdFromAuto).toBeUndefined();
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
    expect(
      docsBatch.mapResult?.(
        {
          replies: [
            {
              errors: [],
              warnings: [],
              api_replies: [{ insertText: {} }, { replaceAllText: { occurrencesChanged: 1 } }],
            },
          ],
          writeControl: { requiredRevisionId: "r1" },
        },
        { documentId: "d1" },
      ),
    ).toEqual({
      documentId: "d1",
      replies: [{ insertText: {} }, { replaceAllText: { occurrencesChanged: 1 } }],
      writeControl: { requiredRevisionId: "r1" },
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

  it("builds granular Sheets batch requests", () => {
    expect(addSheet.mapArgs({ spreadsheetId: "s1", title: "Tab", index: 2 })).toEqual({
      spreadsheetId: "s1",
      requests: [{ addSheet: { properties: { title: "Tab", index: 2 } } }],
    });
    expect(addSheet.mapArgs({ spreadsheetId: "s1", title: "Tab" })).toEqual({
      spreadsheetId: "s1",
      requests: [{ addSheet: { properties: { title: "Tab" } } }],
    });
    expect(deleteSheet.mapArgs({ spreadsheetId: "s1", sheetId: 7 })).toEqual({
      spreadsheetId: "s1",
      requests: [{ deleteSheet: { sheetId: 7 } }],
    });
    expect(renameSheet.mapArgs({ spreadsheetId: "s1", sheetId: 7, title: "New" })).toEqual({
      spreadsheetId: "s1",
      requests: [
        {
          updateSheetProperties: {
            properties: { sheetId: 7, title: "New" },
            fields: "title",
          },
        },
      ],
    });
    expect(insertRows.mapArgs({ spreadsheetId: "s1", sheetId: 7, startIndex: 2 })).toEqual({
      spreadsheetId: "s1",
      requests: [
        {
          insertDimension: {
            range: { sheetId: 7, dimension: "ROWS", startIndex: 2, endIndex: 3 },
          },
        },
      ],
    });
    expect(
      insertRows.mapArgs({ spreadsheetId: "s1", sheetId: 7, startIndex: 2, numRows: 3 }),
    ).toEqual({
      spreadsheetId: "s1",
      requests: [
        {
          insertDimension: {
            range: { sheetId: 7, dimension: "ROWS", startIndex: 2, endIndex: 5 },
          },
        },
      ],
    });
    expect(
      deleteRows.mapArgs({ spreadsheetId: "s1", sheetId: 7, startIndex: 1, numRows: 2 }),
    ).toEqual({
      spreadsheetId: "s1",
      requests: [
        {
          deleteDimension: {
            range: { sheetId: 7, dimension: "ROWS", startIndex: 1, endIndex: 3 },
          },
        },
      ],
    });
    expect(() =>
      insertRows.mapArgs({ spreadsheetId: "s1", sheetId: 7, startIndex: 2, numRows: 0 }),
    ).toThrow(/numRows/);
    expect(() => deleteRows.mapArgs({ spreadsheetId: "s1", sheetId: 7, startIndex: -1 })).toThrow(
      /startIndex/,
    );
    expect(
      setNamedRange.mapArgs({
        spreadsheetId: "s1",
        name: "Total",
        range: { sheetId: 7, startRowIndex: 0, endRowIndex: 1 },
      }),
    ).toEqual({
      spreadsheetId: "s1",
      requests: [
        {
          addNamedRange: {
            namedRange: {
              name: "Total",
              range: { sheetId: 7, startRowIndex: 0, endRowIndex: 1 },
            },
          },
        },
      ],
    });
    expect(() => setNamedRange.mapArgs({ spreadsheetId: "s1", name: "Total", range: {} })).toThrow(
      /range.sheetId/,
    );
  });

  it("extracts granular Sheets results, including the deleted status", () => {
    // The REST google_sheets_delete_sheet tool wrapper (src/tools/index.ts)
    // returns `{status: "deleted", sheetId, ...serviceResult}`, so the adapted
    // result must carry the same keys and values as that tool result.
    const serviceResult = { spreadsheetId: "s1", replies: [{}] };
    expect(deleteSheet.mapResult?.({ content: serviceResult }, { sheetId: 7 })).toEqual({
      status: "deleted",
      sheetId: 7,
      ...serviceResult,
    });
    expect(
      setNamedRange.mapResult?.(
        {
          content: {
            replies: [{ addNamedRange: { namedRange: { namedRangeId: "nr1", name: "Total" } } }],
          },
        },
        {},
      ),
    ).toEqual({ namedRangeId: "nr1", name: "Total" });
    expect(() => setNamedRange.mapResult?.({ content: {} }, {})).toThrow(/no reply/);
    expect(() =>
      setNamedRange.mapResult?.({ content: { replies: [{ addNamedRange: {} }] } }, {}),
    ).toThrow(/named range id/);
  });

  it("builds granular Docs requests and extracts their replies", () => {
    expect(docsInsertText.mapArgs({ documentId: "d1", text: "hi" })).toEqual({
      documentId: "d1",
      requests: [{ insertText: { endOfSegmentLocation: {}, text: "hi" } }],
    });
    expect(docsInsertText.mapArgs({ documentId: "d1", text: "hi", index: 3 })).toEqual({
      documentId: "d1",
      requests: [{ insertText: { location: { index: 3 }, text: "hi" } }],
    });
    expect(() => docsInsertText.mapArgs({ documentId: "d1", text: "hi", index: 0 })).toThrow(
      /1-based index/,
    );
    expect(docsReplaceText.mapArgs({ documentId: "d1", find: "{{a}}", replace: "x" })).toEqual({
      documentId: "d1",
      requests: [
        {
          replaceAllText: {
            containsText: { text: "{{a}}", matchCase: true },
            replaceText: "x",
          },
        },
      ],
    });
    expect(
      docsReplaceText.mapArgs({
        documentId: "d1",
        find: "a",
        replace: "b",
        matchCase: false,
      }),
    ).toEqual({
      documentId: "d1",
      requests: [
        {
          replaceAllText: {
            containsText: { text: "a", matchCase: false },
            replaceText: "b",
          },
        },
      ],
    });
    expect(docsDeleteRange.mapArgs({ documentId: "d1", startIndex: 1, endIndex: 3 })).toEqual({
      documentId: "d1",
      requests: [{ deleteContentRange: { range: { startIndex: 1, endIndex: 3 } } }],
    });
    expect(() => docsDeleteRange.mapArgs({ documentId: "d1", startIndex: 3, endIndex: 3 })).toThrow(
      /endIndex/,
    );
    expect(docsInsertTable.mapArgs({ documentId: "d1", rows: 2, columns: 3, index: 1 })).toEqual({
      documentId: "d1",
      requests: [{ insertTable: { rows: 2, columns: 3, location: { index: 1 } } }],
    });
    expect(
      docsInsertImage.mapArgs({ documentId: "d1", uri: "https://example.invalid/a.png", index: 2 }),
    ).toEqual({
      documentId: "d1",
      requests: [
        {
          insertInlineImage: { uri: "https://example.invalid/a.png", location: { index: 2 } },
        },
      ],
    });
    expect(docsInsertText.mapResult?.({ replies: [{}] }, {})).toEqual({ inserted: true });
    expect(
      docsInsertText.mapResult?.(
        { replies: [{ errors: [], warnings: [], api_replies: [{}] }] },
        {},
      ),
    ).toEqual({ inserted: true });
    expect(docsDeleteRange.mapResult?.({ replies: [{}] }, {})).toEqual({ deleted: true });
    expect(
      docsInsertTable.mapResult?.(
        { replies: [{ errors: [], warnings: [], api_replies: [{}] }] },
        {},
      ),
    ).toEqual({ inserted: true });
    expect(() => docsInsertText.mapResult?.({}, {})).toThrow(/no reply/);
    expect(() =>
      docsInsertText.mapResult?.(
        {
          replies: [
            {
              errors: [{ message: "invalid range" }],
              warnings: [],
              api_replies: [{ insertText: {} }],
            },
          ],
        },
        {},
      ),
    ).toThrow(/may be in effect/);
    expect(() =>
      docsDeleteRange.mapResult?.({ replies: [{ errors: [], warnings: [], api_replies: [] }] }, {}),
    ).toThrow(/no reply/);
    expect(() =>
      docsReplaceText.mapResult?.(
        { replies: [{ errors: [{ message: "bad range" }], warnings: [], api_replies: [] }] },
        {},
      ),
    ).toThrow(/may be in effect/);
    expect(
      docsReplaceText.mapResult?.({ replies: [{ replaceAllText: { occurrencesChanged: 2 } }] }, {}),
    ).toEqual({ occurrencesChanged: 2 });
    expect(
      docsReplaceText.mapResult?.(
        {
          replies: [
            {
              errors: [],
              warnings: [],
              api_replies: [{ replaceAllText: { occurrencesChanged: 2 } }],
            },
          ],
        },
        {},
      ),
    ).toEqual({ occurrencesChanged: 2 });
    expect(() => docsReplaceText.mapResult?.({}, {})).toThrow(/no reply/);
    expect(
      docsInsertImage.mapResult?.({ replies: [{ insertInlineImage: { objectId: "img1" } }] }, {}),
    ).toEqual({ objectId: "img1" });
    expect(
      docsInsertImage.mapResult?.(
        {
          replies: [
            {
              errors: [],
              warnings: [],
              api_replies: [{ insertInlineImage: { objectId: "img2" } }],
            },
          ],
        },
        {},
      ),
    ).toEqual({ objectId: "img2" });
    expect(() => docsInsertImage.mapResult?.({ replies: [{}] }, {})).toThrow(/object id/);
  });

  it("builds granular Slides requests and extracts their replies", async () => {
    expect(slidesReplaceText.mapArgs({ presentationId: "p1", find: "a", replace: "b" })).toEqual({
      presentationId: "p1",
      requests: [
        {
          replaceAllText: {
            containsText: { text: "a", matchCase: true },
            replaceText: "b",
          },
        },
      ],
    });
    expect(slidesAddSlide.mapArgs({ presentationId: "p1" })).toEqual({
      presentationId: "p1",
      requests: [{ createSlide: { slideLayoutReference: { predefinedLayout: "BLANK" } } }],
    });
    expect(slidesDeleteSlide.mapArgs({ presentationId: "p1", slideObjectId: "s1" })).toEqual({
      presentationId: "p1",
      requests: [{ deleteObject: { objectId: "s1" } }],
    });
    expect(slidesDuplicateSlide.mapArgs({ presentationId: "p1", slideObjectId: "s1" })).toEqual({
      presentationId: "p1",
      requests: [{ duplicateObject: { objectId: "s1" } }],
    });
    expect(
      slidesMoveSlide.mapArgs({
        presentationId: "p1",
        slideObjectId: "s1",
        insertionIndex: 2,
      }),
    ).toEqual({
      presentationId: "p1",
      requests: [{ updateSlidesPosition: { slideObjectIds: ["s1"], insertionIndex: 2 } }],
    });
    const textbox = slidesCreateTextbox.mapArgs({
      presentationId: "p1",
      pageObjectId: "pg1",
      text: "Hello",
      width: 10,
      height: 20,
      x: 1,
      y: 2,
    }) as { presentationId: string; requests: unknown[] };
    expect(textbox.presentationId).toBe("p1");
    expect(textbox.requests).toHaveLength(2);
    expect(textbox.requests[0]).toMatchObject({
      createShape: {
        objectId: expect.stringMatching(/^tb_/),
        shapeType: "TEXT_BOX",
        elementProperties: {
          pageObjectId: "pg1",
          size: {
            width: { magnitude: 127000, unit: "EMU" },
            height: { magnitude: 254000, unit: "EMU" },
          },
          transform: { translateX: 12700, translateY: 25400, unit: "EMU" },
        },
      },
    });
    expect(textbox.requests[1]).toMatchObject({
      insertText: { insertionIndex: 0, text: "Hello" },
    });
    expect(slidesCreateTextbox.mapArgs({ presentationId: "p1", pageObjectId: "pg1" })).toEqual({
      presentationId: "p1",
      requests: [
        {
          createShape: expect.objectContaining({
            shapeType: "TEXT_BOX",
            elementProperties: expect.objectContaining({ pageObjectId: "pg1" }),
          }),
        },
      ],
    });
    expect(
      slidesCreateImage.mapArgs({
        presentationId: "p1",
        pageObjectId: "pg1",
        url: "https://example.invalid/a.png",
      }),
    ).toEqual({
      presentationId: "p1",
      requests: [
        {
          createImage: {
            url: "https://example.invalid/a.png",
            elementProperties: {
              pageObjectId: "pg1",
              size: {
                width: { magnitude: 2540000, unit: "EMU" },
                height: { magnitude: 1905000, unit: "EMU" },
              },
              transform: { scaleX: 1, scaleY: 1, translateX: 0, translateY: 0, unit: "EMU" },
            },
          },
        },
      ],
    });
    expect(slidesDeleteSlide.mapResult?.({}, {})).toEqual({ deleted: true });
    expect(
      slidesReplaceText.mapResult?.(
        { replies: [{ replaceAllText: { occurrencesChanged: 1 } }] },
        {},
      ),
    ).toEqual({ occurrencesChanged: 1 });
    expect(
      slidesAddSlide.mapResult?.({ replies: [{ createSlide: { objectId: "sl1" } }] }, {}),
    ).toEqual({ objectId: "sl1" });
    expect(
      slidesDuplicateSlide.mapResult?.({ replies: [{ duplicateObject: { objectId: "sl2" } }] }, {}),
    ).toEqual({ objectId: "sl2" });
    await expect(
      slidesMoveSlide.beforeWrite?.(
        { presentationId: "p1", slideObjectId: "missing" },
        {
          callTool: async () => ({
            content: { slides: [{ objectId: "s1" }] },
          }),
        },
      ),
    ).rejects.toThrow(/not in the presentation; no change was sent/);
    const moveCalls: string[] = [];
    expect(
      await slidesMoveSlide.mapResult?.(
        { replies: [{}] },
        { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0 },
        {
          callTool: async (tool) => {
            moveCalls.push(tool);
            return {
              content: { slides: [{ objectId: "s2" }, { objectId: "s1" }] },
            };
          },
        },
        1,
      ),
    ).toEqual({ slideObjectIds: ["s2"], position: 0 });
    expect(moveCalls).toEqual(["read_presentation"]);
    await expect(
      slidesMoveSlide.mapResult?.(
        { replies: [{}] },
        { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0 },
        {
          callTool: async () => ({
            content: { slides: [{ objectId: "s1" }, { objectId: "s2" }] },
          }),
        },
        1,
      ),
    ).rejects.toThrow(/unconfirmed/);
    expect(
      await slidesMoveSlide.mapResult?.(
        { replies: [{}] },
        { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0 },
        {
          callTool: async () => {
            throw new Error("readback failed");
          },
        },
        1,
      ),
    ).toEqual({
      slideObjectIds: ["s2"],
      position: null,
      warning: expect.stringMatching(/may be in effect/),
    });
    expect(
      slidesCreateTextbox.mapResult?.({ replies: [{ createShape: { objectId: "tb1" } }] }, {}),
    ).toEqual({ objectId: "tb1" });
    expect(
      slidesCreateImage.mapResult?.({ replies: [{ createImage: { objectId: "im1" } }] }, {}),
    ).toEqual({ objectId: "im1" });
    expect(() => slidesAddSlide.mapResult?.({}, {})).toThrow(/no reply/);
    await expect(
      slidesMoveSlide.mapResult?.(
        { replies: [{}] },
        { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0 },
        { callTool: async () => ({ content: { slides: [{ objectId: "s1" }] } }) },
        1,
      ),
    ).rejects.toThrow(/unconfirmed/);
    expect(
      await slidesMoveSlide.mapResult?.(
        { replies: [{}] },
        { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0 },
        undefined,
      ),
    ).toEqual({
      slideObjectIds: ["s2"],
      position: null,
      warning: expect.stringMatching(/may be in effect/),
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

  it("sends a granular Sheets write through update_spreadsheet and unwraps content", async () => {
    const { executeBridgedTool } = await import("../../src/bridge/adapter.js");
    const { BridgeClientPool } = await import("../../src/bridge/client.js");
    const { startMockGoogleMcp } = await import("../helpers/mock-google-mcp.js");
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "update_spreadsheet",
          handler: () => ({
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  content: {
                    spreadsheetId: "s1",
                    replies: [{ addSheet: { properties: { sheetId: 9 } } }],
                  },
                }),
              },
            ],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ sheets: mock.url });

    const result = await executeBridgedTool(
      addSheet,
      { spreadsheetId: "s1", title: "Tab", account: "acct" },
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(mock.calls[0]?.name).toBe("update_spreadsheet");
    expect(mock.calls[0]?.args).toEqual({
      spreadsheetId: "s1",
      requests: [{ addSheet: { properties: { title: "Tab" } } }],
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      spreadsheetId: "s1",
      replies: [{ addSheet: { properties: { sheetId: 9 } } }],
    });
  });

  it("reads the pre-move deck, moves, and confirms the position on the same endpoint", async () => {
    const { executeBridgedTool } = await import("../../src/bridge/adapter.js");
    const { BridgeClientPool } = await import("../../src/bridge/client.js");
    const { startMockGoogleMcp } = await import("../helpers/mock-google-mcp.js");
    let reads = 0;
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "update_presentation",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ replies: [{}] }) }],
          }),
        },
        {
          name: "read_presentation",
          handler: () => {
            reads += 1;
            const slides =
              reads === 1
                ? [{ objectId: "s1" }, { objectId: "s2" }]
                : [{ objectId: "s2" }, { objectId: "s1" }];
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({ content: { slides } }),
                },
              ],
            };
          },
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ slides: mock.url });

    const result = await executeBridgedTool(
      slidesMoveSlide,
      { presentationId: "p1", slideObjectId: "s2", insertionIndex: 0, account: "acct" },
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(mock.calls.map((call) => call.name)).toEqual([
      "read_presentation",
      "update_presentation",
      "read_presentation",
    ]);
    expect(mock.calls[0]?.args).toEqual({ presentationId: "p1" });
    expect(mock.calls[2]?.args).toEqual({ presentationId: "p1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      slideObjectIds: ["s2"],
      position: 0,
    });
  });

  it("refuses follow-up calls outside the read-tool allowlist", async () => {
    const { executeBridgedTool } = await import("../../src/bridge/adapter.js");
    const { BridgeClientPool } = await import("../../src/bridge/client.js");
    const { startMockGoogleMcp } = await import("../helpers/mock-google-mcp.js");
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "update_presentation",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ replies: [{}] }) }],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ slides: mock.url });
    const rogue: BridgedToolAdapter = {
      localName: "google_slides_move_slide",
      domain: "slides",
      googleTool: "update_presentation",
      readOnly: false,
      parity: "partial",
      mapArgs: () => ({}),
      mapResult: async (_raw, _args, context) => {
        await context?.callTool("update_presentation" as never, {});
        return {};
      },
    };

    const result = await executeBridgedTool(
      rogue,
      { account: "acct" },
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(mock.calls.map((call) => call.name)).toEqual(["update_presentation"]);
    expect(result.content[0]?.text).toMatch(/limited to read tools/);
  });
});
