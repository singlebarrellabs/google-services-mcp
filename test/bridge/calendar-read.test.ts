import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { executeBridgedTool } from "../../src/bridge/adapter.js";
import { CalendarReadAdapters } from "../../src/bridge/adapters/calendar-read.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import {
  type MockGoogleMcp,
  type MockGoogleMcpTool,
  startMockGoogleMcp,
} from "../helpers/mock-google-mcp.js";

let mock: MockGoogleMcp | undefined;
let pool: BridgeClientPool | undefined;

afterEach(async () => {
  delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
  await pool?.closeAll();
  await mock?.close();
  pool = undefined;
  mock = undefined;
});

function adapterFor(localName: string) {
  const adapter = CalendarReadAdapters.find((entry) => entry.localName === localName);
  if (adapter === undefined) throw new Error(`No Calendar adapter for ${localName}`);
  return adapter;
}

function jsonResult(payload: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

/** Run one adapter end to end against the mock endpoint. */
async function bridge(
  localName: string,
  args: Record<string, unknown>,
  tools: MockGoogleMcpTool[],
): Promise<CallToolResult> {
  mock = await startMockGoogleMcp({ tools });
  pool = new BridgeClientPool({ getAccessToken: async () => "token" });
  process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
    gmail: mock.url,
    calendar: mock.url,
  });
  return executeBridgedTool(adapterFor(localName), args, {
    pool,
    variant: "v1",
    resolveAccountName: async (name) => name ?? "default",
  });
}

describe("calendar read adapters", () => {
  it("exposes exactly the four story tools", () => {
    expect(CalendarReadAdapters.map((entry) => entry.localName)).toEqual([
      "google_calendar_list_calendars",
      "google_calendar_list_events",
      "google_calendar_get_event",
      "google_calendar_free_busy",
    ]);
    expect(new Set(CalendarReadAdapters.map((entry) => entry.domain))).toEqual(
      new Set(["calendar"]),
    );
    expect(CalendarReadAdapters.every((entry) => entry.readOnly)).toBe(true);
  });

  it("maps list_calendars pageToken and reshapes to the local page", () => {
    const { mapArgs, mapResult } = adapterFor("google_calendar_list_calendars");
    expect(mapArgs({ pageToken: "p1", account: "work" })).toEqual({ pageToken: "p1" });
    expect(mapArgs({ account: "work" })).toEqual({});
    expect(mapResult?.({ calendars: [{ id: "primary" }], nextPageToken: "n" }, {})).toEqual({
      items: [{ id: "primary" }],
      nextPageToken: "n",
    });
  });

  it("maps list_events onto the measured startTime/endTime/fullText names", () => {
    expect(
      adapterFor("google_calendar_list_events").mapArgs({
        account: "work",
        timeMin: "2026-01-01T00:00:00Z",
        timeMax: "2026-01-08T00:00:00Z",
        maxResults: 10,
        q: "standup",
        calendarId: "team@example.com",
        pageToken: "e2",
      }),
    ).toEqual({
      startTime: "2026-01-01T00:00:00Z",
      endTime: "2026-01-08T00:00:00Z",
      pageSize: 10,
      fullText: "standup",
      calendarId: "team@example.com",
      pageToken: "e2",
    });
  });

  it("defaults list_events to the local 25-event page and drops an empty query", () => {
    expect(adapterFor("google_calendar_list_events").mapArgs({ q: "" })).toEqual({ pageSize: 25 });
  });

  it("reshapes the event page to the local items shape", () => {
    expect(
      adapterFor("google_calendar_list_events").mapResult?.(
        { events: [{ id: "e1" }], nextPageToken: "n" },
        {},
      ),
    ).toEqual({ items: [{ id: "e1" }], nextPageToken: "n" });
  });

  it("maps get_event one-to-one and omits an absent calendarId", () => {
    const { mapArgs } = adapterFor("google_calendar_get_event");
    expect(mapArgs({ eventId: "e1", calendarId: "c1", account: "work" })).toEqual({
      eventId: "e1",
      calendarId: "c1",
    });
    expect(mapArgs({ eventId: "e1" })).toEqual({ eventId: "e1" });
  });

  it("maps free_busy items onto suggest_time attendeeEmails", () => {
    expect(
      adapterFor("google_calendar_free_busy").mapArgs({
        timeMin: "2026-01-01T09:00:00Z",
        timeMax: "2026-01-01T17:00:00Z",
        items: ["a@example.com", "b@example.com"],
        timeZone: "America/Los_Angeles",
        account: "work",
      }),
    ).toEqual({
      attendeeEmails: ["a@example.com", "b@example.com"],
      startTime: "2026-01-01T09:00:00Z",
      endTime: "2026-01-01T17:00:00Z",
      timeZone: "America/Los_Angeles",
    });
  });

  it("refuses free_busy without items instead of guessing the primary calendar", () => {
    const { mapArgs } = adapterFor("google_calendar_free_busy");
    expect(() =>
      mapArgs({ timeMin: "2026-01-01T09:00:00Z", timeMax: "2026-01-01T17:00:00Z" }),
    ).toThrow(/attendee emails/i);
    expect(() =>
      mapArgs({
        timeMin: "2026-01-01T09:00:00Z",
        timeMax: "2026-01-01T17:00:00Z",
        items: [],
      }),
    ).toThrow(/attendee emails/i);
  });
});

