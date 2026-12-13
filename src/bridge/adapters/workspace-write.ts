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
// update_values stored the formula `=1+1` as the value 2, so the upstream
// writers apply USER_ENTERED. The local writers default to USER_ENTERED too and
// allow RAW; RAW is refused because the upstream tools expose no option to ask
// for it. The three batch tools pass the caller's request array through
// unchanged.

import type { BridgedToolAdapter } from "../adapter.js";
import { recordFrom } from "./wire-shape.js";

type Args = Record<string, unknown>;

/** Sheets wraps its write responses in a `content` object. */
function sheetWriteResult(raw: unknown): Args {
  const record = recordFrom(raw);
  return record.content === undefined ? record : recordFrom(record.content);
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
    parity: "partial",
    mapArgs: (args) => ({ spreadsheetId: args.spreadsheetId, requests: args.requests }),
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_docs_batch_update",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => ({ documentId: args.documentId, requests: args.requests }),
    // The upstream response omits the document id the local response carries.
    mapResult: (raw, args) => ({ documentId: args.documentId, ...recordFrom(raw) }),
  },
  {
    localName: "google_slides_batch_update",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => ({ presentationId: args.presentationId, requests: args.requests }),
    // The upstream response omits the presentation id the local response carries.
    mapResult: (raw, args) => ({ presentationId: args.presentationId, ...recordFrom(raw) }),
  },
];
