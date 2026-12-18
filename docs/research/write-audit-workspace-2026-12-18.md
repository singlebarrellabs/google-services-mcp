# Workspace, task-list and Drive share write audit, 2026-12-18

Method: each tool ran on separate throwaway objects once through the REST
service and once through the strict `google-mcp` server, on both `v1` and the
default `v1self` (`share_file` is absent from `v1self`, so Drive share ran on
`v1` only), with identical arguments. Every test set started from REST-created
containers so the totals stayed comparable, and each set ran the same sequence
so each readback could be compared with the REST set's readback. Effects were
read back over REST and results compared key by key. Generated ids
(spreadsheet, document, presentation, slide and inline object ids, named range
ids, task-list ids, permission ids, generated numeric sheet ids and revision
ids), the run tag and addresses are masked or treated as placeholders. The
account is a personal Google account. Test objects were 3 spreadsheets, 3
documents, 3 presentations and 2 folders; all 11 Drive items were deleted and
confirmed unreadable (all 11 delete calls succeeded), and all 6 task lists were
deleted with no tagged list remaining.
The readback summary is `docs/research/write-audit-workspace-2026-12-18.json`.

## Results

- `google_sheets_add_sheet`: added-tab readback matched REST on both variants.
  Result is the REST keys plus `status: "success"`, so `additive`. Routes in
  `auto`.
- `google_sheets_rename_sheet`: renamed-tab readback matched REST on both
  variants. Result is the REST keys plus `status`, so `additive`. Routes in
  `auto`.
- `google_sheets_insert_rows`: the row count grew from 1000 to 1002 on both
  sides. Result is the REST keys plus `status`, so `additive`. Routes in `auto`.
- `google_sheets_delete_rows`: the row count dropped from 1002 to 1001 on both
  sides. Result is the REST keys plus `status`, so `additive`. The call
  prompted for an `approval_choice` on `v1` and `v1self`, so `holdFromAuto`
  keeps it on REST in `auto`.
- `google_sheets_set_named_range`: the named range readback (name and grid
  range) matched REST on both variants; the result matched REST keys and values
  apart from the generated `namedRangeId`. `exact`; routes in `auto`.
- `google_sheets_delete_sheet`: the tab was gone on readback and the result
  matched the REST tool result keys and values on both variants. The REST
  `google_sheets_delete_sheet` tool wrapper in `src/tools/index.ts` adds
  `status: "deleted"` and `sheetId` to the service's batchUpdate result, and
  the adapter mirrors that tool result (`exact`); the call prompted for an
  `approval_choice` on both variants, so `holdFromAuto` keeps it on REST in
  `auto`.
- `google_docs_insert_text`: the end-of-document and explicit-index cases each
  matched REST result (`{inserted: true}`) and text readback on both variants.
  `exact`; routes in `auto`.
- `google_docs_replace_text`: result `{occurrencesChanged: 1}` and text
  readback matched REST on both variants. `exact`; routes in `auto`.
- `google_docs_delete_range`: result `{deleted: true}` and text readback
  matched REST on both variants. `exact`; routes in `auto`.
- `google_docs_insert_table`: result `{inserted: true}`, table structure (2 rows
  by 3 columns) and text readback matched REST on both variants. `exact`;
  routes in `auto`.
- `google_docs_insert_inline_image`: result `{objectId}` (generated id apart)
  and inline-object readback (one object with a content URI) matched REST on
  both variants. `exact`; routes in `auto`.
- `google_docs_batch_update` recheck: the document text matched and the MCP
  `api_replies` reply envelope now flattens back to REST `replies`, but the
  result still omits `commentUpdateState` and `suggestionResponses`, so it stays
  `partial` and on REST in `auto`.
