# Tasks write audit, 2026-12-14

Method: same as the workspace audit. Each tool ran twice on separate
throwaway tasks, once through the REST service and once through the strict
`google-mcp` server (`--mcp-variant v1`), with identical arguments. Effects
were read back over REST and results compared key by key. The delete approval
prompt was accepted with `ALLOW_ONCE`. Every task and the disposable task list
were removed; leftovers: 0.

Account: a personal Google account. Task and list ids differ per run and are
not compared by value.

## Finding: Task ids use different encodings

Google's MCP Tasks schema states that task ids are not interchangeable with the
REST API's. The MCP endpoint returns the raw id, while the REST API returns the
same value as unpadded base64url: REST `QU5kMkZzams0ZWwtclU3Tw` decodes to MCP
`ANd2Fsjk4el-rU7O`, and the round trip is exact. Named task list ids follow
the same rule, and `list_task_lists` returns `~default` for the default list.

Before the fix the bridge passed REST ids to Google unchanged: `create` stored
the task but returned an id the REST tools could not use, and `update`,
`complete` and `delete` failed to find any task created before the call. The
read adapters now return REST-format ids and decode `tasklistId` on the way in;
the write adapters decode `taskId` and `tasklistId` and encode returned ids.

## Results

- `create`: effect (title, notes, list membership) and result values matched
  REST in the default list and in a named list. Stays `partial`: `due` and
  `parentTaskId` are refused.
- `update`: title/notes update and empty-string notes clear matched REST
  effect and result values, and the returned id matched the input id. Stays
  `partial`: `due`, `status` and a named task list are refused.
- `complete`: result values matched. Effect did not: Google's `complete_task`
  marks the task `hidden: true`, so `google_tasks_list` omits it, while a task
  completed over REST remains listed with `status: "completed"`. Stays
  `partial`.
- `delete`: result `{status: "deleted", taskId}` and effect matched REST once
  the approval form answered `ALLOW_ONCE` (one prompt). Stays `partial`
  because a named task list is refused; it is also `v1Only`.

## Consequence

No Tasks write routes in `auto`; all four stay `partial` and on REST. The
strict `google-mcp` surface now speaks the same id format as REST in both
directions, so ids from one surface work on the other, and the remaining
refusals plus the hidden-task side effect are explicit.
