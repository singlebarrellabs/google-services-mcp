// Workspace batch-write adapters: the tools that already take API request
// objects, plus the two Sheets value writers.
//
// Measured 2026-12-13 with an authenticated `tools/list`:
//
//   sheets update_values:     spreadsheetId, range, values     (no input option)
//   sheets append_values:     spreadsheetId, range, values     (no input option)
//   sheets update_spreadsheet: spreadsheetId, requests[]       (batchUpdate)
//   docs update_doc:          documentId, requests[]           (batchUpdate)
//   slides update_presentation: presentationId, requests[]     (batchUpdate)
//
// Measured live through the bridge on 2026-12-13: with no option supplied,
// update_values stored the formula `=1+1` as the value 2, indicating
// USER_ENTERED. The local writers default to USER_ENTERED too and
// allow RAW; RAW is refused because the upstream tools expose no option to ask
// for it. The three batch tools pass the caller's request array through
// unchanged.

import type { BridgedToolAdapter } from "../adapter.js";
import { recordFrom } from "./wire-shape.js";

type Args = Record<string, unknown>;

function requireRecord(raw: unknown, tool: string): Args {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(
      `Google's ${tool} returned a non-object result. The upstream shape changed; ` +
        "use --mode rest until the adapter is updated.",
    );
  }
  return recordFrom(raw);
}

/** Sheets wraps its write responses in a `content` object. */
function sheetWriteResult(raw: unknown): Args {
  const record = requireRecord(raw, "Sheets write");
  if (record.content === undefined) return record;
  return requireRecord(record.content, "Sheets write");
}

function valueArgs(args: Args): Args {
  if (args.valueInputOption === "RAW") {
    throw new Error(
      "Google's values tools expose no input option and apply the default interpretation, " +
        "so RAW cannot be honored. Use --mode rest for RAW.",
    );
  }
  return {
    spreadsheetId: args.spreadsheetId,
    range: args.range,
    values: args.values,
  };
}

export const WorkspaceWriteAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_sheets_write",
    domain: "sheets",
    googleTool: "update_values",
    readOnly: false,
    parity: "partial",
    mapArgs: valueArgs,
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_sheets_append",
    domain: "sheets",
    googleTool: "append_values",
    readOnly: false,
    parity: "partial",
    mapArgs: valueArgs,
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_sheets_batch_update",
    domain: "sheets",
    googleTool: "update_spreadsheet",
    readOnly: false,
    // Audited 2026-12-13: the persisted tabs and the added-sheet reply title
    // matched REST, and the result is the REST keys plus `status`.
    parity: "additive",
    mapArgs: (args) => ({ spreadsheetId: args.spreadsheetId, requests: args.requests }),
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_docs_batch_update",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    // Audited 2026-12-13: the document text matches, but the result omits
    // `commentUpdateState` and `suggestionResponses` that REST returns.
    parity: "partial",
    mapArgs: (args) => ({ documentId: args.documentId, requests: args.requests }),
    // The upstream response omits the document id the local response carries.
    mapResult: (raw, args) => ({
      documentId: args.documentId,
      ...requireRecord(raw, "Docs batch update"),
    }),
  },
  {
    localName: "google_slides_batch_update",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Audited 2026-12-13: the slide count matches, but the result omits
    // `commentUpdateState` and `writeControl` that REST returns.
    parity: "partial",
    mapArgs: (args) => ({ presentationId: args.presentationId, requests: args.requests }),
    // The upstream response omits the presentation id the local response carries.
    mapResult: (raw, args) => ({
      presentationId: args.presentationId,
      ...requireRecord(raw, "Slides batch update"),
    }),
  },
];
