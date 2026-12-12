// Read-only Gmail adapters.
//
// Upstream surface measured 2026-12-11 by POSTing an unauthenticated
// `tools/list` to https://gmailmcp.googleapis.com/mcp/v1. The input property
// names this file depends on:
//
//   search_threads   query, pageSize, pageToken, view, includeTrash
//   get_message      messageId, messageFormat
//   get_thread       threadId, messageFormat
//   list_drafts      pageSize, pageToken, query, view
//   get_draft        draftId, messageFormat
//   list_labels      (no properties)
//   list_filters     pageSize, pageToken
//
// Output keys measured the same day with the `personal` account:
//   search_threads -> threads, resultCountEstimate, nextPageToken
//   list_filters   -> filters, nextPageToken
//   list_labels    -> labels
//   list_drafts    -> drafts, nextPageToken (an empty account returns {})
//   get_thread     -> id, messages, messageCount, viewUrl
//
// One measured limit shapes the mapping: `search_threads` and `list_drafts`
// accept at most 50 per page, while the local tools allow up to 100
// `maxResults`. A larger request is refused rather than clamped; pageToken is
// forwarded, so the caller can still page through. List results are reshaped to the local page contract
// `{ items, nextPageToken }`. Single-item reads are passed through the
// normalizer in `gmail-normalize.ts`, which restores the local field names.
//
// `google_gmail_list` is deliberately not bridged. It promises messages, and
// the only upstream listing tool returns threads; a thread id is not a message
// id, so chaining the result into `google_gmail_get` would fail. Callers who
// need a thread listing have `google_gmail_threads_list`; callers who need
// messages use `--mode rest`.
//
// Labels are unwrapped to the bare array the local tool returns. Filters keep
// Google's `{ filters, nextPageToken }` object: the local schema has no
// `pageToken` argument, and dropping the token would hide truncation.

import type { BridgedToolAdapter } from "../adapter.js";
import {
  normalizeGmailDraft,
  normalizeGmailMessage,
  normalizeGmailThread,
} from "./gmail-normalize.js";
import { arrayAt, compact, recordFrom } from "./wire-shape.js";

const DEFAULT_PAGE_SIZE = 25;
/** Measured cap in the `search_threads` and `list_drafts` descriptions. */
const MAX_PAGE_SIZE = 50;

type Args = Record<string, unknown>;

function isRecord(value: unknown): value is Args {
  return value !== null && typeof value === "object";
}

function pageSizeFrom(maxResults: unknown): number {
  if (typeof maxResults !== "number" || !Number.isFinite(maxResults)) return DEFAULT_PAGE_SIZE;
  const requested = Math.max(1, Math.trunc(maxResults));
  if (requested > MAX_PAGE_SIZE) {
    throw new Error(
      `Google's Gmail MCP returns at most ${MAX_PAGE_SIZE} per page; maxResults ${requested} would be reduced silently. Pass ${MAX_PAGE_SIZE} or less and page with pageToken.`,
    );
  }
  return requested;
}

/** `google_gmail_list` and `google_gmail_threads_list` share this shape. */
function threadListArgs(args: Args): Args {
  const mapped: Args = { pageSize: pageSizeFrom(args.maxResults) };
  if (typeof args.query === "string" && args.query.length > 0) mapped.query = args.query;
  if (typeof args.pageToken === "string") mapped.pageToken = args.pageToken;
  return mapped;
}

function draftListArgs(args: Args): Args {
  const mapped: Args = { pageSize: pageSizeFrom(args.maxResults) };
  if (typeof args.pageToken === "string") mapped.pageToken = args.pageToken;
  return mapped;
}

/**
 * Local `format` names map onto the measured `messageFormat` enum. The local
 * tool documents `full` as the default, so an omitted format asks for every
 * body field instead of inheriting Google's `PLAIN_TEXT` default.
 */
function threadFormat(value: unknown): string {
  switch (value) {
    case "metadata":
      return "METADATA_ONLY";
    case "minimal":
      return "MINIMAL";
    default:
      return "FULL_CONTENT";
  }
}

/** Reshape an upstream page onto the local `{ items, nextPageToken }` shape. */
function listPage(raw: unknown, itemsKey: string, tool: string): Args {
  const source = recordFrom(raw);
  const page: Args = { items: arrayAt(raw, itemsKey, tool) };
  if (typeof source.nextPageToken === "string") page.nextPageToken = source.nextPageToken;
  return page;
}

/**
 * The local tool returns a bare array of `{id, name, type, ...}`; upstream
 * wraps it in `labels` and names the identifier `labelId` and the kind
 * `labelType`. Project back so a caller cannot tell which backend answered.
 */
function labelList(raw: unknown): unknown {
  return arrayAt(raw, "labels", "list_labels").map((label) => {
    const record = recordFrom(label);
    return compact({
      id: record.labelId,
      name: record.name,
      type: record.labelType,
      messageListVisibility: record.messageListVisibility,
      labelListVisibility: record.labelListVisibility,
    });
  });
}

export const GmailReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_gmail_get",
    domain: "gmail",
    googleTool: "get_message",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => ({ messageId: args.id }),
    mapResult: normalizeGmailMessage,
  },
  {
    localName: "google_gmail_threads_list",
    domain: "gmail",
    googleTool: "search_threads",
    readOnly: true,
    parity: "partial",
    mapArgs: threadListArgs,
    mapResult: (raw) => listPage(raw, "threads", "search_threads"),
  },
  {
    localName: "google_gmail_threads_get",
    domain: "gmail",
    googleTool: "get_thread",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => ({ threadId: args.id, messageFormat: threadFormat(args.format) }),
    mapResult: normalizeGmailThread,
  },
  {
    localName: "google_gmail_drafts_list",
    domain: "gmail",
    googleTool: "list_drafts",
    readOnly: true,
    // The upstream item shape was never measured with a non-empty mailbox.
    parity: "partial",
    // Above 50 the adapter refuses rather than truncating, so auto uses REST.
    supportsArgs: (args) => typeof args.maxResults !== "number" || args.maxResults <= MAX_PAGE_SIZE,
    mapArgs: draftListArgs,
    mapResult: (raw) => listPage(raw, "drafts", "list_drafts"),
  },
  {
    localName: "google_gmail_drafts_get",
    domain: "gmail",
    googleTool: "get_draft",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => ({ draftId: args.id }),
    mapResult: normalizeGmailDraft,
  },
  {
    localName: "google_gmail_labels_list",
    domain: "gmail",
    googleTool: "list_labels",
    readOnly: true,
    parity: "exact",
    mapArgs: () => ({}),
    mapResult: labelList,
  },
  {
    localName: "google_gmail_filters_list",
    domain: "gmail",
    googleTool: "list_filters",
    readOnly: true,
    parity: "partial",
    // The local tool takes no page size; ask for the measured maximum so the
    // fewest filters are hidden behind the upstream default of 20. It also has
    // no pageToken argument, so a truncated page is refused rather than
    // returned with a token the caller cannot use.
    mapArgs: () => ({ pageSize: MAX_PAGE_SIZE }),
    mapResult: (raw) => {
      if (isRecord(raw) && typeof raw.nextPageToken === "string") {
        throw new Error(
          `Google returned more than ${MAX_PAGE_SIZE} filters; google_gmail_filters_list has no pageToken argument. Use --mode rest or the Gmail UI to see the rest.`,
        );
      }
      return arrayAt(raw, "filters", "list_filters");
    },
  },
];
