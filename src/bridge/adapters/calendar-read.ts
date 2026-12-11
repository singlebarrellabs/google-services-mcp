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
// `list_events` has no `q`; free text goes in the measured `fullText`
// property. The measured schema also exposes no `singleEvents` switch, so the
// bridge cannot request the recurring-event expansion the REST adapter forces.
// Page tokens are upstream-native and are not interchangeable with the REST
// adapter's composite (query-carrying) tokens.
//
// `google_calendar_free_busy` is the composite in this group, and the mismatch
// is real rather than cosmetic. The local tool asks for busy intervals per
// calendar and defaults to the primary calendar. The measured upstream tool is
// `suggest_time`, which searches free slots for a required list of
// `attendeeEmails` and has no primary-calendar default. Therefore `items` maps
// to `attendeeEmails`, and an omitted or empty `items` is refused with an
// actionable error instead of silently querying something else. The result is
// the upstream suggestion payload (`timeSlots`, `omittedAttendees`), not the
// REST busy map: slots merged across attendees cannot be turned back into
// per-calendar busy intervals, and guests the upstream omits are reported
// separately. `durationMinutes` has no local counterpart (the local tool
// reports busy intervals, not a minimum slot length), so it stays unset.

import type { BridgedToolAdapter } from "../adapter.js";

const DEFAULT_MAX_EVENTS = 25;
const MAX_EVENTS = 250;

type Args = Record<string, unknown>;

function isRecord(value: unknown): value is Args {
  return value !== null && typeof value === "object";
}

function pageSizeFrom(maxResults: unknown): number {
  if (typeof maxResults !== "number" || !Number.isFinite(maxResults)) return DEFAULT_MAX_EVENTS;
  return Math.min(MAX_EVENTS, Math.max(1, Math.trunc(maxResults)));
}

function listCalendarsArgs(args: Args): Args {
  const mapped: Args = {};
  if (typeof args.pageToken === "string") mapped.pageToken = args.pageToken;
  return mapped;
}

function listEventsArgs(args: Args): Args {
  const mapped: Args = { pageSize: pageSizeFrom(args.maxResults) };
  if (typeof args.timeMin === "string") mapped.startTime = args.timeMin;
  if (typeof args.timeMax === "string") mapped.endTime = args.timeMax;
  if (typeof args.q === "string" && args.q.length > 0) mapped.fullText = args.q;
  if (typeof args.calendarId === "string") mapped.calendarId = args.calendarId;
  if (typeof args.pageToken === "string") mapped.pageToken = args.pageToken;
  return mapped;
}

function getEventArgs(args: Args): Args {
  const mapped: Args = { eventId: args.eventId };
  if (typeof args.calendarId === "string") mapped.calendarId = args.calendarId;
  return mapped;
}

function freeBusyArgs(args: Args): Args {
  const items = args.items;
  if (
    !Array.isArray(items) ||
    items.length === 0 ||
    !items.every((item): item is string => typeof item === "string")
  ) {
    throw new Error(
      "google_calendar_free_busy needs `items` in google-mcp mode: Google's suggest_time " +
        "tool searches attendee emails and has no primary-calendar default. Pass the calendar " +
        "IDs (or attendee emails) to check.",
    );
  }
  const mapped: Args = {
    attendeeEmails: items,
    startTime: args.timeMin,
    endTime: args.timeMax,
  };
  if (typeof args.timeZone === "string") mapped.timeZone = args.timeZone;
  return mapped;
}

/** Reshape an upstream page onto the local `{ items, nextPageToken }` shape. */
function listPage(raw: unknown, itemsKey: string): Args {
  const source = isRecord(raw) ? raw : {};
  const page: Args = { items: Array.isArray(source[itemsKey]) ? source[itemsKey] : [] };
  if (typeof source.nextPageToken === "string") page.nextPageToken = source.nextPageToken;
  return page;
}

export const CalendarReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_calendar_list_calendars",
    domain: "calendar",
    googleTool: "list_calendars",
    readOnly: true,
    mapArgs: listCalendarsArgs,
    mapResult: (raw) => listPage(raw, "calendars"),
  },
  {
    localName: "google_calendar_list_events",
    domain: "calendar",
    googleTool: "list_events",
    readOnly: true,
    mapArgs: listEventsArgs,
    mapResult: (raw) => listPage(raw, "events"),
  },
  {
    localName: "google_calendar_get_event",
    domain: "calendar",
    googleTool: "get_event",
    readOnly: true,
    mapArgs: getEventArgs,
  },
  {
    localName: "google_calendar_free_busy",
    domain: "calendar",
    googleTool: "suggest_time",
    readOnly: true,
    mapArgs: freeBusyArgs,
  },
];
