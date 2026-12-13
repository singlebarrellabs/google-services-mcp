import { describe, expect, it } from "vitest";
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
    expect(
      WorkspaceWriteAdapters.every((entry) => !entry.readOnly && entry.parity === "partial"),
    ).toBe(true);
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
