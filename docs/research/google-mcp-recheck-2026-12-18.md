# Google Workspace MCP re-check, 2026-12-18

Policy re-check ahead of the 2027-02-01 enforcement date: live `tools/list` on
all ten Google Workspace MCP endpoints, diff against the 2026-11-27 spike and
the bridge adapters, and a read of Google's current policy, pricing and release
notes. Unauthenticated `tools/list` is public; no tokens or account data are
used.

## Live tool surface

Both variants were queried on 2026-12-18. Counts are tools on `/mcp/v1` and
`/mcp/v1self`; the 2026-11-27 column is from
`docs/research/google-mcp-spike.md`.

| Endpoint | 2026-11-27 v1 / v1self | 2026-12-18 v1 / v1self | v1 read-only |
| --- | --- | --- | --- |
| gmailmcp | 30 / 25 | 30 / 25 | 7 |
| drivemcp | 15 / 12 | 18 / 12 | 9 |
| calendarmcp | 9 / 8 | 9 / 8 | 5 |
| chatmcp | 9 / 8 | 14 / 8 | 5 |
| sheetsmcp | 9 / 9 | 9 / 9 | 2 |
| tasksmcp | 9 / 8 | 12 / 11 | 3 |
| slidesmcp | 4 / 4 | 4 / 4 | 3 |
| people | 3 / none | 3 / 404 | 3 |
| docsmcp | 2 / 2 | 2 / 2 | 1 |
| workspacemcp | 1 / n/a | 1 / 1 | 1 |
| **total** | **91 / 76** | **102 / 80** | **39** |

