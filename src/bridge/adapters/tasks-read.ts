// Read-only Tasks adapters. Both are available under every variant: the only
// Tasks tool `/mcp/v1self` withholds is the approval-gated `delete_task`.
//
// Measured 2026-12-11 with an unauthenticated `tools/list` POST to
// https://tasksmcp.googleapis.com/mcp/v1:
//
//   list_task_lists: { pageSize?: integer }
//     No `pageToken`. The response reports `hasMoreItems` but exposes no
//     continuation token, so the local `google_tasks_list_lists` pageToken
//     cannot be forwarded.
//   list_tasks: {
//     filter?: { taskListId?, state?, includeDeleted?, timeFilter? },
//     pageSize?: integer,   // 1-100
//     pageToken?: string,
//   }
//
// Output keys measured 2026-12-11 with the `personal` account:
//   list_task_lists -> taskLists, hasMoreItems
//   list_tasks      -> tasks, nextPageToken
//
// `google_tasks_list` predates this shape: it takes `tasklistId` directly where
// the upstream nests it under `filter`, and it takes `dueBefore`/`dueAfter`
// where the upstream `timeFilter` covers scheduled or completed time, never
// `deadlineDate`. Unsupported arguments fail closed rather than silently
// dropping a filter the caller asked for.
//
// Task and list ids cross the boundary through `tasks-ids.ts`: upstream returns
// raw ids while the local tools use unpadded base64url. `~default` is left as
// the default-list sentinel; a named list id is returned in REST form and
// decoded again when passed back as `tasklistId`.

import type { BridgedToolAdapter } from "../adapter.js";
import { mcpIdToRest, restIdToMcp } from "./tasks-ids.js";
import { arrayAt, compact, recordFrom } from "./wire-shape.js";

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export const TasksReadAdapters: BridgedToolAdapter[] = [
  {
    localName: "google_tasks_list_lists",
    domain: "tasks",
    googleTool: "list_task_lists",
    readOnly: true,
    parity: "partial",

    mapArgs: (args) => {
      if (optionalString(args, "pageToken") !== undefined) {
        throw new Error(
          "Google's list_task_lists takes no pageToken: it returns its lists in one response and exposes only a hasMoreItems flag. Retry without pageToken.",
        );
      }
      return {};
    },
    mapResult: (raw) => {
      const record = recordFrom(raw);
      if (record.hasMoreItems === true) {
        throw new Error(
          "Google reports more task lists than one response carries and offers no page token, so google_tasks_list_lists would be incomplete. Use --mode rest to read them all.",
        );
      }
      return {
        items: arrayAt(raw, "taskLists", "list_task_lists").map((list) => {
          const record = recordFrom(list);
          return compact({
            id:
              typeof record.id === "string" && record.id !== "~default"
                ? mcpIdToRest(record.id)
                : record.id,
            title: record.title,
          });
        }),
      };
    },
  },
  {
    localName: "google_tasks_list",
    domain: "tasks",
    googleTool: "list_tasks",
    readOnly: true,
    parity: "partial",
    mapArgs: (args) => {
      for (const key of ["dueBefore", "dueAfter"] as const) {
        if (optionalString(args, key) !== undefined) {
          throw new Error(
            `Google's list_tasks cannot filter by ${key}: its timeFilter windows scheduled or completed time, not task deadlines. Remove ${key} or use the REST tool.`,
          );
        }
      }

      const mapped: Record<string, unknown> = {};
      const tasklistId = optionalString(args, "tasklistId");
      // Google rejects "@default" here, so map it to `~default`, the sentinel
      // upstream uses for the default list, and decode a named REST list id to
      // the raw id upstream expects.
      if (tasklistId !== undefined) {
        mapped.filter = {
          taskListId:
            tasklistId === "@default" || tasklistId === "~default"
              ? "~default"
              : restIdToMcp(tasklistId, "tasklistId"),
        };
      }
      const pageToken = optionalString(args, "pageToken");
      if (pageToken !== undefined) mapped.pageToken = pageToken;
      return mapped;
    },
    mapResult: (raw) => {
      const record = recordFrom(raw);
      const page: Record<string, unknown> = {
        items: arrayAt(raw, "tasks", "list_tasks").map((task) => {
          const taskRecord = recordFrom(task);
          // Measured 2026-12-14: list_tasks returns the parent as
          // `parentTaskId` on a subtask and get_task omits it. Convert either
          // key if a future response uses the shorter name.
          const parent =
            typeof taskRecord.parentTaskId === "string"
              ? taskRecord.parentTaskId
              : taskRecord.parent;
          return compact({
            id: typeof taskRecord.id === "string" ? mcpIdToRest(taskRecord.id) : taskRecord.id,
            title: taskRecord.title,
            // The local tool reports status; upstream reports a boolean.
            status: taskRecord.completed === true ? "completed" : "needsAction",
            notes:
              typeof taskRecord.description === "string" && taskRecord.description.length > 0
                ? taskRecord.description
                : undefined,
            due: taskRecord.due,
            parent: typeof parent === "string" ? mcpIdToRest(parent) : undefined,
          });
        }),
      };
      if (typeof record.nextPageToken === "string") page.nextPageToken = record.nextPageToken;
      return page;
    },
  },
];
