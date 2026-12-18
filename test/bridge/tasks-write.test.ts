import { afterEach, describe, expect, it } from "vitest";
import { type BridgedToolAdapter, executeBridgedTool } from "../../src/bridge/adapter.js";
import { TasksWriteAdapters } from "../../src/bridge/adapters/tasks-write.js";
import { BridgeClientPool } from "../../src/bridge/client.js";
import { type MockGoogleMcp, startMockGoogleMcp } from "../helpers/mock-google-mcp.js";

function byLocalName(localName: string): BridgedToolAdapter {
  const found = TasksWriteAdapters.find((candidate) => candidate.localName === localName);
  if (found === undefined) throw new Error(`Adapter ${localName} is not exported`);
  return found;
}

const createTask = byLocalName("google_tasks_create");
const updateTask = byLocalName("google_tasks_update");
const completeTask = byLocalName("google_tasks_complete");
const deleteTask = byLocalName("google_tasks_delete");
const createList = byLocalName("google_tasks_create_list");
const updateList = byLocalName("google_tasks_update_list");

// The MCP endpoint returns raw ids; the local tools use unpadded base64url.
const MCP_TASK_ID = "ShipTaskRaw00001";
const REST_TASK_ID = Buffer.from(MCP_TASK_ID, "utf8").toString("base64url");
const MCP_PARENT_ID = "ParentRaw0000001";
const REST_PARENT_ID = Buffer.from(MCP_PARENT_ID, "utf8").toString("base64url");
const MCP_LIST_ID = "ListRaw000000001";
const REST_LIST_ID = Buffer.from(MCP_LIST_ID, "utf8").toString("base64url");

const UNRECOGNIZED_WARNING =
  "Google returned a Tasks id outside the observed raw-id shapes; it is shown unchanged and must not be reused on bridged Tasks writes.";

const TASK = {
  id: MCP_TASK_ID,
  taskListId: MCP_LIST_ID,
  title: "Ship it",
  description: "notes",
  completed: false,
  link: "https://example.invalid",
  lastModified: "2026-12-12T00:00:00Z",
  deleted: false,
};