The official
[Google Workspace MCP server tools reference](https://developers.google.com/workspace/guides/mcp-server-tools)
lists the same nine generally available server counts as the live
`/mcp/v1` and `/mcp/v1self` columns (Gmail 30/25, Drive 18/12, Docs 2/2,
Sheets 9/9, Slides 4/4, Calendar 9/8, Chat 14/8, Tasks 12/11, People 3/not
applicable). People has no `/mcp/v1self` endpoint. `workspacemcp` is the
Universal Search endpoint, which remains in Developer Preview.

## Drift since 2026-11-27 and adapter coverage

Every upstream tool name used by the 73 bridge adapters is present on the live
variant each adapter supports. The `v1`-only adapters match the live
`v1`-only tools: Contacts search (People has no `v1self` endpoint), Tasks
delete, Calendar delete, Gmail send, reply and drafts send, and Drive share.
Drive content replacement uses `upload_file_revision`, which is `v1`-only, and
the adapter refuses that argument on `v1self`.

Release notes and the live schemas explain the drift:

- **Drive grew from 15 to 18 tools on 2026-12-04** with `add_comment_reply`,
  `resolve_comment_thread` and `share_file`
  ([release notes](https://developers.google.com/workspace/release-notes)).
  `share_file` overlaps the local `google_drive_share` tool; it was bridged as
  `partial` and audited in `write-audit-workspace-2026-12-18.md`. The two
  comment tools have no local Drive equivalent.
- **Tasks grew from 9 to 12 on `v1` and 8 to 11 on `v1self` on 2026-12-15**
  with `create_task_list`, `update_task_list` and `move_task`. The two list
  tools overlap the local task-list tools and were bridged as `exact` and
  audited in `write-audit-workspace-2026-12-18.md`; `move_task` has no local
  equivalent. The live schemas also carry newer optional fields such as
  `starred` and `precedingTaskId`; the required fields and the property names
  the adapters map are unchanged.
- **Chat grew from 9 to 14 tools on 2026-12-17** with `add_membership`,
  `add_reaction`, `create_conversation`, `remove_membership` and
  `update_membership` ([release notes][release-notes]). This package has no
  Chat tools, so there is no adapter.
- **`workspacemcp` now serves `/mcp/v1self`** with `search_corpus` (the 2026-11-24
  Universal Search release added the self-mode endpoint). No local tool uses
  `workspacemcp`.
- **Gmail `RAW` format restriction (2026-12-01):** `get_message` and
  `get_draft` reject `RAW` for messages or drafts with attachments or non-body
  parts ([release notes][release-notes]). The Gmail adapters never send `RAW`:
  message and draft reads use `FULL_CONTENT`, and thread format maps to
  `FULL_CONTENT`, `METADATA_ONLY` or `MINIMAL`.

All 102 `/mcp/v1` tools carry boolean `readOnlyHint`, `destructiveHint` and
`idempotentHint` annotations. Six omit a title: Chat `list_messages`,
`search_messages`, `search_conversations` and all three People tools.

The 53 distinct upstream tools that back the 73 adapters leave 49 unreferenced
tools on `/mcp/v1`. None is a new overlap with a local REST-only tool:

- **Gmail (13):** `apply_sensitive_message_label`,
  `apply_sensitive_thread_label`, `forward`, `label_message`, `label_thread`,
  `mark_message_spam`, `mark_thread_spam`, `trash_thread`, `unlabel_message`,
  `unlabel_thread`, `unmark_message_spam`, `unmark_thread_spam`,
  `untrash_thread`. No local Gmail tool maps to these; `google_gmail_modify`
  maps `update_message_labels`.
- **Drive (7):** `add_comment_reply`, `get_shared_drive_metadata`,
  `list_file_revisions`, `list_shared_drives`, `read_file_content`,
  `request_access`, `resolve_comment_thread`. No local tool covers comments,
  shared drives, revisions or access requests; export uses
  `download_file_content`, and `share_file` backs `google_drive_share`.
- **Calendar (3):** `list_events`, `search_events`, `suggest_time`.
  `google_calendar_list_events` and `google_calendar_free_busy` stay on REST
  for their documented partial behavior; no local tool maps `search_events`.
- **Chat (14):** the endpoint has no local Chat tools at all.
- **Sheets (4):** `batch_clear_values`, `copy_sheet_to_another_spreadsheet`,
  `insert_dimension`, `update_formulas`. The local batch-update passthrough
  covers spreadsheet requests, and no separate local tool maps these
  upstream-only helpers.
- **Tasks (4):** `get_task`, `move_task`, `uncomplete_task`, `undelete_task`.
  No local task tool maps these; task-list deletes have no upstream tool.
- **Slides (1):** `read_slide_page_thumbnail`; no local thumbnail tool.
- **People (2):** `get_user_profile`, `search_directory_people`; the local
  Contacts tool only maps `search_contacts`.
- **Docs (0).** **Universal Search (1):** `search_corpus`; no local tool.

## Policy, pricing and release-note review

Checked on 2026-12-18:

- **Workspace AI Tools Addendum** (last modified 2026-11-24,
  <https://workspace.google.com/terms/ai-tools/>): unchanged since the prior
  review. It requires a GWS Access Tool driven by an AI agent to use a Google
  MCP and prohibits obfuscating that requirement.
- **API and MCP pricing** (<https://developers.google.com/workspace/guides/quota-pricing>):
  Standard Tier remains free with a cap of 5,000 requests per day, per
  project, per product across the listed generally available MCP servers.
  Scaled Tier is available for Gmail, Calendar and Drive and for GA MCP
  servers (Scaled MCP billing applies to Gmail, Calendar and Drive). From
  2027-02-01, external AI agents or similar access tools must use a Google
  MCP or `gwscli`; external agents calling REST APIs directly are limited to
  Standard Tier quotas regardless of tier. Internal agentic use cases may
  choose REST APIs, MCP servers or `gwscli`, and the Standard Tier internal-use
  exception allows higher quotas without Scaled Tier. From 2027-04-01, Scaled
  Tier billing starts (REST overages and billed MCP servers); MCP has no daily
  no-charge allowance on Scaled. `search_threads` and `list_drafts` each count
  as 10 requests per call; failed `tools/call` responses that are not billed
  still count toward rate limits and the Standard daily cap.
- **Deadlines unchanged:** 2027-02-01 for the MCP/CLI requirement and
  2027-04-01 for Scaled billing.
- **No Forms or Admin SDK MCP endpoint.** The generally available servers
  remain the nine above; Classroom and Universal Search stay in Developer
  Preview.
- **Personal-account reads (2026-12-17):** Workspace MCP servers now allow
  read, list and search requests for personal Google Accounts without
  confirmation prompts, while shared or external writes and trashing actions
  still require confirmation ([release notes][release-notes]). This is input
  for a later review of the six `exact` reads held from `auto` by the
  file-elicitation precaution; routing is unchanged here.
- **Saved approvals (2026-12-18):** users can view MCP approval history and
  revoke saved `Always allow` permissions in Workspace Studio; saved
  permissions expire after 90 days ([release notes][release-notes]).

Policy review dates were updated in `google-services-mcp` and
`google-workspace-admin-mcp` to 2026-12-18, with the next review due in
January 2027 before 2027-02-01.

[release-notes]: https://developers.google.com/workspace/release-notes
