// Workspace write adapters: the Sheets value writers, the Docs, Sheets and
// Slides raw batch-update passthroughs, and the granular writer tools that
// build one batchUpdate request through the shared builders in
// `util/workspace-requests.ts`.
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
//
// Measured 2026-12-18 with an unauthenticated `tools/list`: sheetsmcp still
// serves update_spreadsheet, docs update_doc and slides update_presentation as
// request-array passthroughs, and the granular writers send the same REST
// request objects through them.

import {
  addNamedRangeRequest,
  addSheetRequest,
  createImageObjectIdFromReplies,
  createImageRequest,
  createShapeObjectIdFromReplies,
  createSlideObjectIdFromReplies,
  createSlideRequest,
  deleteContentRangeRequest,
  deleteObjectRequest,
  deleteRowsRequest,
  deleteSheetRequest,
  duplicateObjectRequest,
  duplicateSlideObjectIdFromReplies,
  type GridRange,
  insertInlineImageObjectIdFromReplies,
  insertInlineImageRequest,
  insertRowsRequest,
  insertTableRequest,
  insertTextRequest,
  namedRangeFromReplies,
  renameSheetRequest,
  replaceAllTextFromReplies,
  replaceAllTextRequest,
  slideIndexFromPresentation,
  textboxRequests,
  updateSlidesPositionRequest,
} from "../../util/workspace-requests.js";
import type { BridgedToolAdapter } from "../adapter.js";
import { arrayAt, recordFrom } from "./wire-shape.js";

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

function requiredString(args: Args, key: string): string {
  const value = args[key];
  if (typeof value !== "string") throw new Error(`${key} must be a string.`);
  return value;
}

function optionalString(args: Args, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${key} must be a string.`);
  return value;
}

function requiredNumber(args: Args, key: string): number {
  const value = args[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${key} must be a number.`);
  }
  return value;
}

