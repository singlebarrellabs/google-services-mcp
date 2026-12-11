import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { executeBridgedTool } from "../../src/bridge/adapter.js";
import { GmailReadAdapters } from "../../src/bridge/adapters/gmail-read.js";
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
  const adapter = GmailReadAdapters.find((entry) => entry.localName === localName);
  if (adapter === undefined) throw new Error(`No Gmail adapter for ${localName}`);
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

describe("gmail read adapters", () => {
  it("exposes exactly the eight story tools", () => {
    expect(GmailReadAdapters.map((entry) => entry.localName)).toEqual([
      "google_gmail_list",
      "google_gmail_get",
      "google_gmail_threads_list",
      "google_gmail_threads_get",
      "google_gmail_drafts_list",
      "google_gmail_drafts_get",
      "google_gmail_labels_list",
      "google_gmail_filters_list",
    ]);
    expect(new Set(GmailReadAdapters.map((entry) => entry.domain))).toEqual(new Set(["gmail"]));
    expect(GmailReadAdapters.every((entry) => entry.readOnly)).toBe(true);
  });

  it("maps gmail_list to search_threads names and drops local-only fields", () => {
    expect(
      adapterFor("google_gmail_list").mapArgs({
        account: "work",
        query: "from:bob",
        maxResults: 10,
        pageToken: "p2",
      }),
    ).toEqual({ pageSize: 10, query: "from:bob", pageToken: "p2" });
  });

  it("clamps maxResults to the measured 50-thread page cap and defaults to 25", () => {
    const { mapArgs } = adapterFor("google_gmail_list");
    expect(mapArgs({ maxResults: 100 })).toEqual({ pageSize: 50 });
    expect(mapArgs({})).toEqual({ pageSize: 25 });
  });

  it("omits an empty query so Gmail lists everything", () => {
    expect(adapterFor("google_gmail_list").mapArgs({ query: "" })).toEqual({ pageSize: 25 });
  });

  it("maps gmail_get id to messageId", () => {
    expect(adapterFor("google_gmail_get").mapArgs({ id: "m1", account: "work" })).toEqual({
      messageId: "m1",
    });
  });

  it("maps gmail_threads_list like gmail_list", () => {
    expect(
      adapterFor("google_gmail_threads_list").mapArgs({
        query: "label:inbox",
        maxResults: 5,
        pageToken: "t",
        account: "work",
      }),
    ).toEqual({ pageSize: 5, query: "label:inbox", pageToken: "t" });
  });

  it("translates local thread formats to the measured messageFormat enum", () => {
    const { mapArgs } = adapterFor("google_gmail_threads_get");
    expect(mapArgs({ id: "t1", format: "full" })).toEqual({
      threadId: "t1",
      messageFormat: "FULL_CONTENT",
    });
    expect(mapArgs({ id: "t1", format: "metadata" })).toEqual({
      threadId: "t1",
      messageFormat: "METADATA_ONLY",
    });
    expect(mapArgs({ id: "t1", format: "minimal" })).toEqual({
      threadId: "t1",
      messageFormat: "MINIMAL",
    });
    // The local tool documents `full` as the default.
    expect(mapArgs({ id: "t1" })).toEqual({ threadId: "t1", messageFormat: "FULL_CONTENT" });
  });

  it("maps drafts_list to list_drafts with the same page cap", () => {
    expect(
      adapterFor("google_gmail_drafts_list").mapArgs({ maxResults: 100, pageToken: "d" }),
    ).toEqual({ pageSize: 50, pageToken: "d" });
  });

  it("maps drafts_get id to draftId", () => {
    expect(adapterFor("google_gmail_drafts_get").mapArgs({ id: "d1" })).toEqual({
      draftId: "d1",
    });
  });

  it("sends no arguments to list_labels", () => {
    expect(adapterFor("google_gmail_labels_list").mapArgs({ account: "work" })).toEqual({});
  });

  it("asks list_filters for the largest page the upstream allows", () => {
    expect(adapterFor("google_gmail_filters_list").mapArgs({ account: "work" })).toEqual({
      pageSize: 50,
    });
  });

  it("reshapes thread and draft pages to the local items shape", () => {
    expect(
      adapterFor("google_gmail_list").mapResult?.(
        { threads: [{ id: "t1" }], nextPageToken: "n" },
        {},
      ),
    ).toEqual({ items: [{ id: "t1" }], nextPageToken: "n" });
    expect(adapterFor("google_gmail_drafts_list").mapResult?.({ drafts: [] }, {})).toEqual({
      items: [],
    });
  });

  it("returns labels as the local array, not the upstream wrapper", () => {
    expect(
      adapterFor("google_gmail_labels_list").mapResult?.({ labels: [{ id: "INBOX" }] }, {}),
    ).toEqual([{ id: "INBOX" }]);
  });
});

