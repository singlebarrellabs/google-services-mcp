import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { type BridgedToolAdapter, executeBridgedTool } from "../../src/bridge/adapter.js";
import { ContactsReadAdapters } from "../../src/bridge/adapters/contacts-read.js";
import { TasksReadAdapters } from "../../src/bridge/adapters/tasks-read.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import {
  type MockGoogleMcp,
  type MockGoogleMcpTool,
  startMockGoogleMcp,
} from "../helpers/mock-google-mcp.js";

const TOKEN = "bridge-test-token";

function byLocalName(adapters: BridgedToolAdapter[], localName: string): BridgedToolAdapter {
  const found = adapters.find((candidate) => candidate.localName === localName);
  if (found === undefined) throw new Error(`Adapter ${localName} is not exported`);
  return found;
}

const tasksListLists = byLocalName(TasksReadAdapters, "google_tasks_list_lists");
const tasksList = byLocalName(TasksReadAdapters, "google_tasks_list");
const contactsSearch = byLocalName(ContactsReadAdapters, "google_contacts_search");
const contactsGet = byLocalName(ContactsReadAdapters, "google_contacts_get");
const contactsList = byLocalName(ContactsReadAdapters, "google_contacts_list");

describe("Tasks read adapters", () => {
  it("exports the two read-only Tasks tools bound to their upstream names", () => {
    expect(TasksReadAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_tasks_list_lists", "list_task_lists"],
      ["google_tasks_list", "list_tasks"],
    ]);
    expect(TasksReadAdapters.every((entry) => entry.readOnly && entry.domain === "tasks")).toBe(
      true,
    );
  });

  it("maps list_lists to an empty request and rejects pageToken, which upstream does not take", () => {
    expect(tasksListLists.mapArgs({ account: "work" })).toEqual({});
    expect(() => tasksListLists.mapArgs({ pageToken: "p1" })).toThrow(/pageToken/);
  });

  it("maps list_tasks tasklistId into filter.taskListId and keeps pageToken", () => {
    expect(tasksList.mapArgs({ account: "work", tasklistId: "list-1", pageToken: "p2" })).toEqual({
      filter: { taskListId: "list-1" },
      pageToken: "p2",
    });
    expect(tasksList.mapArgs({ account: "work" })).toEqual({});
  });

  it("fails closed on deadline filters the upstream list_tasks cannot express", () => {
    expect(() => tasksList.mapArgs({ dueBefore: "2026-12-31T00:00:00Z" })).toThrow(/dueBefore/);
    expect(() => tasksList.mapArgs({ dueAfter: "2026-01-01T00:00:00Z" })).toThrow(/dueAfter/);
  });
});

describe("Contacts read adapters", () => {
  it("exports the three read-only Contacts tools, all bound to search_contacts", () => {
    expect(ContactsReadAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_contacts_search", "search_contacts"],
      ["google_contacts_get", "search_contacts"],
      ["google_contacts_list", "search_contacts"],
    ]);
    expect(
      ContactsReadAdapters.every((entry) => entry.readOnly && entry.domain === "contacts"),
    ).toBe(true);
  });

  it("maps a search query straight through and drops the local account", () => {
    expect(contactsSearch.mapArgs({ query: "ada", account: "work" })).toEqual({ query: "ada" });
  });

  it("maps get resourceName to search text because upstream has no ID lookup", () => {
    expect(contactsGet.mapArgs({ resourceName: "people/c123", account: "work" })).toEqual({
      query: "people/c123",
    });
  });

  it("maps list pageSize to a capped maxResults, omits query, and rejects pageToken", () => {
    expect(contactsList.mapArgs({ pageSize: 100, account: "work" })).toEqual({ maxResults: 30 });
    expect(contactsList.mapArgs({ pageSize: 7 })).toEqual({ maxResults: 7 });
    expect(contactsList.mapArgs({})).toEqual({ maxResults: 30 });
    expect(() => contactsList.mapArgs({ pageToken: "p1" })).toThrow(/pageToken/);
  });
});

