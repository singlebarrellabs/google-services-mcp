# Tool mapping: this server → Google Workspace MCP

Policy (D9): Google's surface wins conflicts. A Google MCP tool that covers a
tool we serve over REST is adopted as that tool's backend once a value-level
audit passes. Our tool name and arguments stay; only the backend changes.

Draft for Phase 5 (B-3). Written 2026-11-27, before any bridge code.

Sources: local tool registry (`src/tools/index.ts`, 133 tools) and live
`tools/list` output from the ten Google endpoints (91 tools), enumerated the
same day. See `google-mcp-spike.md` for the raw surface.

Legend:

- **direct** — one Google tool maps to one local tool, same semantics.
- **composite** — one Google tool covers it with different arguments, usually a
  `batchUpdate` passthrough. Behaviour is compatible; the call shape is not.
- **partial** — Google tool exists but does less (e.g. list capped, no permanent
  delete). Bridging would silently reduce capability.
- **none** — no Google equivalent. Stays on REST.

## Summary

| Domain | Local | Direct | Composite | Partial | None |
| --- | --- | --- | --- | --- | --- |
| Gmail | 28 | 18 | 1 | 1 | 8 |
| Drive | 15 | 8 | 3 | 1 | 3 |
| Calendar | 12 | 7 | 2 | 0 | 3 |
| Sheets | 13 | 5 | 5 | 1 | 2 |
| Slides | 11 | 2 | 8 | 0 | 1 |
| Docs | 9 | 1 | 7 | 0 | 1 |
| Tasks | 9 | 6 | 1 | 0 | 2 |
| Contacts | 6 | 1 | 2 | 0 | 3 |
| YouTube | 15 | 0 | 0 | 0 | 15 |
| Forms | 10 | 0 | 0 | 0 | 10 |
| account | 5 | 0 | 0 | 0 | 5 |
| **total** | **133** | **48** | **29** | **3** | **53** |

Bridge-servable: **80 tools** (48 direct + 29 composite + 3 partial).
Not servable: **53** (YouTube 15, Forms 10, account 5, plus 23 Workspace gaps).

## Gmail — 28 local, 30 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_gmail_send` | `send_message` | direct |
| `google_gmail_reply` | `reply` | direct |
| `google_gmail_get` | `get_message` | direct |
| `google_gmail_list` | `search_threads` | direct |
| `google_gmail_threads_list` | `search_threads` | direct |
| `google_gmail_threads_get` | `get_thread` | direct |
| `google_gmail_modify` | `label_message`, `unlabel_message`, `update_message_labels` | direct |
| `google_gmail_trash` | `trash_message` | direct |
| `google_gmail_untrash` | `untrash_message` | direct |
| `google_gmail_drafts_create` | `create_draft` | direct |
| `google_gmail_drafts_update` | `update_draft` | direct |
| `google_gmail_drafts_list` | `list_drafts` | direct |
| `google_gmail_drafts_get` | `get_draft` | direct |
| `google_gmail_labels_list` | `list_labels` | direct |
| `google_gmail_labels_create` | `create_label` | direct |
| `google_gmail_labels_update` | `update_label` | direct |
| `google_gmail_filters_create` | `create_filter` | direct |
| `google_gmail_filters_list` | `list_filters` | direct |
| `google_gmail_drafts_send` | `send_message` | composite |
| `google_gmail_delete` | `trash_message` | partial |
| `google_gmail_drafts_delete` | — | none |
| `google_gmail_labels_delete` | — | none |
| `google_gmail_filters_delete` | — | none |
| `google_gmail_list_attachments` | — | none |
| `google_gmail_get_attachment` | — | none |
| `google_gmail_sendas_list` | — | none |
| `google_gmail_vacation_get` | — | none |
| `google_gmail_vacation_update` | — | none |

Note: `send_message` is approval-gated on `/mcp/v1` and absent from
`/mcp/v1self`. Bridging send means bridging approvals, not just the call.

## Drive — 15 local, 15 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_drive_copy` | `copy_file` | direct |
| `google_drive_get` | `get_file_metadata` | direct |
| `google_drive_download` | `download_file_content` | direct |
| `google_drive_upload` | `create_file` | direct |
| `google_drive_update` | `update_file` | direct |
| `google_drive_trash` | `trash_file` | direct |
| `google_drive_list_permissions` | `get_file_permissions` | direct |
| `google_drive_list` | `search_files`, `list_recent_files` | direct |
| `google_drive_move` | `update_file` (`parentId`) | composite |
| `google_drive_create_folder` | `create_file` (folder MIME) | composite |
| `google_drive_export` | `read_file_content` | composite |
| `google_drive_delete` | `trash_file` | partial |
| `google_drive_share` | — | none |
| `google_drive_delete_permission` | — | none |
| `google_drive_restore` | — | none |

