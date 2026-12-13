// Calendar write adapters. All are partial: the upstream tools take ISO 8601
// local times plus `allDay`, split reminders into `overrideReminders`, and name
// notification and availability values differently. Update has no field for a
// full attendee list or a recurrence rule, so those arguments fail closed.
//
// Measured 2026-12-13 with an unauthenticated `tools/list` POST to
// https://calendarmcp.googleapis.com/mcp/v1:
//
//   create_event:  summary, startTime, endTime, allDay, description, location,
//                  attendees[{email}], timeZone, colorId, recurrenceData[],
//                  overrideReminders[{method, minutes}], useDefaultReminders,
//                  notificationLevel, availability, calendarId, addGoogleMeetUrl
//                  the result carries no conference data, so a Meet link
//                  cannot be returned; google_calendar_create_meet stays REST
//   update_event:  eventId, summary, startTime, endTime, allDay, description,
//                  location, timeZone, colorId, overrideReminders,
//                  useDefaultReminders, notificationLevel, availability,
//                  calendarId, addedAttendees, removedAttendeeEmails
//                  no full attendee list and no recurrence field
//   delete_event:  eventId, calendarId, notificationLevel
//   respond_to_event: eventId, calendarId, responseStatus, responseComment,
//                  notificationLevel
//
//   notificationLevel: NONE | EXTERNAL_ONLY | ALL; create defaults to ALL,
//   update to NONE for room-only changes and ALL otherwise.
//   availability: AVAILABILITY_BUSY | AVAILABILITY_FREE.
//
// The REST methods the local tools call omit `sendUpdates`, and Google's
// reference documents its default as `externalOnly` for insert, update and
// delete (checked 2026-12-13). The adapters send that value when the caller
// does not choose one.
//
// `/mcp/v1self` was listed on 2026-12-13 and has eight tools: list_events,
// get_event, list_calendars, suggest_time, create_event, update_event,
// respond_to_event and search_events. delete_event is absent. It is
// approval-gated on `v1` and marked v1Only.

import type { BridgedToolAdapter } from "../adapter.js";
import { compact, recordFrom } from "./wire-shape.js";

type Args = Record<string, unknown>;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const NOTIFICATION: Record<string, string> = {
  all: "ALL",
  externalOnly: "EXTERNAL_ONLY",
  none: "NONE",
};

const AVAILABILITY: Record<string, string> = {
  opaque: "AVAILABILITY_BUSY",
  transparent: "AVAILABILITY_FREE",
};