function optionalNumber(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${key} must be a number.`);
  }
  return value;
}

function optionalBoolean(args: Args, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`${key} must be a boolean.`);
  return value;
}

function gridRangeArg(args: Args): GridRange {
  const value = args.range;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("range must be an object with a sheetId.");
  }
  if (typeof (value as { sheetId?: unknown }).sheetId !== "number") {
    throw new Error("range.sheetId must be a number.");
  }
  return value as GridRange;
}

/** The replies array from a Slides batchUpdate result. */
function repliesFrom(raw: unknown, tool: string): unknown[] {
  return arrayAt(raw, "replies", tool);
}

/**
 * Docs `update_doc` wraps the batchUpdate replies in a per-reply envelope:
 * `{replies: [{errors, warnings, api_replies: [...]}]}`. Flatten `api_replies`
 * back into the REST `replies` array; a bare REST reply is kept as-is so a
 * shape change on either side still parses. A non-empty `errors` array on an
 * envelope means the request failed even though the call returned no error.
 */
function docsRepliesFrom(raw: unknown): unknown[] {
  const outer = arrayAt(raw, "replies", "update_doc");
  const flattened: unknown[] = [];
  for (const item of outer) {
    const record = recordFrom(item);
    if (Array.isArray(record.errors) && record.errors.length > 0) {
      throw new Error(
        "Google's update_doc reported a request error inside its reply envelope, so the write " +
          "is unconfirmed and the change may be in effect. Check the document or use --mode rest.",
      );
    }
    if (Array.isArray(record.api_replies)) {
      for (const reply of record.api_replies) flattened.push(reply);
    } else {
      flattened.push(item);
    }
  }
  return flattened;
}

/** A fixed-result Docs write needs at least one reply before claiming success. */
function requireDocsReply(raw: unknown): void {
  const replies = docsRepliesFrom(raw);
  const first = replies[0];
  if (first === undefined || first === null) {
    throw new Error(
      "Google's update_doc returned no reply for this request, so the change is unconfirmed " +
        "and may be in effect. Check the document or use --mode rest.",
    );
  }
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
    localName: "google_sheets_add_sheet",
    domain: "sheets",
    googleTool: "update_spreadsheet",
    readOnly: false,
    // Value-level audit 2026-12-18: the new tab readback matched REST on v1
    // and v1self, and the result is the REST keys plus `status`.
    parity: "additive",
    mapArgs: (args) => ({
      spreadsheetId: args.spreadsheetId,
      requests: [
        addSheetRequest({
          title: requiredString(args, "title"),
          index: optionalNumber(args, "index"),
        }),
      ],
    }),
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_sheets_delete_sheet",
    domain: "sheets",
    googleTool: "update_spreadsheet",
    readOnly: false,
    // Value-level audit 2026-12-18: the result matched the REST tool result
    // keys and values and the tab was gone on v1 and v1self. The REST tool
    // wrapper (src/tools/index.ts google_sheets_delete_sheet) adds
    // `status: "deleted"` and `sheetId` to the service result, and this
    // adapter mirrors that tool result. The call prompted for an
    // approval_choice on both variants, so auto keeps it on REST.
    parity: "exact",
    holdFromAuto: true,
    mapArgs: (args) => ({
      spreadsheetId: args.spreadsheetId,
      requests: [deleteSheetRequest(requiredNumber(args, "sheetId"))],
    }),
    mapResult: (raw, args) => ({
      ...sheetWriteResult(raw),
      status: "deleted",
      sheetId: args.sheetId,
    }),
  },
  {
    localName: "google_sheets_rename_sheet",
    domain: "sheets",
    googleTool: "update_spreadsheet",
    readOnly: false,
    // Value-level audit 2026-12-18: the renamed tab readback matched REST on
    // v1 and v1self, and the result is the REST keys plus `status`.
    parity: "additive",
    mapArgs: (args) => ({
      spreadsheetId: args.spreadsheetId,
      requests: [
        renameSheetRequest(requiredNumber(args, "sheetId"), requiredString(args, "title")),
      ],
    }),
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_sheets_insert_rows",
    domain: "sheets",
    googleTool: "update_spreadsheet",
    readOnly: false,
    // Value-level audit 2026-12-18: the row-count readback matched REST on v1
    // and v1self, and the result is the REST keys plus `status`.
    parity: "additive",
    mapArgs: (args) => ({
      spreadsheetId: args.spreadsheetId,
      requests: [
        insertRowsRequest({
          sheetId: requiredNumber(args, "sheetId"),
          startIndex: requiredNumber(args, "startIndex"),
          numRows: optionalNumber(args, "numRows"),
        }),
      ],
    }),
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_sheets_delete_rows",
    domain: "sheets",
    googleTool: "update_spreadsheet",
    readOnly: false,
    // Value-level audit 2026-12-18: the row-count readback matched REST on v1
    // and v1self, and the result is the REST keys plus `status`. The call
    // prompted for an approval_choice on both variants, so auto keeps it on
    // REST.
    parity: "additive",
    holdFromAuto: true,
    mapArgs: (args) => ({
      spreadsheetId: args.spreadsheetId,
      requests: [
        deleteRowsRequest({
          sheetId: requiredNumber(args, "sheetId"),
          startIndex: requiredNumber(args, "startIndex"),
          numRows: optionalNumber(args, "numRows"),
        }),
      ],
    }),
    mapResult: (raw) => sheetWriteResult(raw),
  },
  {
    localName: "google_sheets_set_named_range",
    domain: "sheets",
    googleTool: "update_spreadsheet",
    readOnly: false,
    // Value-level audit 2026-12-18: result keys and values (apart from the
    // generated namedRangeId) and the named-range readback matched REST on v1
    // and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      spreadsheetId: args.spreadsheetId,
      requests: [addNamedRangeRequest(requiredString(args, "name"), gridRangeArg(args))],
    }),
    mapResult: (raw) =>
      namedRangeFromReplies(
        arrayAt(sheetWriteResult(raw), "replies", "update_spreadsheet"),
        "setNamedRange",
      ),
  },
  {
    localName: "google_docs_batch_update",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    // Audited 2026-12-13 and rechecked 2026-12-18: the document text matches
    // and replies now flatten the MCP `api_replies` envelope, but the result
    // omits `commentUpdateState` and `suggestionResponses` that REST returns.
    parity: "partial",
    mapArgs: (args) => ({ documentId: args.documentId, requests: args.requests }),
    // The upstream response omits the document id the local response carries
    // and wraps each reply in an api_replies envelope; flatten it back.
    mapResult: (raw, args) => ({
      documentId: args.documentId,
      ...requireRecord(raw, "Docs batch update"),
      replies: docsRepliesFrom(raw),
    }),
  },
  {
    localName: "google_docs_insert_text",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    // Value-level audit 2026-12-18: the end-of-document and explicit-index
    // cases matched REST result and text readback on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      documentId: args.documentId,
      requests: [
        insertTextRequest({
          text: requiredString(args, "text"),
          index: optionalNumber(args, "index"),
        }),
      ],
    }),
    mapResult: (raw) => {
      requireDocsReply(raw);
      return { inserted: true };
    },
  },
  {
    localName: "google_docs_replace_text",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    // Value-level audit 2026-12-18: result and text readback matched REST on
    // v1 and v1self after flattening the MCP api_replies reply envelope.
    parity: "exact",
    mapArgs: (args) => ({
      documentId: args.documentId,
      requests: [
        replaceAllTextRequest({
          find: requiredString(args, "find"),
          replace: requiredString(args, "replace"),
          matchCase: optionalBoolean(args, "matchCase"),
        }),
      ],
    }),
    mapResult: (raw) => replaceAllTextFromReplies(docsRepliesFrom(raw)),
  },
  {
    localName: "google_docs_delete_range",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    // Value-level audit 2026-12-18: result and text readback matched REST on
    // v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      documentId: args.documentId,
      requests: [
        deleteContentRangeRequest({
          startIndex: requiredNumber(args, "startIndex"),
          endIndex: requiredNumber(args, "endIndex"),
        }),
      ],
    }),
    mapResult: (raw) => {
      requireDocsReply(raw);
      return { deleted: true };
    },
  },
  {
    localName: "google_docs_insert_table",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    // Value-level audit 2026-12-18: result, table structure and text readback
    // matched REST on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      documentId: args.documentId,
      requests: [
        insertTableRequest({
          rows: requiredNumber(args, "rows"),
          columns: requiredNumber(args, "columns"),
          index: requiredNumber(args, "index"),
        }),
      ],
    }),
    mapResult: (raw) => {
      requireDocsReply(raw);
      return { inserted: true };
    },
  },
  {
    localName: "google_docs_insert_inline_image",
    domain: "docs",
    googleTool: "update_doc",
    readOnly: false,
    // Value-level audit 2026-12-18: result (generated objectId apart) and
    // inline-object readback matched REST on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      documentId: args.documentId,
      requests: [
        insertInlineImageRequest({
          uri: requiredString(args, "uri"),
          index: requiredNumber(args, "index"),
        }),
      ],
    }),
    mapResult: (raw) => ({
      objectId: insertInlineImageObjectIdFromReplies(docsRepliesFrom(raw)),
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
  {
    localName: "google_slides_replace_text",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Value-level audit 2026-12-18: result and deck readback matched REST on
    // v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      presentationId: args.presentationId,
      requests: [
        replaceAllTextRequest({
          find: requiredString(args, "find"),
          replace: requiredString(args, "replace"),
          matchCase: optionalBoolean(args, "matchCase"),
        }),
      ],
    }),
    mapResult: (raw) => replaceAllTextFromReplies(repliesFrom(raw, "update_presentation")),
  },
  {
    localName: "google_slides_add_slide",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Value-level audit 2026-12-18: result (generated objectId apart) and deck
    // readback matched REST on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      presentationId: args.presentationId,
      requests: [createSlideRequest()],
    }),
    mapResult: (raw) => ({
      objectId: createSlideObjectIdFromReplies(repliesFrom(raw, "update_presentation")),
    }),
  },
  {
    localName: "google_slides_delete_slide",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Value-level audit 2026-12-18: result and deck readback matched REST on
    // v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      presentationId: args.presentationId,
      requests: [deleteObjectRequest(requiredString(args, "slideObjectId"))],
    }),
    mapResult: () => ({ deleted: true }),
  },
  {
    localName: "google_slides_duplicate_slide",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Value-level audit 2026-12-18: result (generated objectId apart) and deck
    // readback matched REST on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      presentationId: args.presentationId,
      requests: [duplicateObjectRequest(requiredString(args, "slideObjectId"))],
    }),
    mapResult: (raw) => ({
      objectId: duplicateSlideObjectIdFromReplies(repliesFrom(raw, "update_presentation")),
    }),
  },
  {
    localName: "google_slides_move_slide",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Value-level audit 2026-12-18: the write reply is empty, so the adapter
    // confirms the post-move position with read_presentation like the REST
    // service reads the deck back; result and deck readback matched on v1 and
    // v1self. Google interprets the request's insertionIndex against the
    // arrangement before the move, so the result reports `position`:
    // https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/request#UpdateSlidesPositionRequest
    parity: "exact",
    mapArgs: (args) => ({
      presentationId: args.presentationId,
      requests: [
        updateSlidesPositionRequest(
          requiredString(args, "slideObjectId"),
          requiredNumber(args, "insertionIndex"),
        ),
      ],
    }),
    mapResult: async (_raw, args, context) => {
      // update_presentation returns an empty reply for updateSlidesPosition, so
      // confirm the position with a follow-up read of the deck.
      if (context === undefined) {
        throw new Error("moveSlide needs a follow-up read to confirm the new position.");
      }
      const slideObjectId = requiredString(args, "slideObjectId");
      const deck = await context.callTool("read_presentation", {
        presentationId: requiredString(args, "presentationId"),
      });
      const position = slideIndexFromPresentation(deck, slideObjectId);
      return { slideObjectIds: [slideObjectId], position };
    },
  },
  {
    localName: "google_slides_create_textbox",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Value-level audit 2026-12-18: result (generated objectId apart) and deck
    // readback matched REST on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => {
      const { requests } = textboxRequests({
        pageObjectId: requiredString(args, "pageObjectId"),
        text: optionalString(args, "text"),
        width: optionalNumber(args, "width"),
        height: optionalNumber(args, "height"),
        x: optionalNumber(args, "x"),
        y: optionalNumber(args, "y"),
      });
      return { presentationId: args.presentationId, requests };
    },
    mapResult: (raw) => ({
      objectId: createShapeObjectIdFromReplies(repliesFrom(raw, "update_presentation")),
    }),
  },
  {
    localName: "google_slides_create_image",
    domain: "slides",
    googleTool: "update_presentation",
    readOnly: false,
    // Value-level audit 2026-12-18: result (generated objectId apart) and deck
    // readback matched REST on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({
      presentationId: args.presentationId,
      requests: [
        createImageRequest({
          pageObjectId: requiredString(args, "pageObjectId"),
          url: requiredString(args, "url"),
          width: optionalNumber(args, "width"),
          height: optionalNumber(args, "height"),
          x: optionalNumber(args, "x"),
          y: optionalNumber(args, "y"),
        }),
      ],
    }),
    mapResult: (raw) => ({
      objectId: createImageObjectIdFromReplies(repliesFrom(raw, "update_presentation")),
    }),
  },
];