describe("Tasks write adapters", () => {
  it("exports six write adapters, marks delete v1-only and routes the list writes", () => {
    expect(TasksWriteAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_tasks_create", "create_task"],
      ["google_tasks_update", "update_task"],
      ["google_tasks_complete", "complete_task"],
      ["google_tasks_delete", "delete_task"],
      ["google_tasks_create_list", "create_task_list"],
      ["google_tasks_update_list", "update_task_list"],
    ]);
    expect(TasksWriteAdapters.every((entry) => !entry.readOnly)).toBe(true);
    expect(TasksWriteAdapters.filter((entry) => entry.parity === "partial")).toHaveLength(4);
    expect(createList.parity).toBe("exact");
    expect(updateList.parity).toBe("exact");
    expect(deleteTask.v1Only).toBe(true);
    expect(TasksWriteAdapters.filter((entry) => entry.v1Only === true)).toHaveLength(1);
  });

  it("maps create_task and leaves the default list implicit", () => {
    expect(
      createTask.mapArgs({ title: "Ship it", notes: "notes", tasklistId: REST_LIST_ID }),
    ).toEqual({
      title: "Ship it",
      description: "notes",
      taskListId: MCP_LIST_ID,
    });
    expect(createTask.mapArgs({ title: "Ship it", tasklistId: "@default" })).toEqual({
      title: "Ship it",
    });
    expect(createTask.mapArgs({ title: "Ship it", tasklistId: "~default" })).toEqual({
      title: "Ship it",
    });
  });

  it("fails closed on create arguments the upstream tool cannot honor", () => {
    expect(() => createTask.mapArgs({ title: "x", due: "2026-12-12T17:00:00Z" })).toThrow(/due/);
    expect(() => createTask.mapArgs({ title: "x", parentTaskId: "p1" })).toThrow(/parentTaskId/);
    expect(() => createTask.mapArgs({ title: "x", tasklistId: "not-a-rest-id!" })).toThrow(
      /REST id/,
    );
  });

  it("maps update_task title and notes, and rejects list, due, and completion changes", () => {
    expect(updateTask.mapArgs({ taskId: REST_TASK_ID, title: "New", notes: "More" })).toEqual({
      taskId: MCP_TASK_ID,
      title: "New",
      description: "More",
    });
    expect(() =>
      updateTask.mapArgs({ taskId: REST_TASK_ID, title: "x", tasklistId: REST_LIST_ID }),
    ).toThrow(/task list id/);
    expect(() => updateTask.mapArgs({ taskId: REST_TASK_ID, due: "2026-12-12T17:00:00Z" })).toThrow(
      /due/,
    );
    expect(() => updateTask.mapArgs({ taskId: REST_TASK_ID, status: "completed" })).toThrow(
      /google_tasks_complete/,
    );
    expect(() => updateTask.mapArgs({ taskId: REST_TASK_ID })).toThrow(/Nothing to update/);
    // A raw 16-character id fails the REST-id shape check, not an upstream call.
    expect(() => updateTask.mapArgs({ taskId: MCP_TASK_ID, title: "x" })).toThrow(/REST id/);
  });

  it("forwards an empty update field instead of dropping the clear", () => {
    expect(updateTask.mapArgs({ taskId: REST_TASK_ID, notes: "" })).toEqual({
      taskId: MCP_TASK_ID,
      description: "",
    });
    expect(updateTask.mapArgs({ taskId: REST_TASK_ID, title: "" })).toEqual({
      taskId: MCP_TASK_ID,
      title: "",
    });
  });

  it("maps complete_task and delete_task by task id only", () => {
    expect(completeTask.mapArgs({ taskId: REST_TASK_ID, tasklistId: "@default" })).toEqual({
      taskId: MCP_TASK_ID,
    });
    expect(deleteTask.mapArgs({ taskId: REST_TASK_ID })).toEqual({ taskId: MCP_TASK_ID });
    expect(() => completeTask.mapArgs({ taskId: REST_TASK_ID, tasklistId: REST_LIST_ID })).toThrow(
      /task list id/,
    );
    expect(() => deleteTask.mapArgs({ taskId: REST_TASK_ID, tasklistId: REST_LIST_ID })).toThrow(
      /task list id/,
    );
  });

  it("maps the task list writes and converts list ids", () => {
    expect(createList.mapArgs({ title: "Groceries" })).toEqual({ title: "Groceries" });
    expect(updateList.mapArgs({ tasklistId: REST_LIST_ID, title: "Renamed" })).toEqual({
      taskListId: MCP_LIST_ID,
      title: "Renamed",
    });
    expect(updateList.mapArgs({ tasklistId: "@default", title: "Renamed" })).toEqual({
      taskListId: "~default",
      title: "Renamed",
    });
    expect(updateList.mapArgs({ tasklistId: "~default", title: "Renamed" })).toEqual({
      taskListId: "~default",
      title: "Renamed",
    });
    expect(() => updateList.mapArgs({ tasklistId: "", title: "Renamed" })).toThrow(/tasklistId/);
    expect(() => updateList.mapArgs({ tasklistId: "not-a-rest-id!", title: "x" })).toThrow(
      /REST id/,
    );
  });

  it("returns an unrecognized upstream id unchanged with a warning", () => {
    expect(createTask.mapResult?.({ ...TASK, id: "unknown-shape" }, {})).toEqual({
      id: "unknown-shape",
      title: "Ship it",
      status: "needsAction",
      warning: UNRECOGNIZED_WARNING,
    });
  });

  it("normalizes the upstream task object to the local write summary", () => {
    expect(createTask.mapResult?.(TASK, {})).toEqual({
      id: REST_TASK_ID,
      title: "Ship it",
      status: "needsAction",
    });
    expect(createTask.mapResult?.({ ...TASK, parentTaskId: MCP_PARENT_ID }, {})).toEqual({
      id: REST_TASK_ID,
      title: "Ship it",
      status: "needsAction",
      parent: REST_PARENT_ID,
    });
    expect(createTask.mapResult?.({ ...TASK, parent: MCP_PARENT_ID }, {})).toEqual({
      id: REST_TASK_ID,
      title: "Ship it",
      status: "needsAction",
      parent: REST_PARENT_ID,
    });
    expect(completeTask.mapResult?.({ ...TASK, completed: true }, {})).toEqual({
      id: REST_TASK_ID,
      title: "Ship it",
      status: "completed",
    });
    expect(deleteTask.mapResult?.({}, { taskId: REST_TASK_ID })).toEqual({
      status: "deleted",
      taskId: REST_TASK_ID,
    });
    expect(createList.mapResult?.({ id: MCP_LIST_ID, title: "Groceries" }, {})).toEqual({
      id: REST_LIST_ID,
      title: "Groceries",
    });
    expect(updateList.mapResult?.({ taskList: { id: MCP_LIST_ID, title: "Renamed" } }, {})).toEqual(
      {
        id: REST_LIST_ID,
        title: "Renamed",
      },
    );
  });

  it("flags an unrecognized task list id instead of failing the write", () => {
    expect(createList.mapResult?.({ id: "unknown-shape", title: "Groceries" }, {})).toEqual({
      id: "unknown-shape",
      title: "Groceries",
      warning: UNRECOGNIZED_WARNING,
    });
  });
});

