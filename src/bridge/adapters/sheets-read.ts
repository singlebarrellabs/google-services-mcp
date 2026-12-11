// Read-only Sheets adapters.
//
// Measured against the live unauthenticated `tools/list` on 2026-12-11
// (`https://sheetsmcp.googleapis.com/mcp/v1`, 9 tools):
//
//   get_spreadsheet  spreadsheetId (required), includeGridData, fields[],
//                    commentsIncluded, ranges[]
//                    (output: { content: <Sheets API Spreadsheet> })
//   get_values       spreadsheetId (required), range (required)
//                    (output: { range, values })
//
// There is no upstream parameter for the local `majorDimension`.

import type { BridgedToolAdapter } from "../adapter.js";

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function compact(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** get_spreadsheet declares the spreadsheet under `content`; accept a bare one too. */
function spreadsheetContent(raw: unknown): unknown {
  const record = asRecord(raw);
  if (record !== undefined && record.content !== undefined) return record.content;
  return raw;
}

function valuesFrom(raw: unknown): unknown[][] {
  const values = Array.isArray(raw) ? raw : asRecord(raw)?.values;
  if (!Array.isArray(values)) return [];
  return values.map((row) => (Array.isArray(row) ? row : []));
}

export const SheetsReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_sheets_get",
    domain: "sheets",
    googleTool: "get_spreadsheet",
    readOnly: true,
    // The local `range` becomes `ranges: [range]`. Google returns sheet
    // metadata for those ranges; unlike the REST tool it does not also fetch
    // the values, so a caller that needs cells must use google_sheets_read.
    mapArgs: (args) =>
      compact({
        spreadsheetId: args.spreadsheetId,
        ranges: typeof args.range === "string" && args.range.length > 0 ? [args.range] : undefined,
      }),
    mapResult: (raw) => spreadsheetContent(raw),
  },
  {
    localName: "google_sheets_read",
    domain: "sheets",
    googleTool: "get_values",
    readOnly: true,
    // `majorDimension` has no upstream counterpart; the local default (ROWS)
    // matches Google's, and a COLUMNS request would be silently reduced.
    mapArgs: (args) => compact({ spreadsheetId: args.spreadsheetId, range: args.range }),
    mapResult: (raw) => valuesFrom(raw),
  },
];