describe("bridged Tasks and Contacts calls", () => {
  let mock: MockGoogleMcp | undefined;
  let pool: BridgeClientPool | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await pool?.closeAll();
    await mock?.close();
    pool = undefined;
    mock = undefined;
  });

  async function start(tools: MockGoogleMcpTool[]): Promise<MockGoogleMcp> {
    const started = await startMockGoogleMcp({ tools });
    mock = started;
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({
      tasks: started.url,
      contacts: started.url,
    });
    return started;
  }

  async function call(
    adapter: BridgedToolAdapter,
    args: Record<string, unknown>,
  ): Promise<{ content: { type: "text"; text: string }[] }> {
    pool = new BridgeClientPool({ getAccessToken: async () => TOKEN });
    return executeBridgedTool(adapter, args, {
      pool,
      variant: "v1",
      resolveAccountName: async (requested) => requested ?? "default",
    });
  }

  it("calls list_task_lists and wraps the upstream result", async () => {
    const started = await start([
      {
        name: "list_task_lists",
        inputSchema: { pageSize: z.number().optional() },
        handler: () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                taskLists: [{ id: "~default", title: "My Tasks" }],
                hasMoreItems: false,
              }),
            },
          ],
        }),
      },
    ]);

    const result = await call(tasksListLists, { account: "work" });

    expect(started.calls).toHaveLength(1);
    expect(started.calls[0]?.name).toBe("list_task_lists");
    expect(started.calls[0]?.args).toEqual({});
    expect(started.calls[0]?.authHeader).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      taskLists: [{ id: "~default", title: "My Tasks" }],
      hasMoreItems: false,
    });
  });

  it("calls list_tasks with the measured filter shape", async () => {
    const started = await start([
      {
        name: "list_tasks",
        inputSchema: {
          filter: z.object({ taskListId: z.string().optional() }).optional(),
          pageSize: z.number().optional(),
          pageToken: z.string().optional(),
        },
        handler: () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                tasks: [{ id: "t1", title: "Ship it" }],
                nextPageToken: "p2",
              }),
            },
          ],
        }),
      },
    ]);

    const result = await call(tasksList, {
      account: "work",
      tasklistId: "list-1",
      pageToken: "p1",
    });

    expect(started.calls[0]?.name).toBe("list_tasks");
    expect(started.calls[0]?.args).toEqual({
      filter: { taskListId: "list-1" },
      pageToken: "p1",
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      tasks: [{ id: "t1", title: "Ship it" }],
      nextPageToken: "p2",
    });
  });

  it("calls search_contacts for google_contacts_search", async () => {
    const started = await start([
      {
        name: "search_contacts",
        inputSchema: { query: z.string().optional(), maxResults: z.number().optional() },
        handler: () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                results: [{ name: "Ada Lovelace", email: "ada@example.com" }],
              }),
            },
          ],
        }),
      },
    ]);

    const result = await call(contactsSearch, { account: "work", query: "ada" });

    expect(started.calls[0]?.name).toBe("search_contacts");
    expect(started.calls[0]?.args).toEqual({ query: "ada" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      results: [{ name: "Ada Lovelace", email: "ada@example.com" }],
    });
  });

  it("calls search_contacts with the resource name for google_contacts_get", async () => {
    const started = await start([
      {
        name: "search_contacts",
        inputSchema: { query: z.string().optional(), maxResults: z.number().optional() },
        handler: () => ({ content: [{ type: "text", text: JSON.stringify({ results: [] }) }] }),
      },
    ]);

    const result = await call(contactsGet, { account: "work", resourceName: "people/c123" });

    expect(started.calls[0]?.name).toBe("search_contacts");
    expect(started.calls[0]?.args).toEqual({ query: "people/c123" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ results: [] });
  });

  it("calls search_contacts with capped maxResults for google_contacts_list", async () => {
    const started = await start([
      {
        name: "search_contacts",
        inputSchema: { query: z.string().optional(), maxResults: z.number().optional() },
        handler: () => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                results: [{ name: "Grace Hopper", email: "grace@example.com" }],
              }),
            },
          ],
        }),
      },
    ]);

    const result = await call(contactsList, { account: "work", pageSize: 7 });

    expect(started.calls[0]?.name).toBe("search_contacts");
    expect(started.calls[0]?.args).toEqual({ maxResults: 7 });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      results: [{ name: "Grace Hopper", email: "grace@example.com" }],
    });
  });
});
