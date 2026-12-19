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
// One local Calendar tool stays on REST:
//
//   google_calendar_free_busy    the local tool returns per-calendar busy
//                                intervals. Upstream `suggest_time` returns
//                                proposed free slots for a required attendee
//                                list, which cannot be turned back into busy
//                                intervals, and it drops attendees it cannot
//                                read. Different question, different answer.
//
// `google_calendar_list_events` maps to upstream `list_events` as a
// `partial` adapter: upstream has no `singleEvents` switch, so a recurring
// series is not expanded into occurrences the way the REST handler does.
//
// The REST-only path stays available in `--mode rest`; the README marks agent
// use of that path as non-compliant from 2027-02-01 by external agents.
//
// Value-level audit 2026-12-17: `list_calendars` upstream items carry only
// `id`, `summary` and `timeZone`; REST's `isPrimary` and `accessRole` are not
// exposed, so the adapter projects the fields REST has and stays `partial`.
// `get_event` returns the same event as REST with `start`/`end` in UTC, the
// calendar host in `htmlLink`, and split reminder fields; the adapter converts
// each time into its stored zone offset, rewrites the link host and rebuilds
// the REST reminder object, matching the REST result on a timed event with an
// override reminder. The adapter stays `partial` because Google omits
// reminders for calendar-default events (REST reports `{useDefault: true}`),
// attendee items carry upstream-only fields (as recorded in the write audit),
// and an event with no time zone cannot be converted to its stored offset.

import type { BridgedToolAdapter } from "../adapter.js";
import { arrayAt, compact, recordFrom } from "./wire-shape.js";

type Args = Record<string, unknown>;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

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
function listCalendars(raw: unknown): Args {
  const source = recordFrom(raw);
  const page: Args = {
    items: arrayAt(raw, "calendars", "list_calendars").map((entry) => {
      const calendar = recordFrom(entry);
      return compact({ id: calendar.id, summary: calendar.summary });
    }),
  };
  if (typeof source.nextPageToken === "string") page.nextPageToken = source.nextPageToken;
  return page;
}

/**
 * UTC offset for an instant in an IANA zone, e.g. `-07:00`, or `Z` for a
 * zero offset. Observed on the Node 24 CI runner (workflow run 50229166587):
 * UTC reports as `GMT+00:00` there while Node 24.11 locally reports `GMT`;
 * both map to `Z`.
 */
