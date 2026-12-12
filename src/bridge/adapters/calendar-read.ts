// Read-only Calendar adapters.
//
// Upstream surface measured 2026-12-11 by POSTing an unauthenticated
// `tools/list` to https://calendarmcp.googleapis.com/mcp/v1:
//
//   list_calendars  pageSize, pageToken
//   list_events     calendarId, startTime, endTime, pageSize, pageToken,
//                   fullText, orderBy, timeZone, eventType, eventTypeFilter
//   get_event       eventId, calendarId
//   suggest_time    attendeeEmails, startTime, endTime, timeZone,
//                   durationMinutes, preferences
//
// Output keys measured 2026-12-11 with the `personal` account:
//   list_calendars -> calendars
//
// Two local tools are deliberately not bridged:
//
//   google_calendar_list_events  the local tool forces `singleEvents`, so a
//                                recurring series appears once per occurrence.
//                                The measured upstream schema has no
//                                `singleEvents` switch and no equivalent, so a
//                                bridged call would return masters only — the
//                                same query, silently fewer events.
//   google_calendar_free_busy    the local tool returns per-calendar busy
//                                intervals. Upstream `suggest_time` returns
//                                proposed free slots for a required attendee
//                                list, which cannot be turned back into busy
//                                intervals, and it drops attendees it cannot
//                                read. Different question, different answer.
//
// Both stay available in `--mode rest`; the README marks agent use of that path
// as non-compliant from 2027-02-01.

import type { BridgedToolAdapter } from "../adapter.js";
import { arrayAt, recordFrom } from "./wire-shape.js";

type Args = Record<string, unknown>;

function listCalendarsArgs(args: Args): Args {
  const mapped: Args = {};
  if (typeof args.pageToken === "string") mapped.pageToken = args.pageToken;
  return mapped;
}

function getEventArgs(args: Args): Args {
  const mapped: Args = { eventId: args.eventId };
  if (typeof args.calendarId === "string") mapped.calendarId = args.calendarId;
  return mapped;
}

/** Reshape an upstream page onto the local `{ items, nextPageToken }` shape. */
function listPage(raw: unknown, itemsKey: string): Args {
  const source = recordFrom(raw);
  const page: Args = { items: arrayAt(raw, itemsKey, "list_calendars") };
  if (typeof source.nextPageToken === "string") page.nextPageToken = source.nextPageToken;
  return page;
}

export const CalendarReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_calendar_list_calendars",
    domain: "calendar",
    googleTool: "list_calendars",
    readOnly: true,
    parity: "partial",
    mapArgs: listCalendarsArgs,
    mapResult: (raw) => listPage(raw, "calendars"),
  },
  {
    localName: "google_calendar_get_event",
    domain: "calendar",
    googleTool: "get_event",
    readOnly: true,
    parity: "partial",
    mapArgs: getEventArgs,
  },
];
