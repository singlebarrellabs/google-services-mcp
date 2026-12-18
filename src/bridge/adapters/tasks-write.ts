// Tasks write adapters. All four are partial: the Google MCP tools find a task
// by id alone, while the local tools take a task list id, and the create and
// update schemas split the local RFC3339 `due` into scheduled/deadline dates.
// None of them is routed in `auto` until a value-level audit passes; the strict
// surface uses them and the adapters fail closed on an argument they cannot
// honor.
//
// Measured 2026-12-12 with an unauthenticated `tools/list` POST to
// https://tasksmcp.googleapis.com/mcp/v1:
//
//   create_task:   { title?, description?, taskListId?, scheduledDate?,
//                    scheduledTime?, deadlineDate?, timeZone?, attachments?,
//                    recurrenceRule? }   no parent task
//   update_task:   { taskId, title?, description?, scheduledDate?,
//                    scheduledTime?, deadlineDate?, timeZone?, ... }
//                    no taskListId, and completion moves to complete_task
//   complete_task: { taskId }
//   delete_task:   { taskId, deleteSeries? }   approval-gated, v1 only
//
// Output keys measured with `get_task` 2026-12-12:
//   id, taskListId, title, description, completed, link, lastModified, deleted
// The local write tools return a summary, so only id, title, status and parent
// are carried over. Task and list ids cross the REST/MCP boundary through
// `tasks-ids.ts`; Google's MCP `tools/list` against
// https://tasksmcp.googleapis.com/mcp/v1 on 2026-12-14 describes the Task `id`
// field as "Task IDs are not interchangeable with those of the Google Tasks
// REST API."
//
// Value-level audit 2026-12-14: with the id conversion, create and update
// matched REST effect and result values for the supported arguments. Complete
// marks the task hidden in REST (`hidden: true`), so it disappears from
// `google_tasks_list` where a REST-completed task stays listed. Delete matched
// REST once the approval form answered `ALLOW_ONCE`. All four stay `partial`
// because of the refused arguments and, for complete, the hidden difference.
//
// Measured 2026-12-18 with an unauthenticated `tools/list`: the endpoint now
// also lists `create_task_list` and `update_task_list` (title, and taskListId
// plus title) on both `v1` and `v1self`, along with `get_task`, `move_task`,
// `uncomplete_task` and `undelete_task`. No upstream tool deletes a whole task
// list, so `google_tasks_delete_list` stays rest-only.

import type { BridgedToolAdapter } from "../adapter.js";
import {
  isRecognizedTasksId,
  mcpIdToRest,
  restIdToMcp,
  UNRECOGNIZED_TASK_ID_WARNING,
} from "./tasks-ids.js";
import { compact, recordFrom } from "./wire-shape.js";

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * A supplied string, including an empty one, or undefined when absent. The
 * local update clears a field with `""`, so an empty value is forwarded rather
 * than dropped.
 */
function providedString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

function isDefaultList(id: string | undefined): boolean {
  // The REST tools default to "@default"; Google's MCP documents "~default".
  return id === undefined || id === "@default" || id === "~default";
}

function namedTaskList(args: Record<string, unknown>): string | undefined {
  const id = optionalString(args, "tasklistId");
  return isDefaultList(id) ? undefined : id;
}

/** Update, complete, and delete have no task list argument; fail closed. */
function rejectNamedTaskList(args: Record<string, unknown>, tool: string): void {
  if (namedTaskList(args) !== undefined) {
    throw new Error(
      `Google's ${tool} takes no task list id and finds the task by id alone. ` +
        "Retry with the default list, or use --mode rest to target a named list.",
    );
  }
}

/** The local write tools return `{ id, title, status, parent? }`. */
function taskSummary(raw: unknown): Record<string, unknown> {
  const record = recordFrom(raw);
  // Accept a bare task or the same task under `task`.
  const task = record.task === undefined ? record : recordFrom(record.task);
  const parent = typeof task.parentTaskId === "string" ? task.parentTaskId : task.parent;
  const id = typeof task.id === "string" ? task.id : undefined;
  const parentId = typeof parent === "string" ? parent : undefined;
  const summary = compact({
    id: id === undefined ? task.id : mcpIdToRest(id),
    title: task.title,
    status:
      typeof task.completed === "boolean"
        ? task.completed
          ? "completed"
          : "needsAction"
        : undefined,
    parent: parentId === undefined ? parent : mcpIdToRest(parentId),
  });
  // A completed write must report success even when Google returns an id in a
  // shape we cannot convert; flag the raw value instead of failing the call.
  if (
    (id !== undefined && !isRecognizedTasksId(id)) ||
    (parentId !== undefined && !isRecognizedTasksId(parentId))
  ) {
    summary.warning = UNRECOGNIZED_TASK_ID_WARNING;
  }
  return summary;
}

/** The task id in the REST encoding the local tools use, converted for MCP. */
function taskIdToMcp(args: Record<string, unknown>, tool: string): string {
  const taskId = args.taskId;
  if (typeof taskId !== "string" || taskId.length === 0) {
    throw new Error(`${tool} requires a taskId.`);
  }
  return restIdToMcp(taskId, "taskId");
}

