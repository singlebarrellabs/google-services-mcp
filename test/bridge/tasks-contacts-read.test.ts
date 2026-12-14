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

const MCP_TASK_ID = "ReadTaskRaw00001";
const REST_TASK_ID = Buffer.from(MCP_TASK_ID, "utf8").toString("base64url");
const MCP_PARENT_ID = "ReadParentRaw001";
const REST_PARENT_ID = Buffer.from(MCP_PARENT_ID, "utf8").toString("base64url");
const MCP_LIST_ID = "ReadListRaw00001";
const REST_LIST_ID = Buffer.from(MCP_LIST_ID, "utf8").toString("base64url");
const UNRECOGNIZED_WARNING =
  "Google returned a Tasks id outside the observed raw-id shapes; it is shown unchanged and must not be reused on bridged Tasks writes.";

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
    expect(
      tasksList.mapArgs({ account: "work", tasklistId: REST_LIST_ID, pageToken: "p2" }),
    ).toEqual({
      filter: { taskListId: MCP_LIST_ID },
      pageToken: "p2",
    });
    expect(tasksList.mapArgs({ account: "work", tasklistId: "@default" })).toEqual({
      filter: { taskListId: "~default" },
    });
    expect(tasksList.mapArgs({ account: "work" })).toEqual({});
  });

  it("encodes the parent id from the measured key and the fallback key", () => {
    const confirmed = tasksList.mapResult?.(
      { tasks: [{ id: MCP_TASK_ID, title: "Sub", parentTaskId: MCP_PARENT_ID }] },
      {},
    );
    expect(confirmed).toEqual({
      items: [{ id: REST_TASK_ID, title: "Sub", status: "needsAction", parent: REST_PARENT_ID }],
    });
    const fallback = tasksList.mapResult?.(
      { tasks: [{ id: MCP_TASK_ID, title: "Sub", parent: MCP_PARENT_ID }] },
      {},
    );
    expect(fallback).toEqual({
      items: [{ id: REST_TASK_ID, title: "Sub", status: "needsAction", parent: REST_PARENT_ID }],
    });
  });

  it("leaves unrecognized ids unchanged with item and page warnings", () => {
    expect(tasksList.mapResult?.({ tasks: [{ id: "not-a-raw-id", title: "Odd" }] }, {})).toEqual({
      items: [
        {
          id: "not-a-raw-id",
          title: "Odd",
          status: "needsAction",
          warning: UNRECOGNIZED_WARNING,
        },
      ],
      warning: UNRECOGNIZED_WARNING,
    });
    expect(
      tasksListLists.mapResult?.({ taskLists: [{ id: "not-a-raw-id", title: "Odd List" }] }, {}),
    ).toEqual({
      items: [{ id: "not-a-raw-id", title: "Odd List", warning: UNRECOGNIZED_WARNING }],
      warning: UNRECOGNIZED_WARNING,
    });
  });

  it("fails closed on deadline filters the upstream list_tasks cannot express", () => {
    expect(() => tasksList.mapArgs({ dueBefore: "2026-12-31T00:00:00Z" })).toThrow(/dueBefore/);
    expect(() => tasksList.mapArgs({ dueAfter: "2026-01-01T00:00:00Z" })).toThrow(/dueAfter/);
  });
});

describe("Contacts read adapters", () => {
  it("exports the one compatible Contacts tool, bound to search_contacts", () => {
    expect(ContactsReadAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_contacts_search", "search_contacts"],
    ]);
    expect(
      ContactsReadAdapters.every((entry) => entry.readOnly && entry.domain === "contacts"),
    ).toBe(true);
  });

  it("keeps the local page size by asking for 25 results explicitly", () => {
    expect(contactsSearch.mapArgs({ query: "ada", account: "work" })).toEqual({
      query: "ada",
      maxResults: 25,
    });
    expect(contactsSearch.mapArgs({ query: "" })).toEqual({ maxResults: 25 });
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
                taskLists: [
                  { id: "~default", title: "My Tasks" },
                  { id: MCP_LIST_ID, title: "Work" },
                ],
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
      items: [
        { id: "~default", title: "My Tasks" },
        { id: REST_LIST_ID, title: "Work" },
      ],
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
                tasks: [{ id: MCP_TASK_ID, title: "Ship it", parentTaskId: MCP_PARENT_ID }],
                nextPageToken: "p2",
              }),
            },
          ],
        }),
      },
    ]);

    const result = await call(tasksList, {
      account: "work",
      tasklistId: REST_LIST_ID,
      pageToken: "p1",
    });

    expect(started.calls[0]?.name).toBe("list_tasks");
    expect(started.calls[0]?.args).toEqual({
      filter: { taskListId: MCP_LIST_ID },
      pageToken: "p1",
    });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      items: [
        {
          id: REST_TASK_ID,
          title: "Ship it",
          status: "needsAction",
          parent: REST_PARENT_ID,
        },
      ],
      nextPageToken: "p2",
    });
  });

  it("calls search_contacts for google_contacts_search", async () => {
    const started = await start([
      {
        name: "search_contacts",
        inputSchema: { query: z.string().optional(), maxResults: z.number().optional() },
        handler: (args) => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                results:
                  args.query === "nobody"
                    ? [{ name: "No Email" }]
                    : [{ name: "Ada Lovelace", email: "ada@example.com" }],
              }),
            },
          ],
        }),
      },
    ]);

    const result = await call(contactsSearch, { account: "work", query: "ada" });

    expect(started.calls[0]?.name).toBe("search_contacts");
    expect(started.calls[0]?.args).toEqual({ query: "ada", maxResults: 25 });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual([
      { name: "Ada Lovelace", emails: ["ada@example.com"] },
    ]);
    const withoutEmail = await call(contactsSearch, { account: "work", query: "nobody" });
    expect(JSON.parse(withoutEmail.content[0]?.text ?? "")).toEqual([{ name: "No Email" }]);
  });
});
