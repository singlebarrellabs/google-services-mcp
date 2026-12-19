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
  it("exposes the Calendar read tools including list_events", () => {
    expect(CalendarReadAdapters.map((entry) => entry.localName)).toEqual([
      "google_calendar_list_events",
      "google_calendar_list_calendars",
      "google_calendar_get_event",
    ]);
    expect(new Set(CalendarReadAdapters.map((entry) => entry.domain))).toEqual(
      new Set(["calendar"]),
    );
    expect(CalendarReadAdapters.every((entry) => entry.readOnly)).toBe(true);
  });

  it("maps list_events arguments and reshapes events to the local page", () => {
    const { mapArgs, mapResult } = adapterFor("google_calendar_list_events");
    expect(
      mapArgs({
        calendarId: "primary",
        timeMin: "2026-12-19T00:00:00Z",
        timeMax: "2026-12-20T00:00:00Z",
        maxResults: 10,
        q: "standup",
        pageToken: "p1",
        account: "work",
      }),
    ).toEqual({
      calendarId: "primary",
      startTime: "2026-12-19T00:00:00Z",
      endTime: "2026-12-20T00:00:00Z",
      pageSize: 10,
      fullText: "standup",
      pageToken: "p1",
      orderBy: "startTime",
    });
    expect(mapArgs({})).toEqual({ pageSize: 25, orderBy: "startTime" });
    expect(
      mapResult?.(
        {
          events: [
            {
              id: "e1",
              summary: "Standup",
              start: { dateTime: "2026-12-19T17:00:00Z", timeZone: "America/Denver" },
              end: { dateTime: "2026-12-19T18:00:00Z", timeZone: "America/Denver" },
            },
          ],
          nextPageToken: "n1",
        },
        {},
      ),
    ).toEqual({
      items: [
        {
          id: "e1",
          summary: "Standup",
          start: { dateTime: "2026-12-19T10:00:00-07:00", timeZone: "America/Denver" },
          end: { dateTime: "2026-12-19T11:00:00-07:00", timeZone: "America/Denver" },
        },
      ],
      nextPageToken: "n1",
    });
  });

  it("maps list_calendars pageToken and reshapes to the local page", () => {
    const { mapArgs, mapResult } = adapterFor("google_calendar_list_calendars");
    expect(mapArgs({ pageToken: "p1", account: "work" })).toEqual({ pageToken: "p1" });
    expect(mapArgs({ account: "work" })).toEqual({});
    expect(
      mapResult?.(
        {
          calendars: [{ id: "primary", summary: "Me", timeZone: "UTC" }],
          nextPageToken: "n",
        },
        {},
      ),
    ).toEqual({
      items: [{ id: "primary", summary: "Me" }],
      nextPageToken: "n",
    });
  });

  it("maps get_event one-to-one and omits an absent calendarId", () => {
    const { mapArgs } = adapterFor("google_calendar_get_event");
    expect(mapArgs({ eventId: "e1", calendarId: "c1", account: "work" })).toEqual({
      eventId: "e1",
      calendarId: "c1",
    });
    expect(mapArgs({ eventId: "e1" })).toEqual({ eventId: "e1" });
  });

  it("maps upstream event fields to the REST summary shape", () => {
    const { mapResult } = adapterFor("google_calendar_get_event");
    expect(
      mapResult?.(
        {
          id: "e1",
          summary: "Standup",
          start: { dateTime: "2026-12-20T17:00:00Z", timeZone: "America/Denver" },
          end: { dateTime: "2026-12-20T18:00:00Z", timeZone: "America/Denver" },
          htmlLink: "https://calendar.google.com/calendar/event?eid=abc",
          availability: "AVAILABILITY_FREE",
          overrideReminders: [{ method: "popup", minutes: 15 }],
          colorId: "5",
          created: "2026-12-17T00:00:00Z",
          visibility: "default",
        },
        {},
      ),
    ).toEqual({
      id: "e1",
      summary: "Standup",
      start: { dateTime: "2026-12-20T10:00:00-07:00", timeZone: "America/Denver" },
      end: { dateTime: "2026-12-20T11:00:00-07:00", timeZone: "America/Denver" },
      htmlLink: "https://www.google.com/calendar/event?eid=abc",
      reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }] },
      transparency: "transparent",
      colorId: "5",
    });
    expect(
      mapResult?.(
        {
          id: "e2",
          start: { date: "2026-12-20" },
          end: { date: "2026-12-21" },
          availability: "AVAILABILITY_BUSY",
        },
        {},
      ),
    ).toEqual({
      id: "e2",
      start: { date: "2026-12-20" },
      end: { date: "2026-12-21" },
    });
    expect(
      mapResult?.(
        {
          id: "e3",
          start: { dateTime: "2026-12-20T10:00:00Z", timeZone: "UTC" },
          useDefaultReminders: true,
        },
        {},
      ),
    ).toMatchObject({
      start: { dateTime: "2026-12-20T10:00:00Z", timeZone: "UTC" },
      reminders: { useDefault: true },
    });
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

  it("bridges google_calendar_get_event through get_event", async () => {
    const result = await bridge(
      "google_calendar_get_event",
      { eventId: "e1", calendarId: "team@example.com" },
      [
        {
          name: "get_event",
          inputSchema: { eventId: z.string(), calendarId: z.string().optional() },
          handler: () =>
            jsonResult({
              id: "e1",
              summary: "Standup",
              start: { dateTime: "2026-12-20T17:00:00Z", timeZone: "America/Denver" },
              end: { dateTime: "2026-12-20T18:00:00Z", timeZone: "America/Denver" },
              calendarId: "team@example.com",
            }),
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
      start: { dateTime: "2026-12-20T10:00:00-07:00", timeZone: "America/Denver" },
      end: { dateTime: "2026-12-20T11:00:00-07:00", timeZone: "America/Denver" },
    });
  });
});
