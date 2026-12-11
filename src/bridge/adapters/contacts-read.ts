// Read-only Contacts adapters. These are v1-only: people.googleapis.com has no
// `/mcp/v1self` endpoint (it returned 404 in the 2026-11-27 spike), so the
// registration layer omits them when the v1self variant is active. That rule
// lives in registration, not here; this module only declares the domain.
//
// Measured 2026-12-11 with an unauthenticated `tools/list` POST to
// https://people.googleapis.com/mcp/v1:
//
//   search_contacts: { query?: string, maxResults?: integer }
//     `maxResults` defaults to 10 and caps at 30. There is no resource-name
//     input and no `pageToken`, and a result carries only `name` and `email`.
//
// Two local tools map onto that one tool:
//
//   google_contacts_search  query passthrough; direct.
//   google_contacts_list    no wildcard upstream, so the query is omitted and
//                           maxResults must stay at or below 30. A larger page
//                           or a pageToken fails closed rather than truncating.
//
// `google_contacts_get` is deliberately not bridged: the local tool takes a
// resource name and Google has no ID lookup, so the best possible mapping is a
// text search that usually matches nothing.

import type { BridgedToolAdapter } from "../adapter.js";

/** Upstream maximum for `search_contacts.maxResults`. */
const MAX_RESULTS = 30;
/** The local list defaults to 100; ask upstream for the largest page it allows. */
const DEFAULT_MAX_RESULTS = MAX_RESULTS;

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function cappedMaxResults(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_MAX_RESULTS;
  return Math.min(Math.max(1, Math.trunc(value)), MAX_RESULTS);
}

export const ContactsReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_contacts_search",
    domain: "contacts",
    googleTool: "search_contacts",
    readOnly: true,
    mapArgs: (args) => {
      const query = optionalString(args, "query");
      return query === undefined ? {} : { query };
    },
  },
  {
    localName: "google_contacts_list",
    domain: "contacts",
    googleTool: "search_contacts",
    readOnly: true,
    mapArgs: (args) => {
      if (optionalString(args, "pageToken") !== undefined) {
        throw new Error(
          "Google's search_contacts takes no pageToken, so google_contacts_list cannot paginate in google-mcp mode. Remove pageToken or use the REST tool.",
        );
      }
      const pageSize = args.pageSize;
      if (
        typeof pageSize === "number" &&
        Number.isFinite(pageSize) &&
        Math.trunc(pageSize) > MAX_RESULTS
      ) {
        throw new Error(
          `Google's search_contacts returns at most ${MAX_RESULTS} contacts and has no page token, so a pageSize above ${MAX_RESULTS} would truncate silently. Lower pageSize or use the REST tool.`,
        );
      }
      return { maxResults: cappedMaxResults(pageSize) };
    },
  },
];
