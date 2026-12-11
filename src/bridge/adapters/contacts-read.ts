// Read-only Contacts adapters. These are v1-only: people.googleapis.com has no
// `/mcp/v1self` endpoint (it returned 404 in the 2026-11-27 spike), so the
// registration layer omits all three when the v1self variant is active. That
// rule lives in registration, not here; this module only declares the domain.
//
// Measured 2026-12-11 with an unauthenticated `tools/list` POST to
// https://people.googleapis.com/mcp/v1:
//
//   search_contacts: { query?: string, maxResults?: integer }
//     `maxResults` defaults to 10 and caps at 30. There is no resource-name
//     input and no `pageToken`, and a result carries only `name` and `email`.
//
// Three local tools collapse onto that one tool, and two of them degrade:
//
//   google_contacts_search  query passthrough; direct.
//   google_contacts_get     the local tool takes `people/<id>`; upstream has no
//                           ID lookup, so the resource name is sent as search
//                           text. An opaque resource name will not match a
//                           name or email, so this mapping is best-effort.
//   google_contacts_list    the local tool takes pageSize/pageToken and no
//                           query. Upstream has no wildcard and no token, so
//                           the query is omitted and maxResults is capped at
//                           30; pageToken fails closed.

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
    localName: "google_contacts_get",
    domain: "contacts",
    googleTool: "search_contacts",
    readOnly: true,
    mapArgs: (args) => {
      const resourceName = optionalString(args, "resourceName");
      if (resourceName === undefined) {
        throw new Error(
          "google_contacts_get needs a resourceName, and Google's search_contacts has no ID lookup; use google_contacts_search with a name or email.",
        );
      }
      return { query: resourceName };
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
      return { maxResults: cappedMaxResults(args.pageSize) };
    },
  },
];
