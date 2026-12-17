import { describe, expect, it } from "vitest";
import type { BridgedToolAdapter } from "../../src/bridge/adapter.js";
import { CalendarWriteAdapters } from "../../src/bridge/adapters/calendar-write.js";

function byLocalName(localName: string): BridgedToolAdapter {
  const found = CalendarWriteAdapters.find((candidate) => candidate.localName === localName);
  if (found === undefined) throw new Error(`Adapter ${localName} is not exported`);
  return found;
}

const create = byLocalName("google_calendar_create_event");
const update = byLocalName("google_calendar_update_event");
const remove = byLocalName("google_calendar_delete_event");
const respond = byLocalName("google_calendar_respond");

describe("Calendar write adapters", () => {
  it("exports the mapped writes and marks delete v1-only", () => {
    expect(CalendarWriteAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_calendar_create_event", "create_event"],
      ["google_calendar_update_event", "update_event"],
      ["google_calendar_delete_event", "delete_event"],
      ["google_calendar_respond", "respond_to_event"],
    ]);
    expect(
      CalendarWriteAdapters.every((entry) => !entry.readOnly && entry.parity === "partial"),
    ).toBe(true);
    expect(remove.v1Only).toBe(true);
    expect(CalendarWriteAdapters.filter((entry) => entry.v1Only === true)).toHaveLength(1);
  });

  it("maps a timed event and the values that differ from the local names", () => {
    expect(
      create.mapArgs({
        summary: "Standup",
        start: "2026-12-14T10:00:00-07:00",
        end: "2026-12-14T10:30:00-07:00",
        description: "Daily",
        location: "Room 1",
        attendees: ["a@example.com", "b@example.com"],
        timeZone: "America/Denver",
        recurrence: ["RRULE:FREQ=WEEKLY"],
        reminderMethod: "email",
        reminderMinutes: 30,
        sendUpdates: "externalOnly",
        transparency: "transparent",
        colorId: "7",
      }),
    ).toEqual({
      summary: "Standup",
      startTime: "2026-12-14T10:00:00-07:00",
      endTime: "2026-12-14T10:30:00-07:00",
      attendees: [{ email: "a@example.com" }, { email: "b@example.com" }],
      overrideReminders: [{ method: "email", minutes: 30 }],
      description: "Daily",
      location: "Room 1",
      timeZone: "America/Denver",
      colorId: "7",
      recurrenceData: ["RRULE:FREQ=WEEKLY"],
      notificationLevel: "EXTERNAL_ONLY",
      availability: "AVAILABILITY_FREE",
    });
  });

  it("maps an all-day event and the calendar", () => {
    expect(
      create.mapArgs({
        summary: "Holiday",
        start: "2026-12-24",
        end: "2026-12-26",
        calendarId: "team@example.com",
        remindersUseDefault: true,
      }),
    ).toEqual({
      summary: "Holiday",
      startTime: "2026-12-24",
      endTime: "2026-12-26",
      allDay: true,
      useDefaultReminders: true,
      notificationLevel: "EXTERNAL_ONLY",
      calendarId: "team@example.com",
    });
  });

  it("refuses mixed date forms and a recurring event without a time zone", () => {
    expect(() =>
      create.mapArgs({ summary: "x", start: "2026-12-24", end: "2026-12-24T10:00:00" }),
    ).toThrow(/both be dates/);
    expect(() =>
      create.mapArgs({
        summary: "x",
        start: "2026-12-14T10:00:00-07:00",
        end: "2026-12-14T10:30:00-07:00",
        recurrence: ["RRULE:FREQ=WEEKLY"],
      }),
    ).toThrow(/timeZone/);
  });

  it("maps an update without a full attendee list or recurrence", () => {
    expect(
      update.mapArgs({
        eventId: "e1",
        summary: "Renamed",
        start: "2026-12-14T11:00:00-07:00",
        sendUpdates: "none",
        transparency: "opaque",
      }),
    ).toEqual({
      eventId: "e1",
      startTime: "2026-12-14T11:00:00-07:00",
      summary: "Renamed",
      notificationLevel: "NONE",
      availability: "AVAILABILITY_BUSY",
    });
    expect(() => update.mapArgs({ eventId: "e1", attendees: ["a@example.com"] })).toThrow(
      /add and remove attendees/,
    );
    expect(() => update.mapArgs({ eventId: "e1", recurrence: ["RRULE:FREQ=DAILY"] })).toThrow(
      /recurrence/,
    );
    expect(() => update.mapArgs({ eventId: "e1", end: "2026-12-14T12:00:00-07:00" })).toThrow(
      /start and end/,
    );
    expect(() => update.mapArgs({ eventId: "e1", start: "2026-12-14" })).toThrow(
      /lone all-day start/,
    );
    expect(() => update.mapArgs({ eventId: "e1", timeZone: "America/New_York" })).toThrow(
      /Pass a start \(an end is optional\)/,
    );
    expect(
      update.mapArgs({
        eventId: "e1",
        start: "2026-12-14T11:00:00-07:00",
        timeZone: "America/New_York",
      }),
    ).toMatchObject({ startTime: "2026-12-14T11:00:00-07:00", timeZone: "America/New_York" });
  });

  it("deletes with the REST notification default", () => {
    expect(remove.mapArgs({ eventId: "e1" })).toEqual({
      eventId: "e1",
      notificationLevel: "EXTERNAL_ONLY",
    });
    expect(remove.mapResult?.({ id: "e1", status: "cancelled" }, { eventId: "e1" })).toEqual({
      status: "deleted",
      eventId: "e1",
    });
    expect(remove.mapResult?.({ id: "e1", status: "deleted" }, { eventId: "e1" })).toEqual({
      status: "deleted",
      eventId: "e1",
    });
    expect(remove.mapResult?.({}, { eventId: "e1" })).toEqual({
      status: "unconfirmed",
      eventId: "e1",
      warning: expect.stringMatching(/cancelled status/),
    });
    expect(remove.mapResult?.({ id: "e2", status: "cancelled" }, { eventId: "e1" })).toEqual({
      status: "unconfirmed",
      eventId: "e1",
      warning: expect.stringMatching(/different event id/),
    });
  });

  it("responds as the signed-in account and refuses an attendee selector", () => {
    expect(respond.mapArgs({ eventId: "e1", responseStatus: "accepted" })).toEqual({
      eventId: "e1",
      responseStatus: "accepted",
      notificationLevel: "EXTERNAL_ONLY",
    });
    expect(
      respond.mapArgs({ eventId: "e1", responseStatus: "declined", sendUpdates: "all" }),
    ).toMatchObject({ notificationLevel: "ALL" });
    expect(() =>
      respond.mapArgs({ eventId: "e1", responseStatus: "accepted", email: "a@example.com" }),
    ).toThrow(/attendee/);
  });

  it("reads a Meet link out of conference data when the result carries it", () => {
    expect(
      create.mapResult?.({
        id: "e1",
        conferenceData: {
          entryPoints: [
            { entryPointType: "phone", uri: "tel:+1" },
            { entryPointType: "video", uri: "https://meet.google.com/abc-defg-hij" },
          ],
        },
      }),
    ).toMatchObject({ hangoutLink: "https://meet.google.com/abc-defg-hij" });
  });

  it("normalizes upstream range and reminder fields to the local summary", () => {
    expect(
      create.mapResult?.({
        id: "e1",
        summary: "Standup",
        startTime: "2026-12-14T10:00:00-07:00",
        endTime: "2026-12-14T10:30:00-07:00",
        timeZone: "America/Denver",
        overrideReminders: [{ method: "popup", minutes: 10 }],
      }),
    ).toEqual({
      id: "e1",
      summary: "Standup",
      start: { dateTime: "2026-12-14T10:00:00-07:00", timeZone: "America/Denver" },
      end: { dateTime: "2026-12-14T10:30:00-07:00", timeZone: "America/Denver" },
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 10 }] },
    });
  });

  it("maps upstream availability and link host to the REST summary values", () => {
    const htmlLink = "https://calendar.google.com/calendar/event?eid=abc";
    expect(create.mapResult?.({ id: "e1", htmlLink, availability: "AVAILABILITY_FREE" })).toEqual({
      id: "e1",
      htmlLink: "https://www.google.com/calendar/event?eid=abc",
      transparency: "transparent",
    });
    expect(create.mapResult?.({ id: "e1", htmlLink, availability: "AVAILABILITY_BUSY" })).toEqual({
      id: "e1",
      htmlLink: "https://www.google.com/calendar/event?eid=abc",
    });
  });
});