describe("Tasks write dispatch", () => {
  let mock: MockGoogleMcp | undefined;
  let pool: BridgeClientPool | undefined;

  afterEach(async () => {
    delete process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES;
    await pool?.closeAll();
    await mock?.close();
    pool = undefined;
    mock = undefined;
  });

  it("sends complete_task to Google and returns the local summary", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "complete_task",
          handler: () => ({
            content: [{ type: "text", text: JSON.stringify({ ...TASK, completed: true }) }],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ tasks: mock.url });

    const result = await executeBridgedTool(
      completeTask,
      { taskId: REST_TASK_ID, account: "acct" },
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(mock.calls[0]?.name).toBe("complete_task");
    expect(mock.calls[0]?.args).toEqual({ taskId: MCP_TASK_ID });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      id: REST_TASK_ID,
      title: "Ship it",
      status: "completed",
    });
  });

  it("reports success with a warning when an upstream write returns an unrecognized id", async () => {
    mock = await startMockGoogleMcp({
      tools: [
        {
          name: "create_task",
          handler: () => ({
            content: [
              {
                type: "text",
                text: JSON.stringify({ ...TASK, id: "unknown-shape", title: "New" }),
              },
            ],
          }),
        },
        {
          name: "complete_task",
          handler: () => ({
            content: [
              {
                type: "text",
                text: JSON.stringify({ ...TASK, id: "unknown-shape", completed: true }),
              },
            ],
          }),
        },
      ],
    });
    pool = new BridgeClientPool({ getAccessToken: async () => "token" });
    process.env.GOOGLE_MCP_ENDPOINT_OVERRIDES = JSON.stringify({ tasks: mock.url });
    const deps = { pool, variant: "v1" as const, resolveAccountName: async () => "acct" };

    const created = await executeBridgedTool(createTask, { title: "New", account: "acct" }, deps);
    const createdJson = JSON.parse(created.content[0]?.text ?? "");
    expect(createdJson.id).toBe("unknown-shape");
    expect(createdJson.warning).toBe(UNRECOGNIZED_WARNING);

    const completed = await executeBridgedTool(
      completeTask,
      { taskId: REST_TASK_ID, account: "acct" },
      deps,
    );
    const completedJson = JSON.parse(completed.content[0]?.text ?? "");
    expect(completedJson.id).toBe("unknown-shape");
    expect(completedJson.warning).toBe(UNRECOGNIZED_WARNING);
  });
});
