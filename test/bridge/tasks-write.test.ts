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

const TASK = {
  id: "t1",
  taskListId: "list-1",
  title: "Ship it",
  description: "notes",
  completed: false,
  link: "https://example.invalid",
  lastModified: "2026-12-12T00:00:00Z",
  deleted: false,
};

describe("Tasks write adapters", () => {
  it("exports four partial write adapters and gates delete on approval", () => {
    expect(TasksWriteAdapters.map((entry) => [entry.localName, entry.googleTool])).toEqual([
      ["google_tasks_create", "create_task"],
      ["google_tasks_update", "update_task"],
      ["google_tasks_complete", "complete_task"],
      ["google_tasks_delete", "delete_task"],
    ]);
    expect(TasksWriteAdapters.every((entry) => !entry.readOnly && entry.parity === "partial")).toBe(
      true,
    );
    expect(deleteTask.requiresElicitation).toBe(true);
    expect(TasksWriteAdapters.filter((entry) => entry.requiresElicitation === true)).toHaveLength(
      1,
    );
  });

  it("maps create_task and leaves the default list implicit", () => {
    expect(createTask.mapArgs({ title: "Ship it", notes: "notes", tasklistId: "list-1" })).toEqual({
      title: "Ship it",
      description: "notes",
      taskListId: "list-1",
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
  });

  it("maps update_task title and notes, and rejects list, due, and completion changes", () => {
    expect(updateTask.mapArgs({ taskId: "t1", title: "New", notes: "More" })).toEqual({
      taskId: "t1",
      title: "New",
      description: "More",
    });
    expect(() => updateTask.mapArgs({ taskId: "t1", title: "x", tasklistId: "list-1" })).toThrow(
      /task list id/,
    );
    expect(() => updateTask.mapArgs({ taskId: "t1", due: "2026-12-12T17:00:00Z" })).toThrow(/due/);
    expect(() => updateTask.mapArgs({ taskId: "t1", status: "completed" })).toThrow(
      /google_tasks_complete/,
    );
    expect(() => updateTask.mapArgs({ taskId: "t1" })).toThrow(/Nothing to update/);
  });

  it("forwards an empty update field instead of dropping the clear", () => {
    expect(updateTask.mapArgs({ taskId: "t1", notes: "" })).toEqual({
      taskId: "t1",
      description: "",
    });
    expect(updateTask.mapArgs({ taskId: "t1", title: "" })).toEqual({ taskId: "t1", title: "" });
  });

  it("maps complete_task and delete_task by task id only", () => {
    expect(completeTask.mapArgs({ taskId: "t1", tasklistId: "@default" })).toEqual({
      taskId: "t1",
    });
    expect(deleteTask.mapArgs({ taskId: "t1" })).toEqual({ taskId: "t1" });
    expect(() => completeTask.mapArgs({ taskId: "t1", tasklistId: "list-1" })).toThrow(
      /task list id/,
    );
    expect(() => deleteTask.mapArgs({ taskId: "t1", tasklistId: "list-1" })).toThrow(
      /task list id/,
    );
  });

  it("normalizes the upstream task object to the local write summary", () => {
    expect(createTask.mapResult?.(TASK, {})).toEqual({
      id: "t1",
      title: "Ship it",
      status: "needsAction",
    });
    expect(completeTask.mapResult?.({ ...TASK, completed: true }, {})).toEqual({
      id: "t1",
      title: "Ship it",
      status: "completed",
    });
    expect(deleteTask.mapResult?.({}, { taskId: "t1" })).toEqual({
      status: "deleted",
      taskId: "t1",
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
      { taskId: "t1", account: "acct" },
      { pool, variant: "v1", resolveAccountName: async () => "acct" },
    );

    expect(mock.calls[0]?.name).toBe("complete_task");
    expect(mock.calls[0]?.args).toEqual({ taskId: "t1" });
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({
      id: "t1",
      title: "Ship it",
      status: "completed",
    });
  });
});