- `google_slides_replace_text`, `google_slides_add_slide`,
  `google_slides_create_textbox`, `google_slides_create_image`,
  `google_slides_duplicate_slide`, `google_slides_move_slide` and
  `google_slides_delete_slide`: result keys and values (generated object ids
  apart) and the deck readback summary (slide count, element counts and text)
  matched REST on both variants. All seven are `exact` and route in `auto`.
  `move_slide` is confirmed by reading the deck back: Google Slides returns an
  empty reply `{replies: [{}]}` for `updateSlidesPosition` on both REST and the
  MCP endpoint. The local REST service previously threw
  "the API returned no move result, so the new position is unconfirmed" after
  the move had already happened; it now reads the deck back and returns the
  confirmed post-move position as `{slideObjectIds, position}`, and the adapter
  confirms with `read_presentation`. The request argument remains
  `insertionIndex`, which Google interprets against the arrangement before the
  move (see the
  [UpdateSlidesPositionRequest reference](https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/request#UpdateSlidesPositionRequest)),
  so the requested index and the reported `position` can differ.
- `google_tasks_create_list`: result `{id, title}` matched REST (after the raw
  list id is converted to the REST encoding) and the list readback matched on
  both variants. `exact`; routes in `auto`.
- `google_tasks_update_list`: the renamed list readback matched REST on both
  variants. `exact`; routes in `auto`. `@default` and `~default` map to the
  upstream `~default` list id (unit-tested; the default list was not renamed
  live).
- `google_drive_share`: link sharing (`type: "anyone"`) matched REST result
  `{id: "anyoneWithLink"}` and permission readback on `v1`; the call prompted
  for an `approval_choice` once. Refusals for domain sharing, owner or
  ownership-transfer roles, and `sendNotificationEmail: false` fired before the
  call, named `--mode rest`, and left the permission list unchanged. Only this
  link-sharing path was measured live. The user and group permission-id
  readback through `get_file_permissions` is unit-tested, not live-audited;
  `get_file_permissions` accepts only `fileId` (no page token), so the readback
  searches the listing the upstream tool returns and yields
  `{id: null, warning}` saying the share may be in effect when no permission
  matches. Stays `partial` for the refusals and because notification delivery
  is not exposed by the upstream tool.

## Upstream shapes measured during the audit

- `docs update_doc` now wraps replies as
  `{replies: [{errors: [], warnings: [], api_replies: [<REST reply per request>]}], writeControl: {requiredRevisionId}}`.
  The adapter flattens `api_replies` back to the REST `replies` array; a
  non-empty `errors` entry now fails the call instead of reporting success, and
  the five fixed-result or reply-extracting Docs adapters verify at least one
  flattened reply (unit-tested; all live envelopes had empty `errors`).
- `sheets update_spreadsheet` returns `commentUpdateState` and
  `status: "success"` inside its `content` wrapper; REST batchUpdate returns
  `commentUpdateState` and no `status`. The granular adapters pass the content
  through, so their results are additive; the `delete_sheet` adapter mirrors
  the REST tool wrapper's `status: "deleted"` and `sheetId` (the bare
  `src/services/sheets.ts` service result does not include those keys).
- `slides update_presentation` returns `{replies: [{}]}` for
  `updateSlidesPosition`; REST `presentations.batchUpdate` returns the same
  empty reply. Both backends confirm by reading the deck and report
  `{slideObjectIds, position}`.
- `drive share_file` with `permissionId: "anyoneWithLink"` returns
  `{shareableLink}` and no permission id; an email share returned `{}` for the
  signed-in account that already had access. REST `permissions.create` returns
  `id: "anyoneWithLink"` for type `anyone`. The
  [Drive permissions.create reference](https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create)
  says `sendNotificationEmail` applies to users and groups and "is not allowed
  for other requests"; the REST `google_drive_share` tool still sent it for
  `anyone` and `domain` permissions and failed, so it now sends the flag only
  for user and group shares. The adapter returns `anyoneWithLink` for link
  sharing, and reads a user or group permission id back with
  `get_file_permissions`; that readback is unit-tested only (not part of this
  live audit), accepts only `fileId` on the upstream tool, and returns
  `{id: null, warning}` instead of throwing when no permission matches.
- The `tasksmcp` `tools/list` on 2026-12-18 serves 12 tools including
  `create_task_list` and `update_task_list` on both variants, plus `get_task`,
  `move_task`, `uncomplete_task` and `undelete_task`. No upstream tool deletes
  a task list, so `google_tasks_delete_list` is rest-only.

## Consequence

All 21 newly bridged tools are audited: 20 are `exact` or `additive` and 18 of
those route in `auto` (`google_sheets_delete_sheet` and
`google_sheets_delete_rows` are held by `holdFromAuto` because they prompt for
approval on both variants), while `google_drive_share` stays `partial` for its
refusals. `google_docs_batch_update` stays `partial` as before, and
`google_tasks_delete_list` stays on REST because no upstream tool deletes a
whole task list.
