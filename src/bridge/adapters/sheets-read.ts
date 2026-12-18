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
// There is no upstream parameter for the local `majorDimension`; upstream
// always returns rows. Value-level audit 2026-12-17: a ROWS read matched REST
// exactly, and transposing the returned rows (filling a shorter row's missing
// cell with an empty string to keep later values on their row, then trimming
// trailing empty cells from each column) matched REST's COLUMNS result for
// ragged rows with an interior empty cell, a trailing empty cell and leading
// missing cells; a live probe confirmed REST keeps leading empty cells.
// `google_sheets_read` now honors both dimensions and is `exact`; it stays
// held from `auto` as a precaution for the strict surface's form-elicitation
// gate (docs/TOOLS.md), which did not prompt in the 2026-12-17 audit.
// `google_sheets_get` without a range matched REST's metadata document; it
// stays `partial` because the local `range` argument also returns cell values
// and upstream `get_spreadsheet` returns metadata only, so the adapter refuses
// a range.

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

/**
 * Turn rows into columns the way `values.get` does with COLUMNS: a shorter
 * row's missing cell is an empty string so later values keep their row
 * position, then trailing empty cells are trimmed from the column as Sheets
 * trims them from any returned row.
 */
function transposeRows(rows: unknown[][]): unknown[][] {
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const columns: unknown[][] = [];
  for (let column = 0; column < width; column += 1) {
    const values = rows.map((row) => {
      const value = row[column];
      return value === undefined ? "" : value;
    });
    while (values.length > 0 && values[values.length - 1] === "") values.pop();
    columns.push(values);
  }
  return columns;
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
    // Precautionary hold: upstream may ask for form elicitation on files the
    // app cannot open directly (not triggered in the 2026-12-17 audit); keep
    // the tool on REST in auto so those files still work.
    holdFromAuto: true,
    // get_values has no majorDimension and always returns rows; COLUMNS is
    // produced by transposing them locally.
    mapArgs: (args) => compact({ spreadsheetId: args.spreadsheetId, range: args.range }),
    mapResult: (raw, args) => {
      const rows = valuesFrom(raw);
      return args.majorDimension === "COLUMNS" ? transposeRows(rows) : rows;
    },
  },
];
