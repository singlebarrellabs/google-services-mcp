// Request builders and reply extractors shared by the REST services and the
// bridge adapters. Both backends send the same batchUpdate request bodies and
// read replies the same way.

import type { docs_v1, sheets_v4, slides_v1 } from "googleapis";
import { requireObjectId, requireReply } from "./replies.js";

// ---- Sheets ---------------------------------------------------------------

export interface AddSheetRequestArgs {
  title: string;
  index?: number;
}

export function addSheetRequest({ title, index }: AddSheetRequestArgs): sheets_v4.Schema$Request {
  const properties: sheets_v4.Schema$SheetProperties = { title };
  if (index !== undefined) properties.index = index;
  return { addSheet: { properties } };
}

export function deleteSheetRequest(sheetId: number): sheets_v4.Schema$Request {
  return { deleteSheet: { sheetId } };
}

export function renameSheetRequest(sheetId: number, title: string): sheets_v4.Schema$Request {
  return {
    updateSheetProperties: {
      properties: { sheetId, title },
      fields: "title",
    },
  };
}

export interface RowRangeArgs {
  sheetId: number;
  startIndex: number;
  numRows?: number;
}

/** A row range must describe at least one real row at a real index. */
export function assertRowRange({ startIndex, numRows = 1 }: RowRangeArgs): void {
  if (!Number.isInteger(startIndex) || startIndex < 0) {
    throw new Error(`startIndex must be a non-negative integer, got ${startIndex}.`);
  }
  if (!Number.isInteger(numRows) || numRows < 1) {
    throw new Error(`numRows must be at least 1, got ${numRows}.`);
  }
}

export function insertRowsRequest(args: RowRangeArgs): sheets_v4.Schema$Request {
  assertRowRange(args);
  const { sheetId, startIndex, numRows = 1 } = args;
  return {
    insertDimension: {
      range: {
        sheetId,
        dimension: "ROWS",
        startIndex,
        endIndex: startIndex + numRows,
      },
    },
  };
}

export function deleteRowsRequest(args: RowRangeArgs): sheets_v4.Schema$Request {
  assertRowRange(args);
  const { sheetId, startIndex, numRows = 1 } = args;
  return {
    deleteDimension: {
      range: {
        sheetId,
        dimension: "ROWS",
        startIndex,
        endIndex: startIndex + numRows,
      },
    },
  };
}

export interface GridRange {
  sheetId: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
}

export interface NamedRangeInfo {
  namedRangeId?: string;
  name?: string;
  range?: GridRange;
}

export function addNamedRangeRequest(name: string, range: GridRange): sheets_v4.Schema$Request {
  return { addNamedRange: { namedRange: { name, range } } };
}

export function namedRangeFromReplies(
  replies: unknown[] | null | undefined,
  request: string,
): NamedRangeInfo {
  const reply = requireReply(replies, request) as {
    addNamedRange?: { namedRange?: NamedRangeInfo };
  };
  const namedRange = reply.addNamedRange?.namedRange;
  if (!namedRange?.namedRangeId) {
    throw new Error(
      `${request}: the API returned no named range id, so the named range may be in effect ` +
        "but its id is unconfirmed. Check the sheet before retrying.",
    );
  }
  return namedRange;
}

// ---- Docs and Slides text replacement -------------------------------------

export interface ReplaceAllTextRequestArgs {
  find: string;
  replace: string;
  matchCase?: boolean;
}

/** The same replaceAllText request body Docs and Slides both accept. */
export function replaceAllTextRequest({
  find,
  replace,
  matchCase = true,
}: ReplaceAllTextRequestArgs): {
  replaceAllText: { containsText: { text: string; matchCase: boolean }; replaceText: string };
} {
  return {
    replaceAllText: { containsText: { text: find, matchCase }, replaceText: replace },
  };
}

export function replaceAllTextFromReplies(
  replies: unknown[] | null | undefined,
): docs_v1.Schema$ReplaceAllTextResponse {
  const reply = requireReply(replies, "replaceAllText");
  const result = (reply as { replaceAllText?: docs_v1.Schema$ReplaceAllTextResponse })
    .replaceAllText;
  if (!result) {
    throw new Error(
      "replaceAllText: the API returned no replacement result, so the change may be in effect " +
        "but the replacement count is unconfirmed. Check the document before retrying.",
    );
  }
  return result;
}

// ---- Docs -----------------------------------------------------------------

/**
 * Google Docs indices are 1-based UTF-16 offsets: the body's first character
 * is index 1, and index 0 is not a valid insertion or deletion point. A
 * caller who assumes 0-based positions lands one character early, so refuse
 * the value instead of silently writing in the wrong place.
 */
function assertDocIndex(index: number, field: string): void {
  if (!Number.isInteger(index) || index < 1) {
    throw new Error(
      `${field} must be a 1-based index of at least 1 (Google Docs counts from 1, not 0), got ${index}.`,
    );
  }
}

