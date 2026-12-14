# Tasks write audit, 2026-12-14

Method: same as the workspace audit. Each tool ran twice on separate
throwaway tasks, once through the local Google Tasks REST API service and
once through the strict `google-mcp` server (Model Context Protocol, MCP,
against Google's Tasks MCP endpoint, `--mcp-variant v1`), with identical
arguments. Effects were read back
over REST and results compared key by key. The delete approval prompt was
accepted with `ALLOW_ONCE`. Every live task and the disposable task list were
removed (Google's delete keeps a `deleted: true` record); no live task or
extra list remains.

Account: a personal Google account. Task and list ids differ per run and are
not compared by value.

## Finding: Task ids use different encodings

An unauthenticated `tools/list` against <https://tasksmcp.googleapis.com/mcp/v1>
on 2026-12-14 describes the Task `id` field as: "Task IDs are not
interchangeable with those of the Google Tasks REST API." The MCP endpoint
returns the raw id, while the REST API returns the same value as unpadded
base64url: REST `QU5kMkZzams0ZWwtclU3Tw` decodes to MCP `ANd2Fsjk4el-rU7O`, and
the round trip is exact. A live sample on 2026-12-14 counted 63 of 64 task ids
and a named-list id at 16 base64url characters; the remaining task id, in the
default list, used a `digits:digits:digits` shape. That shape is not converted:
accepting its 32-character REST encoding would overlap with 16-character raw
ids, because some 16-character base64url strings decode to a digits-shaped
value. It is returned unchanged with a warning and refused on writes; use
`--mode rest` for that task. `list_task_lists` returns `~default` for the
default list.

Before the fix the bridge passed REST ids to Google unchanged: `create` stored
the task but returned an id the REST tools could not use, and `update`,
`complete` and `delete` failed to find any task created before the call. The
read adapters now return REST-format ids and decode `tasklistId` on the way in;
the write adapters decode `taskId` and `tasklistId` and encode returned ids.
On the argument path, the conversion accepts a canonical base64url value only
when its decoded form is a 16-character raw id; anything else is refused before
an upstream call instead of being re-decoded. On a result path, an
unrecognized id is returned unchanged with a `warning` field (on the item and
the page for reads), so a completed write is still reported as success and one
odd item does not fail an entire list. A flagged id must not be passed back
to a bridged write; use `--mode rest` for it. Use `@default` or `~default` for
the default list.

A live parent check on a throwaway subtask confirmed that MCP `list_tasks`
returns `parentTaskId` (raw) and `get_task` omits it; the bridged list output
matched REST `google_tasks_list`'s REST-encoded `parent` id.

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