/** The task list id in the REST encoding the local tools use, converted for MCP. */
function taskListIdToMcp(args: Record<string, unknown>, tool: string): string {
  const tasklistId = args.tasklistId;
  if (typeof tasklistId !== "string" || tasklistId.length === 0) {
    throw new Error(`${tool} requires a tasklistId.`);
  }
  if (tasklistId === "@default" || tasklistId === "~default") return "~default";
  return restIdToMcp(tasklistId, "tasklistId");
}

/** The local list tools return `{ id, title }`. */
function taskListSummary(raw: unknown): Record<string, unknown> {
  const record = recordFrom(raw);
  // Accept a bare list or the same list under `taskList`.
  const list = record.taskList === undefined ? record : recordFrom(record.taskList);
  const id = typeof list.id === "string" ? list.id : undefined;
  const summary = compact({
    id: id === undefined ? list.id : mcpIdToRest(id),
    title: list.title,
  });
  // A completed write must report success even when Google returns an id in a
  // shape we cannot convert; flag the raw value instead of failing the call.
  if (id !== undefined && !isRecognizedTasksId(id)) {
    summary.warning = UNRECOGNIZED_TASK_ID_WARNING;
  }
  return summary;
}

export const TasksWriteAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_tasks_create",
    domain: "tasks",
    googleTool: "create_task",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      if (optionalString(args, "due") !== undefined) {
        throw new Error(
          "Google's create_task splits the local RFC3339 due date into scheduledDate and deadlineDate, " +
            "so the time would be lost. Remove due, or use --mode rest to keep it.",
        );
      }
      if (optionalString(args, "parentTaskId") !== undefined) {
        throw new Error(
          "Google's create_task has no parent task argument, so a subtask cannot be created. " +
            "Remove parentTaskId, or use --mode rest.",
        );
      }
      const mapped: Record<string, unknown> = { title: args.title };
      const notes = optionalString(args, "notes");
      if (notes !== undefined) mapped.description = notes;
      const taskListId = namedTaskList(args);
      if (taskListId !== undefined) {
        mapped.taskListId = restIdToMcp(taskListId, "tasklistId");
      }
      return mapped;
    },
    mapResult: (raw) => taskSummary(raw),
  },
  {
    localName: "google_tasks_update",
    domain: "tasks",
    googleTool: "update_task",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      rejectNamedTaskList(args, "update_task");
      if (optionalString(args, "due") !== undefined) {
        throw new Error(
          "Google's update_task splits the local RFC3339 due date into scheduledDate and deadlineDate, " +
            "so the time would be lost. Remove due, or use --mode rest to keep it.",
        );
      }
      if (optionalString(args, "status") !== undefined) {
        throw new Error(
          "Google's update_task cannot change completion; use google_tasks_complete for a finished task, " +
            "or --mode rest to set status.",
        );
      }
      const title = providedString(args, "title");
      const notes = providedString(args, "notes");
      if (title === undefined && notes === undefined) {
        throw new Error("Nothing to update: provide title or notes.");
      }
      const mapped: Record<string, unknown> = { taskId: taskIdToMcp(args, "update_task") };
      if (title !== undefined) mapped.title = title;
      if (notes !== undefined) mapped.description = notes;
      return mapped;
    },
    mapResult: (raw) => taskSummary(raw),
  },
  {
    localName: "google_tasks_complete",
    domain: "tasks",
    googleTool: "complete_task",
    readOnly: false,
    parity: "partial",
    mapArgs: (args) => {
      rejectNamedTaskList(args, "complete_task");
      return { taskId: taskIdToMcp(args, "complete_task") };
    },
    mapResult: (raw) => taskSummary(raw),
  },
  {
    localName: "google_tasks_delete",
    domain: "tasks",
    googleTool: "delete_task",
    readOnly: false,
    v1Only: true,
    parity: "partial",
    mapArgs: (args) => {
      rejectNamedTaskList(args, "delete_task");
      return { taskId: taskIdToMcp(args, "delete_task") };
    },
    mapResult: (_raw, args) => ({ status: "deleted", taskId: args.taskId }),
  },
  {
    localName: "google_tasks_create_list",
    domain: "tasks",
    googleTool: "create_task_list",
    readOnly: false,
    // Value-level audit 2026-12-18: result keys and values (converted list id
    // apart) and the list readback matched REST on v1 and v1self.
    parity: "exact",
    mapArgs: (args) => ({ title: args.title }),
    mapResult: (raw) => taskListSummary(raw),
  },
  {
    localName: "google_tasks_update_list",
    domain: "tasks",
    googleTool: "update_task_list",
    readOnly: false,
    // Value-level audit 2026-12-18: the renamed list readback matched REST on
    // a named list (default list delegation is unit-tested); both variants
    // matched.
    parity: "exact",
    mapArgs: (args) => ({
      taskListId: taskListIdToMcp(args, "update_task_list"),
      title: args.title,
    }),
    mapResult: (raw) => taskListSummary(raw),
  },
];