export interface InsertTextRequestArgs {
  text: string;
  /** Optional 1-based character index to insert at. Defaults to end of document. */
  index?: number;
}

export function insertTextRequest({ text, index }: InsertTextRequestArgs): docs_v1.Schema$Request {
  if (index !== undefined) {
    assertDocIndex(index, "index");
    return { insertText: { location: { index }, text } };
  }
  return { insertText: { endOfSegmentLocation: {}, text } };
}

export interface DeleteRangeRequestArgs {
  /** 1-based start index (inclusive). */
  startIndex: number;
  /** 1-based end index (exclusive). */
  endIndex: number;
}

export function deleteContentRangeRequest({
  startIndex,
  endIndex,
}: DeleteRangeRequestArgs): docs_v1.Schema$Request {
  assertDocIndex(startIndex, "startIndex");
  if (!Number.isInteger(endIndex) || endIndex <= startIndex) {
    throw new Error(`endIndex must be a whole number greater than startIndex, got ${endIndex}.`);
  }
  return { deleteContentRange: { range: { startIndex, endIndex } } };
}

export interface InsertTableRequestArgs {
  rows: number;
  columns: number;
  /** 1-based index where the table is inserted (a newline is added before it). */
  index: number;
}

export function insertTableRequest({
  rows,
  columns,
  index,
}: InsertTableRequestArgs): docs_v1.Schema$Request {
  assertDocIndex(index, "index");
  return { insertTable: { rows, columns, location: { index } } };
}

export interface InsertInlineImageRequestArgs {
  /**
   * Publicly accessible PNG, JPEG or GIF image URI, less than 50 MB and at
   * most 25 megapixels, per the Docs API InsertInlineImageRequest reference:
   * https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/request#InsertInlineImageRequest
   */
  uri: string;
  /** 1-based index inside an existing paragraph. */
  index: number;
}

export function insertInlineImageRequest({
  uri,
  index,
}: InsertInlineImageRequestArgs): docs_v1.Schema$Request {
  assertDocIndex(index, "index");
  return { insertInlineImage: { uri, location: { index } } };
}

export function insertInlineImageObjectIdFromReplies(
  replies: unknown[] | null | undefined,
): string {
  const reply = requireReply(replies, "insertInlineImage") as {
    insertInlineImage?: { objectId?: string | null };
  };
  return requireObjectId(reply.insertInlineImage?.objectId, "insertInlineImage");
}

// ---- Slides ---------------------------------------------------------------

export function createSlideRequest(): slides_v1.Schema$Request {
  return { createSlide: { slideLayoutReference: { predefinedLayout: "BLANK" } } };
}

export function deleteObjectRequest(objectId: string): slides_v1.Schema$Request {
  return { deleteObject: { objectId } };
}

export function duplicateObjectRequest(objectId: string): slides_v1.Schema$Request {
  return { duplicateObject: { objectId } };
}

/** Request to move one slide; see `expectedSlidePosition` for the index mapping. */
export function updateSlidesPositionRequest(
  slideObjectId: string,
  insertionIndex: number,
): slides_v1.Schema$Request {
  return {
    updateSlidesPosition: { slideObjectIds: [slideObjectId], insertionIndex },
  };
}

export function createSlideObjectIdFromReplies(replies: unknown[] | null | undefined): string {
  const reply = requireReply(replies, "createSlide") as {
    createSlide?: slides_v1.Schema$CreateSlideResponse;
  };
  return requireObjectId(reply.createSlide?.objectId, "createSlide");
}

export function duplicateSlideObjectIdFromReplies(replies: unknown[] | null | undefined): string {
  const reply = requireReply(replies, "duplicateSlide") as {
    duplicateObject?: { objectId?: string | null };
  };
  return requireObjectId(reply.duplicateObject?.objectId, "duplicateSlide");
}

function findSlideIndex(raw: unknown, slideObjectId: string): number {
  const record =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const resource = record.content !== undefined ? record.content : raw;
  const resourceRecord =
    resource !== null && typeof resource === "object" && !Array.isArray(resource)
      ? (resource as Record<string, unknown>)
      : {};
  const slides = Array.isArray(resourceRecord.slides) ? resourceRecord.slides : [];
  return slides.findIndex(
    (slide) =>
      slide !== null &&
      typeof slide === "object" &&
      (slide as Record<string, unknown>).objectId === slideObjectId,
  );
}

/**
 * Index of a slide in a pre-move presentation read. Throws before any write is
 * sent when the slide is absent, so the message does not imply a move happened.
 * Accepts the bare REST Presentation and the MCP `content` envelope.
 */
export function preMoveSlideIndex(raw: unknown, slideObjectId: string): number {
  const index = findSlideIndex(raw, slideObjectId);
  if (index === -1) {
    throw new Error(
      `moveSlide: slide ${slideObjectId} is not in the presentation; no change was sent.`,
    );
  }
  return index;
}

