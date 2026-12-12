// Read-only Contacts adapters. These are v1-only: people.googleapis.com has no
// `/mcp/v1self` endpoint (it returned 404 in the 2026-11-27 spike), so the
// registration layer omits them when the v1self variant is active. That rule
// lives in registration, not here; this module only declares the domain.
//
// Measured 2026-12-11 with an unauthenticated `tools/list` POST to
// https://people.googleapis.com/mcp/v1:
//
//   search_contacts: { query?: string, maxResults?: integer }
//   result items:   { name, email }
//
//     `maxResults` defaults to 10 and caps at 30. There is no resource-name
//     input and no `pageToken`, and a result carries only `name` and `email`.
//
// One local tool maps onto it:
//
//   google_contacts_search  query passthrough. The local tool reads 25 by
//                           default; upstream defaults to 10, so 25 is sent
//                           explicitly to keep the same page size.
//
// Two are deliberately not bridged. `google_contacts_get` takes a resource
// name and Google has no ID lookup, so the best mapping is a text search that
// usually matches nothing. `google_contacts_list` reads 100 by default, while
// `search_contacts` caps at 30 and returns no continuation token, so the page
// would be silently short.

import type { BridgedToolAdapter } from "../adapter.js";
import { arrayAt } from "./wire-shape.js";

/** The local search reads 25 by default; upstream defaults to 10. */
const SEARCH_PAGE_SIZE = 25;

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export const ContactsReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_contacts_search",
    domain: "contacts",
    googleTool: "search_contacts",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => {
      const query = optionalString(args, "query");
      return query === undefined
        ? { maxResults: SEARCH_PAGE_SIZE }
        : { query, maxResults: SEARCH_PAGE_SIZE };
    },
    mapResult: (raw) =>
      // Upstream returns only a name and one email. Do not invent a
      // resourceName or an empty phones list: say what Google said.
      arrayAt(raw, "results", "search_contacts").map((entry) => {
        const person =
          entry !== null && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
        const email = typeof person.email === "string" ? person.email : undefined;
        return {
          name: typeof person.name === "string" ? person.name : undefined,
          ...(email === undefined ? {} : { emails: [email] }),
        };
      }),
  },
];