## Calendar — 12 local, 9 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_calendar_create_event` | `create_event` | direct |
| `google_calendar_get_event` | `get_event` | direct |
| `google_calendar_update_event` | `update_event` | direct |
| `google_calendar_delete_event` | `delete_event` | direct |
| `google_calendar_list_events` | `list_events` | direct |
| `google_calendar_list_calendars` | `list_calendars` | direct |
| `google_calendar_respond` | `respond_to_event` | direct |
| `google_calendar_free_busy` | `suggest_time` | composite |
| `google_calendar_create_meet` | `create_event` (conference data) | composite |
| `google_calendar_create` | — | none |
| `google_calendar_update` | — | none |
| `google_calendar_delete` | — | none |

`delete_event` is approval-gated and absent from `/mcp/v1self`.

## Sheets — 13 local, 9 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_sheets_read` | `get_values` | direct |
| `google_sheets_get` | `get_spreadsheet` | direct |
| `google_sheets_write` | `update_values` | direct |
| `google_sheets_append` | `append_values` | direct |
| `google_sheets_batch_update` | `update_spreadsheet` | direct |
| `google_sheets_add_sheet` | `update_spreadsheet` | composite |
| `google_sheets_delete_sheet` | `update_spreadsheet` | composite |
| `google_sheets_rename_sheet` | `update_spreadsheet` | composite |
| `google_sheets_insert_rows` | `insert_dimension` | composite |
| `google_sheets_delete_rows` | `update_spreadsheet` | composite |
| `google_sheets_set_named_range` | `update_spreadsheet` | partial |
| `google_sheets_create` | — | none |
| `google_sheets_get_named_ranges` | — | none |

## Slides — 11 local, 4 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_slides_get` | `read_presentation` | direct |
| `google_slides_get_page` | `read_slide_page` | direct |
| `google_slides_add_slide` | `update_presentation` | composite |
| `google_slides_delete_slide` | `update_presentation` | composite |
| `google_slides_move_slide` | `update_presentation` | composite |
| `google_slides_duplicate_slide` | `update_presentation` | composite |
| `google_slides_replace_text` | `update_presentation` | composite |
| `google_slides_create_textbox` | `update_presentation` | composite |
| `google_slides_create_image` | `update_presentation` | composite |
| `google_slides_batch_update` | `update_presentation` | composite |
| `google_slides_create` | — | none |

## Docs — 9 local, 2 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_docs_read` | `read_doc` | direct |
| `google_docs_get` | `read_doc` | composite |
| `google_docs_insert_text` | `update_doc` | composite |
| `google_docs_replace_text` | `update_doc` | composite |
| `google_docs_insert_table` | `update_doc` | composite |
| `google_docs_insert_inline_image` | `update_doc` | composite |
| `google_docs_delete_range` | `update_doc` | composite |
| `google_docs_batch_update` | `update_doc` | composite |
| `google_docs_create` | — | none |

## Tasks — 9 local, 9 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_tasks_create` | `create_task` | direct |
| `google_tasks_list` | `list_tasks` | direct |
| `google_tasks_complete` | `complete_task` | direct |
| `google_tasks_delete` | `delete_task` | direct |
| `google_tasks_update` | `update_task` | direct |
| `google_tasks_list_lists` | `list_task_lists` | direct |
| `google_tasks_delete_list` | `delete_task` | composite |
| `google_tasks_create_list` | — | none |
| `google_tasks_update_list` | — | none |

`delete_task` is approval-gated and absent from `/mcp/v1self`. Note this
package calls a tool list a task list; `delete_list` bridged to `delete_task`
must loop, so it is composite, not direct.

## Contacts — 6 local, 3 available

| Local | Google | Kind |
| --- | --- | --- |
| `google_contacts_search` | `search_contacts` | direct |
| `google_contacts_get` | `search_contacts` | composite |
| `google_contacts_list` | `search_contacts` | composite |
| `google_contacts_create` | — | none |
| `google_contacts_update` | — | none |
| `google_contacts_delete` | — | none |

## Not servable at all

- **YouTube, 15 tools.** Not a Workspace API. Outside the Addendum and outside
  tiering. No reason to change.
- **Forms, 10 tools.** Workspace API, no Google MCP. Real exposure with no
  compliant path.
- **account, 5 tools.** Local concept; the bridge keeps its own multi-account
  layer and never proxies these.

## Consequences for Phase 5

1. **The bridge is worth more than the plan assumed: 80 of 133 tools.** The
   earlier estimate of 36 came from counting Google's *documented* tool names,
   which undercounted composite coverage badly.
2. **Read-only first covers 39 Google tools, not 80 local tools.** Several local
   tools map onto one `batchUpdate` tool, so the read pass reaches further than
   the Google count suggests, but write coverage is where the parity lives.