/**
 * Index of a slide in a post-move presentation read. Slides batchUpdate returns
 * an empty reply for updateSlidesPosition, so both backends confirm the move by
 * reading the deck before and after the write. Accepts the bare REST
 * Presentation and the MCP `content` envelope.
 */
export function slideIndexFromPresentation(raw: unknown, slideObjectId: string): number {
  const index = findSlideIndex(raw, slideObjectId);
  if (index === -1) {
    throw new Error(
      "moveSlide: the presentation did not return the moved slide after the update, so the " +
        "slide may have moved and the new position is unconfirmed. Read the deck before retrying.",
    );
  }
  return index;
}

export interface SlideMoveResult {
  slideObjectIds: string[];
  position: number | null;
  warning?: string;
}

/**
 * Expected post-move index for one slide: the request's `insertionIndex`
 * indexes the pre-move arrangement (docs/TOOLS.md, `google_slides_move_slide`),
 * so it shifts by one when it is after the slide's current index.
 */
export function expectedSlidePosition(preMoveIndex: number, insertionIndex: number): number {
  return insertionIndex <= preMoveIndex ? insertionIndex : insertionIndex - 1;
}

/** Result for a move whose position could not be confirmed after Google accepted it. */
export function unconfirmedSlideMove(
  slideObjectId: string,
  reason = "the deck readback failed",
): SlideMoveResult {
  return {
    slideObjectIds: [slideObjectId],
    position: null,
    warning:
      `Google accepted the move but ${reason}. The move may be in effect; check the deck ` +
      "before retrying.",
  };
}

/**
 * Confirm a single-slide move against the post-move deck. Throws when the
 * slide is missing or landed at an index other than the expected one.
 */
export function confirmedSlideMove(
  slideObjectId: string,
  preMoveIndex: number,
  insertionIndex: number,
  postDeck: unknown,
): SlideMoveResult {
  const position = slideIndexFromPresentation(postDeck, slideObjectId);
  const expected = expectedSlidePosition(preMoveIndex, insertionIndex);
  if (position !== expected) {
    throw new Error(
      `moveSlide: the deck readback shows the slide at index ${position}, not the expected ` +
        `index ${expected}, so the move is unconfirmed and the slide may have moved. ` +
        "Check the deck before retrying.",
    );
  }
  return { slideObjectIds: [slideObjectId], position };
}

export function createShapeObjectIdFromReplies(
  replies: unknown[] | null | undefined,
  fallbackObjectId?: string,
): string {
  const reply = requireReply(replies, "createTextbox") as {
    createShape?: { objectId?: string | null };
  };
  return requireObjectId(reply.createShape?.objectId ?? fallbackObjectId, "createTextbox");
}

export function createImageObjectIdFromReplies(replies: unknown[] | null | undefined): string {
  const reply = requireReply(replies, "createImage") as {
    createImage?: { objectId?: string | null };
  };
  return requireObjectId(reply.createImage?.objectId, "createImage");
}

const EMU_PER_POINT = 12700;

export interface CreateTextboxRequestArgs {
  pageObjectId: string;
  text?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
}

/** A text box request pair and the generated object id the service falls back to. */
export function textboxRequests({
  pageObjectId,
  text,
  width = 100,
  height = 50,
  x = 0,
  y = 0,
}: CreateTextboxRequestArgs): { objectId: string; requests: slides_v1.Schema$Request[] } {
  const objectId = `tb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const requests: slides_v1.Schema$Request[] = [
    {
      createShape: {
        objectId,
        shapeType: "TEXT_BOX" as const,
        elementProperties: {
          pageObjectId,
          size: {
            width: { magnitude: width * EMU_PER_POINT, unit: "EMU" as const },
            height: { magnitude: height * EMU_PER_POINT, unit: "EMU" as const },
          },
          transform: {
            scaleX: 1,
            scaleY: 1,
            translateX: x * EMU_PER_POINT,
            translateY: y * EMU_PER_POINT,
            unit: "EMU" as const,
          },
        },
      },
    },
  ];
  if (text) {
    requests.push({ insertText: { objectId, insertionIndex: 0, text } });
  }
  return { objectId, requests };
}

export interface CreateImageRequestArgs {
  pageObjectId: string;
  url: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
}

export function createImageRequest({
  pageObjectId,
  url,
  width = 200,
  height = 150,
  x = 0,
  y = 0,
}: CreateImageRequestArgs): slides_v1.Schema$Request {
  return {
    createImage: {
      url,
      elementProperties: {
        pageObjectId,
        size: {
          width: { magnitude: width * EMU_PER_POINT, unit: "EMU" as const },
          height: { magnitude: height * EMU_PER_POINT, unit: "EMU" as const },
        },
        transform: {
          scaleX: 1,
          scaleY: 1,
          translateX: x * EMU_PER_POINT,
          translateY: y * EMU_PER_POINT,
          unit: "EMU" as const,
        },
      },
    },
  };
}