describe("gmail read end-to-end", () => {
  it("bridges google_gmail_list through search_threads", async () => {
    const result = await bridge(
      "google_gmail_list",
      { account: "acct", query: "from:bob", maxResults: 10 },
      [
        {
          name: "search_threads",
          inputSchema: {
            query: z.string().optional(),
            pageSize: z.number().optional(),
            pageToken: z.string().optional(),
          },
          handler: () => jsonResult({ threads: [{ id: "t1" }], nextPageToken: "next" }),
        },
      ],
    );

    expect(mock?.calls[0]?.name).toBe("search_threads");
    expect(mock?.calls[0]?.args).toEqual({ pageSize: 10, query: "from:bob" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      items: [{ id: "t1" }],
      nextPageToken: "next",
    });
  });

  it("bridges google_gmail_get through get_message", async () => {
    const result = await bridge("google_gmail_get", { account: "acct", id: "m1" }, [
      {
        name: "get_message",
        inputSchema: { messageId: z.string(), messageFormat: z.string().optional() },
        handler: () =>
          jsonResult({
            id: "m1",
            subject: "Hello",
            sender: { displayName: "Bob", emailAddress: "bob@example.com" },
            plaintextBody: "hi",
          }),
      },
    ]);

    expect(mock?.calls[0]?.name).toBe("get_message");
    expect(mock?.calls[0]?.args).toEqual({ messageId: "m1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      id: "m1",
      labelIds: [],
      from: "Bob <bob@example.com>",
      subject: "Hello",
      body: "hi",
      hasAttachments: false,
      attachments: [],
    });
  });

  it("bridges google_gmail_threads_list through search_threads", async () => {
    const result = await bridge(
      "google_gmail_threads_list",
      { account: "acct", query: "label:inbox", maxResults: 5 },
      [
        {
          name: "search_threads",
          inputSchema: {
            query: z.string().optional(),
            pageSize: z.number().optional(),
            pageToken: z.string().optional(),
          },
          handler: () => jsonResult({ threads: [{ id: "t2" }] }),
        },
      ],
    );

    expect(mock?.calls[0]?.name).toBe("search_threads");
    expect(mock?.calls[0]?.args).toEqual({ pageSize: 5, query: "label:inbox" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ items: [{ id: "t2" }] });
  });

  it("bridges google_gmail_threads_get through get_thread with the translated format", async () => {
    const result = await bridge("google_gmail_threads_get", { id: "t1", format: "metadata" }, [
      {
        name: "get_thread",
        inputSchema: { threadId: z.string(), messageFormat: z.string().optional() },
        handler: () => jsonResult({ id: "t1", messageCount: 2, messages: [] }),
      },
    ]);

    expect(mock?.calls[0]?.name).toBe("get_thread");
    expect(mock?.calls[0]?.args).toEqual({ threadId: "t1", messageFormat: "METADATA_ONLY" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      id: "t1",
      messages: [],
    });
  });

  it("bridges google_gmail_drafts_list through list_drafts", async () => {
    const result = await bridge("google_gmail_drafts_list", { maxResults: 7, pageToken: "d2" }, [
      {
        name: "list_drafts",
        inputSchema: {
          pageSize: z.number().optional(),
          pageToken: z.string().optional(),
        },
        handler: () => jsonResult({ drafts: [{ id: "d1" }] }),
      },
    ]);

    expect(mock?.calls[0]?.name).toBe("list_drafts");
    expect(mock?.calls[0]?.args).toEqual({ pageSize: 7, pageToken: "d2" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ items: [{ id: "d1" }] });
  });

  it("bridges google_gmail_drafts_get through get_draft", async () => {
    const result = await bridge("google_gmail_drafts_get", { id: "d1" }, [
      {
        name: "get_draft",
        inputSchema: { draftId: z.string(), messageFormat: z.string().optional() },
        handler: () => jsonResult({ id: "d1", messageId: "m1" }),
      },
    ]);

    expect(mock?.calls[0]?.name).toBe("get_draft");
    expect(mock?.calls[0]?.args).toEqual({ draftId: "d1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      draftId: "d1",
      id: "m1",
      labelIds: [],
      body: "",
      hasAttachments: false,
      attachments: [],
    });
  });

  it("bridges google_gmail_labels_list through list_labels and unwraps the array", async () => {
    const result = await bridge("google_gmail_labels_list", {}, [
      {
        name: "list_labels",
        handler: () => jsonResult({ labels: [{ id: "INBOX", name: "INBOX" }] }),
      },
    ]);

    expect(mock?.calls[0]?.name).toBe("list_labels");
    expect(mock?.calls[0]?.args).toEqual({});
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual([{ id: "INBOX", name: "INBOX" }]);
  });

  it("bridges google_gmail_filters_list through list_filters", async () => {
    const result = await bridge("google_gmail_filters_list", {}, [
      {
        name: "list_filters",
        inputSchema: { pageSize: z.number().optional(), pageToken: z.string().optional() },
        handler: () => jsonResult({ filters: [{ id: "f1" }], nextPageToken: "f2" }),
      },
    ]);

    expect(mock?.calls[0]?.name).toBe("list_filters");
    expect(mock?.calls[0]?.args).toEqual({ pageSize: 50 });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      filters: [{ id: "f1" }],
      nextPageToken: "f2",
    });
  });
});