function stringArg(args: Args, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Local reminder fields onto upstream reminders; `useDefault` wins, as locally. */
function reminderArgs(args: Args): Args {
  if (args.remindersUseDefault === true) return { useDefaultReminders: true };
  if (args.reminderMethod === undefined && args.reminderMinutes === undefined) return {};
  return {
    overrideReminders: [
      {
        method: args.reminderMethod ?? "popup",
        minutes: typeof args.reminderMinutes === "number" ? args.reminderMinutes : 10,
      },
    ],
  };
}

function attendeeArgs(args: Args): Args {
  if (!Array.isArray(args.attendees)) return {};
  return {
    attendees: args.attendees
      .filter((email): email is string => typeof email === "string" && email.length > 0)
      .map((email) => ({ email })),
  };
}

function createArgs(args: Args): Args {
  const start = stringArg(args, "start");
  const end = stringArg(args, "end");
  if (start === undefined || end === undefined) {
    throw new Error("create_event needs start and end.");
  }
  const allDay = DATE_ONLY.test(start) && DATE_ONLY.test(end);
  if (DATE_ONLY.test(start) !== DATE_ONLY.test(end)) {
    throw new Error("start and end must both be dates (YYYY-MM-DD) or both ISO 8601 datetimes.");
  }
  const recurrence = Array.isArray(args.recurrence) ? args.recurrence : undefined;
  if (recurrence !== undefined && recurrence.length > 0 && !allDay && args.timeZone === undefined) {
    throw new Error('Recurring timed events require a timeZone (e.g. "America/Denver").');
  }
  const mapped: Args = {
    summary: args.summary,
    startTime: start,
    endTime: end,
    ...(allDay ? { allDay: true } : {}),
    ...attendeeArgs(args),
    ...reminderArgs(args),
  };
  if (args.description !== undefined) mapped.description = args.description;
  if (args.location !== undefined) mapped.location = args.location;
  if (args.timeZone !== undefined) mapped.timeZone = args.timeZone;
  if (args.colorId !== undefined) mapped.colorId = args.colorId;
  if (recurrence !== undefined && recurrence.length > 0) mapped.recurrenceData = recurrence;
  // Match the REST default: the local request omits sendUpdates, which Google
  // documents as externalOnly. The upstream create default is ALL.
  mapped.notificationLevel =
    typeof args.sendUpdates === "string" && NOTIFICATION[args.sendUpdates] !== undefined
      ? NOTIFICATION[args.sendUpdates]
      : "EXTERNAL_ONLY";
  if (args.transparency === "opaque" || args.transparency === "transparent") {
    mapped.availability = AVAILABILITY[args.transparency];
  }
  if (args.calendarId !== undefined) mapped.calendarId = args.calendarId;
  return mapped;
}

function updateArgs(args: Args): Args {
  if (Array.isArray(args.attendees)) {
    throw new Error(
      "Google's update_event can only add and remove attendees, not replace the list. " +
        "Use --mode rest, or remove and add attendees separately.",
    );
  }
  if (args.recurrence !== undefined) {
    throw new Error(
      "Google's update_event has no recurrence field, so the rule cannot be changed. " +
        "Use --mode rest.",
    );
  }
  const start = stringArg(args, "start");
  const end = stringArg(args, "end");
  if (end !== undefined && start === undefined) {
    throw new Error(
      "Google's update_event documents duration preservation only when start is given alone, " +
        "and an end-only change is not documented. Pass both start and end, or use --mode rest.",
    );
  }
  if (start !== undefined && end === undefined && DATE_ONLY.test(start)) {
    throw new Error(
      "A lone all-day start is not documented for Google's update_event; the local tool " +
        "reads the event and shifts the stored duration. Pass both dates, or use --mode rest.",
    );
  }
  const mapped: Args = { eventId: args.eventId };
  if (start !== undefined) {
    const allDay = DATE_ONLY.test(start) && (end === undefined || DATE_ONLY.test(end));
    if (end !== undefined && DATE_ONLY.test(start) !== DATE_ONLY.test(end)) {
      throw new Error("start and end must both be dates (YYYY-MM-DD) or both ISO 8601 datetimes.");
    }
    mapped.startTime = start;
    if (end !== undefined) mapped.endTime = end;
    if (allDay && end !== undefined) mapped.allDay = true;
  }
  if (args.summary !== undefined) mapped.summary = args.summary;
  if (args.description !== undefined) mapped.description = args.description;
  if (args.location !== undefined) mapped.location = args.location;
  if (args.timeZone !== undefined) mapped.timeZone = args.timeZone;
  if (args.colorId !== undefined) mapped.colorId = args.colorId;
  Object.assign(mapped, reminderArgs(args));
  // Same default as create: the local request omits sendUpdates, which Google
  // documents as externalOnly.
  mapped.notificationLevel =
    typeof args.sendUpdates === "string" && NOTIFICATION[args.sendUpdates] !== undefined
      ? NOTIFICATION[args.sendUpdates]
      : "EXTERNAL_ONLY";
  if (args.transparency === "opaque" || args.transparency === "transparent") {
    mapped.availability = AVAILABILITY[args.transparency];
  }
  if (args.calendarId !== undefined) mapped.calendarId = args.calendarId;
  return mapped;
}

function respondArgs(args: Args): Args {
  if (stringArg(args, "email") !== undefined) {
    throw new Error(
      "Google's respond_to_event responds as the signed-in account and has no attendee " +
        "selector. Remove email, or use --mode rest.",
    );
  }
  const mapped: Args = {
    eventId: args.eventId,
    responseStatus: args.responseStatus,
    // Match the REST default: the local request omits sendUpdates, which
    // Google documents as externalOnly.
    notificationLevel:
      typeof args.sendUpdates === "string" && NOTIFICATION[args.sendUpdates] !== undefined
        ? NOTIFICATION[args.sendUpdates]
        : "EXTERNAL_ONLY",
  };
  if (args.calendarId !== undefined) mapped.calendarId = args.calendarId;
  return mapped;
}

/** Reshape upstream range fields onto the local `{ date }` / `{ dateTime }`. */
function eventRange(value: unknown, timeZone: unknown): Args | undefined {
  if (typeof value !== "string") return undefined;
  if (DATE_ONLY.test(value)) return { date: value };
  return { dateTime: value, ...(typeof timeZone === "string" ? { timeZone } : {}) };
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

/** The local write tools return `EventSummary`. */
function eventSummary(raw: unknown): Args {
  const record = recordFrom(raw);
  const event = record.event === undefined ? record : recordFrom(record.event);
  const timeZone = event.timeZone;
  const reminders =
    event.reminders !== undefined
      ? event.reminders
      : event.useDefaultReminders === true || Array.isArray(event.overrideReminders)
        ? {
            useDefault: event.useDefaultReminders === true,
            overrides: Array.isArray(event.overrideReminders) ? event.overrideReminders : undefined,
          }
        : undefined;
  return compact({
    id: event.id ?? event.eventId,
    summary: event.summary,
    description: event.description,
    location: event.location,
    start: event.start ?? eventRange(event.startTime, timeZone),
    end: event.end ?? eventRange(event.endTime, timeZone),
    hangoutLink: event.hangoutLink ?? videoLink(event),
    htmlLink: event.htmlLink,
    attendees: event.attendees,
    recurrence: event.recurrence ?? event.recurrenceData,
    recurringEventId: event.recurringEventId,
    originalStartTime: event.originalStartTime,
    status: event.status,
    reminders,
    transparency: event.transparency,
    colorId: event.colorId,
  });
}

export const CalendarWriteAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_calendar_create_event",
    domain: "calendar",
    googleTool: "create_event",
    readOnly: false,
    parity: "partial",
    mapArgs: createArgs,
    mapResult: (raw) => eventSummary(raw),
  },
  {
    localName: "google_calendar_update_event",
    domain: "calendar",
    googleTool: "update_event",
    readOnly: false,
    parity: "partial",
    mapArgs: updateArgs,
    mapResult: (raw) => eventSummary(raw),
  },
  {
    localName: "google_calendar_delete_event",
    domain: "calendar",
    googleTool: "delete_event",
    readOnly: false,
    v1Only: true,
    parity: "partial",
    mapArgs: (args) => ({
      eventId: args.eventId,
      // The local request omits sendUpdates, which Google documents as
      // externalOnly; upstream delete defaults to ALL.
      notificationLevel: "EXTERNAL_ONLY",
      ...(args.calendarId !== undefined ? { calendarId: args.calendarId } : {}),
    }),
    mapResult: (_raw, args) => ({ status: "deleted", eventId: args.eventId }),
  },
  {
    localName: "google_calendar_respond",
    domain: "calendar",
    googleTool: "respond_to_event",
    readOnly: false,
    parity: "partial",
    mapArgs: respondArgs,
    mapResult: (raw) => eventSummary(raw),
  },
];