3. **Approval-gated tools are the fork in the road.** `send_message`,
   `delete_event`, `delete_task`, `request_access` exist only on `/mcp/v1`. A
   bridge that cannot relay elicitation loses them entirely.
4. **Permanent delete and sharing are the honest gaps.** Users who need
   `google_drive_share`, `google_drive_delete_permission`, attachment download,
   or Send-As stay on REST whatever happens.

## Corrections measured during implementation (2026-12-11)

Live `tools/list` on every enabled endpoint, plus the adapters built from it,
falsified four rows above:

- **Tasks `list_task_lists` is not direct.** It accepts `pageSize` only, with no
  continuation token, so the local `pageToken` cannot be forwarded.
- **Tasks `list_tasks` is not direct.** `taskListId` moves under `filter`, and
  the local `dueBefore`/`dueAfter` filter on deadlines, which `timeFilter` does
  not cover (it windows scheduled or completed time).
- **Contacts `get` and `list` are partial, not composite.** `search_contacts`
  has no resource-name lookup and no pagination: `get` degrades to a text search
  and `list` caps at 30 results.
- **Drive `export` is composite, via a different tool.** `read_file_content`
  cannot export: it takes no MIME type and returns a natural-language
  representation. Export bytes come from `download_file_content` with
  `exportMimeType`, which is what the adapter calls; the local `mimeType`
  becomes `exportMimeType`.

Four rows are worse than "partial": the upstream tool answers a different
question, so the tool is not bridged at all and stays `--mode rest` only.

- **`google_gmail_list`** promises messages; `search_threads` returns threads,
  and a thread id is not a message id.
- **`google_calendar_list_events`** forces recurring-event expansion locally;
  the upstream schema has no `singleEvents`, so the same query would return
  masters only.
- **`google_calendar_free_busy`** returns busy intervals; upstream
  `suggest_time` returns proposed free slots for a required attendee list.
- **`google_contacts_get`** looks up a resource name; `search_contacts` has no
  ID lookup, so the best mapping is a text search that usually matches
  nothing.
- **`google_contacts_list`** reads 100 by default; `search_contacts` caps at 30
  and returns no continuation token, so the page would be silently short.

Further, in five places the table names the tool but not the parameter mapping,
which is where the work actually was: `id` -> `messageId`/`threadId`/`draftId`,
`maxResults` -> `pageSize` (capped at 50 by Gmail), `timeMin`/`timeMax` ->
`startTime`/`endTime`, `q` -> `fullText`, and `pageObjectId` -> `pageId`. The
adapters carry the measured property names in their module headers.

`google_gmail_threads_list` maps to `search_threads`, which returns threads —
the same thing the local thread listing returns. Gmail single-message reads are
normalized back to the local field names so a prompt written for `--mode rest`
keeps working.

## Corrections measured 2026-12-18

- **Tasks serves 12 tools on `/mcp/v1` and 11 on `/mcp/v1self`** (live
  `tools/list`, 2026-12-18; the 2026-11-27 spike counted 9 and 8). The
  2026-12-18 list includes `get_task`, `move_task`, `uncomplete_task`,
  `undelete_task`, `create_task_list` and `update_task_list`; `delete_task`
  is still absent from `v1self`. `google_tasks_create_list` and
  `google_tasks_update_list` map directly to `create_task_list` and
  `update_task_list` and were bridged; no upstream tool deletes a task list, so
  `google_tasks_delete_list` stays rest-only (the earlier `delete_task`
  composite row above is wrong).
- **Drive `share_file` exists on `/mcp/v1` only.** `google_drive_share` now maps
  to it with `partial` parity: domain sharing, owner or ownership-transfer
  roles and `sendNotificationEmail: false` are refused; link sharing returns
  the fixed `anyoneWithLink` permission id, and user or group shares read the
  permission id back with `get_file_permissions` (unit-tested; only link
  sharing was live-audited), returning `{id: null, warning}` if no permission
  matches.
- **The 18 planned granular Docs, Sheets and Slides writers are bridged** via
  `update_spreadsheet`, `update_doc` and `update_presentation`. Their value
  audit on both variants is `docs/research/write-audit-workspace-2026-12-18.md`.
  Docs `update_doc` replies now arrive wrapped in `api_replies`; the adapters
  flatten the envelope back to REST `replies`, and a non-empty `errors` entry
  fails the call instead of reporting success.
- The Sheets batch response now carries `commentUpdateState`, and
  `update_spreadsheet` adds `status: "success"`; the granular Sheets results
  are `additive`, while the `delete_sheet` adapter mirrors the REST tool
  wrapper's `status: "deleted"` and `sheetId` around the adapted content.
- **Slides `updateSlidesPosition` returns an empty reply** on both backends.
  The REST service and bridge adapter confirm the post-move position by
  reading the deck back and return it as `position`; Google interprets the
  request `insertionIndex` against the arrangement before the move
  (`UpdateSlidesPositionRequest`).