function zoneOffset(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const name = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(name);
  if (match === null) return "Z";
  const hours = Number(match[2]);
  const minutes = Number(match[3] ?? "00");
  if (hours === 0 && minutes === 0) return "Z";
  return `${match[1]}${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Upstream reports event times as UTC instants; REST returns the stored
 * offset form (e.g. `2026-12-20T10:00:00-07:00`). Reformat in the event's zone.
 */
function formatInZone(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    const parts = new Map(
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(date)
        .map((part) => [part.type, part.value]),
    );
    const stamp = `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}T${parts.get("hour")}:${parts.get("minute")}:${parts.get("second")}`;
    const offset = zoneOffset(date, timeZone);
    return offset === "Z" ? `${stamp}Z` : `${stamp}${offset}`;
  } catch {
    return iso;
  }
}

/** Shape an upstream start/end (object or string) like REST's `{date}` / `{dateTime, timeZone}`. */
function eventBound(value: unknown, fallbackTimeZone?: string): Args | undefined {
  let bound = value;
  if (typeof bound === "string") {
    bound = DATE_ONLY.test(bound) ? { date: bound } : { dateTime: bound };
  }
  if (bound === null || typeof bound !== "object" || Array.isArray(bound)) return undefined;
  const record = bound as Args;
  const timeZone = stringValue(record.timeZone) ?? fallbackTimeZone;
  if (typeof record.date === "string") return { date: record.date };
  const dateTime = stringValue(record.dateTime);
  if (dateTime === undefined) return undefined;
  const converted =
    dateTime.endsWith("Z") && timeZone !== undefined ? formatInZone(dateTime, timeZone) : dateTime;
  return compact({ dateTime: converted, timeZone });
}

/** Meet links arrive as conference data entry points, not `hangoutLink`. */
function videoLink(event: Args): string | undefined {
  const conference = recordFrom(event.conferenceData);
  if (!Array.isArray(conference.entryPoints)) return undefined;
  for (const point of conference.entryPoints) {
    const entry = recordFrom(point);
    if (entry.entryPointType === "video" && typeof entry.uri === "string") return entry.uri;
  }
  return undefined;
}

/** Upstream links use the calendar host; local REST results use www.google.com. */
function localHtmlLink(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.replace(/^https:\/\/calendar\.google\.com\//, "https://www.google.com/");
}

/** Upstream reports availability; the local summary reports transparency. */
function localTransparency(event: Args): string | undefined {
  if (typeof event.transparency === "string") return event.transparency;
  if (event.availability === "AVAILABILITY_FREE") return "transparent";
  return undefined;
}

/** Rebuild REST's `reminders` from upstream's split reminder fields. */
function remindersFor(event: Args): Args | undefined {
  if (event.reminders !== undefined) return recordFrom(event.reminders);
  if (event.useDefaultReminders === true) return { useDefault: true };
  if (Array.isArray(event.overrideReminders)) {
    return { useDefault: false, overrides: event.overrideReminders };
  }
  return undefined;
}

function eventSummary(raw: unknown): Args {
  const record = recordFrom(raw);
  const event = record.event === undefined ? record : recordFrom(record.event);
  const timeZone = stringValue(event.timeZone);
  return compact({
    id: event.id ?? event.eventId,
    summary: event.summary,
    description: event.description,
    location: event.location,
    start: eventBound(event.start ?? event.startTime, timeZone),
    end: eventBound(event.end ?? event.endTime, timeZone),
    hangoutLink: event.hangoutLink ?? videoLink(event),
    htmlLink: localHtmlLink(event.htmlLink),
    attendees: event.attendees,
    recurrence: event.recurrence ?? event.recurrenceData,
    recurringEventId: event.recurringEventId,
    originalStartTime: eventBound(event.originalStartTime, timeZone),
    status: event.status,
    reminders: remindersFor(event),
    transparency: localTransparency(event),
    colorId: event.colorId,
  });
}

function listEventsArgs(args: Args): Args {
  const mapped: Args = {
    pageSize: typeof args.maxResults === "number" ? args.maxResults : 25,
    orderBy: "startTime",
  };
  if (typeof args.calendarId === "string") mapped.calendarId = args.calendarId;
  if (typeof args.timeMin === "string") mapped.startTime = args.timeMin;
  if (typeof args.timeMax === "string") mapped.endTime = args.timeMax;
  if (typeof args.q === "string") mapped.fullText = args.q;
  if (typeof args.pageToken === "string") mapped.pageToken = args.pageToken;
  return mapped;
}

function listEvents(raw: unknown): Args {
  const source = recordFrom(raw);
  const page: Args = {
    items: arrayAt(raw, "events", "list_events").map(eventSummary),
  };
  if (typeof source.nextPageToken === "string") page.nextPageToken = source.nextPageToken;
  return page;
}

export const CalendarReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_calendar_list_events",
    domain: "calendar",
    googleTool: "list_events",
    readOnly: true,
    parity: "partial",
    mapArgs: listEventsArgs,
    mapResult: listEvents,
  },
  {
    localName: "google_calendar_list_calendars",
    domain: "calendar",
    googleTool: "list_calendars",
    readOnly: true,
    parity: "partial",
    mapArgs: listCalendarsArgs,
    mapResult: listCalendars,
  },
  {
    localName: "google_calendar_get_event",
    domain: "calendar",
    googleTool: "get_event",
    readOnly: true,
    parity: "partial",
    mapArgs: getEventArgs,
    mapResult: eventSummary,
  },
];