describe("calendar read end-to-end", () => {
  it("bridges google_calendar_list_calendars through list_calendars", async () => {
    const result = await bridge("google_calendar_list_calendars", { pageToken: "p1" }, [
      {
        name: "list_calendars",
        inputSchema: { pageSize: z.number().optional(), pageToken: z.string().optional() },
        handler: () => jsonResult({ calendars: [{ id: "primary" }], nextPageToken: "n" }),
      },
    ]);

    expect(mock?.calls[0]?.name).toBe("list_calendars");
    expect(mock?.calls[0]?.args).toEqual({ pageToken: "p1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      items: [{ id: "primary" }],
      nextPageToken: "n",
    });
  });

  it("bridges google_calendar_list_events through list_events", async () => {
    const result = await bridge(
      "google_calendar_list_events",
      {
        timeMin: "2026-01-01T00:00:00Z",
        timeMax: "2026-01-08T00:00:00Z",
        maxResults: 10,
        q: "standup",
        calendarId: "team@example.com",
      },
      [
        {
          name: "list_events",
          inputSchema: {
            calendarId: z.string().optional(),
            startTime: z.string().optional(),
            endTime: z.string().optional(),
            pageSize: z.number().optional(),
            pageToken: z.string().optional(),
            fullText: z.string().optional(),
          },
          handler: () => jsonResult({ events: [{ id: "e1" }], nextPageToken: "n" }),
        },
      ],
    );

    expect(mock?.calls[0]?.name).toBe("list_events");
    expect(mock?.calls[0]?.args).toEqual({
      startTime: "2026-01-01T00:00:00Z",
      endTime: "2026-01-08T00:00:00Z",
      pageSize: 10,
      fullText: "standup",
      calendarId: "team@example.com",
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      items: [{ id: "e1" }],
      nextPageToken: "n",
    });
  });

  it("bridges google_calendar_get_event through get_event", async () => {
    const result = await bridge(
      "google_calendar_get_event",
      { eventId: "e1", calendarId: "team@example.com" },
      [
        {
          name: "get_event",
          inputSchema: { eventId: z.string(), calendarId: z.string().optional() },
          handler: () =>
            jsonResult({ id: "e1", summary: "Standup", calendarId: "team@example.com" }),
        },
      ],
    );

    expect(mock?.calls[0]?.name).toBe("get_event");
    expect(mock?.calls[0]?.args).toEqual({
      eventId: "e1",
      calendarId: "team@example.com",
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      id: "e1",
      summary: "Standup",
      calendarId: "team@example.com",
    });
  });

  it("bridges google_calendar_free_busy through suggest_time with attendeeEmails", async () => {
    const result = await bridge(
      "google_calendar_free_busy",
      {
        timeMin: "2026-01-01T09:00:00Z",
        timeMax: "2026-01-01T17:00:00Z",
        items: ["a@example.com"],
        timeZone: "America/Los_Angeles",
      },
      [
        {
          name: "suggest_time",
          inputSchema: {
            attendeeEmails: z.array(z.string()),
            startTime: z.string(),
            endTime: z.string(),
            timeZone: z.string().optional(),
            durationMinutes: z.number().optional(),
          },
          handler: () =>
            jsonResult({
              timeSlots: [{ start: { dateTime: "2026-01-01T10:00:00-08:00" } }],
              omittedAttendees: ["b@example.com"],
            }),
        },
      ],
    );

    expect(mock?.calls[0]?.name).toBe("suggest_time");
    expect(mock?.calls[0]?.args).toEqual({
      attendeeEmails: ["a@example.com"],
      startTime: "2026-01-01T09:00:00Z",
      endTime: "2026-01-01T17:00:00Z",
      timeZone: "America/Los_Angeles",
    });
    // The upstream suggestion payload is passed through as-is: it is not the
    // REST tool's per-calendar busy map.
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      timeSlots: [{ start: { dateTime: "2026-01-01T10:00:00-08:00" } }],
      omittedAttendees: ["b@example.com"],
    });
  });
});
