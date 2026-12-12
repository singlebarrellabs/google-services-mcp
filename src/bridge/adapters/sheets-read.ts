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
    parity: "partial",
    // The local tool reads values as well as metadata when `range` is given.
    // Google's `get_spreadsheet` returns metadata only, so a range request
    // would look satisfied and return no cells: fail closed instead.
    mapArgs: (args) => {
      if (typeof args.range === "string" && args.range.length > 0) {
        throw new Error(
          "Google's get_spreadsheet returns sheet metadata, not cell values; a range would be ignored. Use google_sheets_read for values, or --mode rest for both in one call.",
        );
      }
      return compact({ spreadsheetId: args.spreadsheetId });
    },
    mapResult: (raw) => spreadsheetContent(raw),
  },
  {
    localName: "google_sheets_read",
    domain: "sheets",
    googleTool: "get_values",
    readOnly: true,
    parity: "exact",
    // get_values returns rows only; COLUMNS would need a transpose.
    supportsArgs: (args) => args.majorDimension !== "COLUMNS",
    // `majorDimension` has no upstream counterpart. ROWS matches Google's
    // default; COLUMNS would be silently reduced, so it is refused.
    mapArgs: (args) => {
      if (args.majorDimension === "COLUMNS") {
        throw new Error(
          "Google's get_values has no majorDimension: it always returns rows. Read COLUMNS via --mode rest, or transpose after reading.",
        );
      }
      return compact({ spreadsheetId: args.spreadsheetId, range: args.range });
    },
    mapResult: (raw) => valuesFrom(raw),
  },
];
