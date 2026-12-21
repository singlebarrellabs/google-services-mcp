# Google Workspace MCP re-check, 2026-12-18

Policy re-check of the Google Workspace Model Context Protocol (MCP) endpoints
ahead of the 2027-02-01 enforcement date: live `tools/list` on all ten
endpoints, diff against the 2026-11-27 spike and the bridge adapters, and a
read of Google's current policy, pricing and release notes. Unauthenticated
`tools/list` is public; no tokens or account data are used. API means
application programming interface, and REST means the HTTP APIs of Google
Workspace, built on Representational State Transfer.

Routing terms follow [docs/TOOLS.md](../TOOLS.md): a *bridged* tool is one of
this package's local tools whose call an adapter forwards to Google's MCP
endpoint; `exact`, `additive` and `partial` are adapter parity levels; `auto`
is the server mode; at this re-check it routed only audited `exact` and
`additive` adapters to Google MCP and left the rest on REST. The
*form-elicitation gate* applied to reads that may ask for confirmation through
MCP form elicitation; in `auto` it kept six `exact` reads on REST. Both changed
in PR #279; see "Later changes" below.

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
lists the same nine generally available server counts as the live `/mcp/v1`
and `/mcp/v1self` columns (Gmail 30/25, Drive 18/12, Docs 2/2, Sheets 9/9,
Slides 4/4, Calendar 9/8, Chat 14/8, Tasks 12/11, People 3/not applicable).
People has no `/mcp/v1self` endpoint. `workspacemcp` is the Universal Search
endpoint, which remains in Developer Preview.

## Drift since 2026-11-27 and adapter coverage

At this re-check the bridge had 73 adapters in `src/bridge/adapters/` (23 read,
50 write) plus 5 local `account_*` tools; [docs/TOOLS.md](../TOOLS.md) then
recorded them as 73 bridged, 0 planned-write, 56 rest-only and 5 local. `v1self`
registered the 66 forwarded tools that are not `v1`-only plus the 5 local tools,
71 in all; `v1` registered all 73 forwarded tools plus the 5 local tools, 78
(`test/bridge/dispatch.test.ts`). Current counts after PR #279 and PR #280 are
in "Later changes" below. The README table's previous 51/57 counts
were last updated in PR #269; PR #277 added the 18 granular Docs, Sheets and
Slides writers, the two task-list writers and the `v1`-only Drive share adapter
(20 new `v1self` writes, 21 on `v1`), accounting for the jump to 71/78.

Every upstream tool name used by the 73 bridge adapters at this re-check is
present on the live variant each adapter supports. The `v1`-only adapters match the live
`v1`-only tools: Contacts search (People has no `v1self` endpoint), Tasks
delete, Calendar delete, Gmail send, reply and drafts send, and Drive share.
Drive content replacement uses `upload_file_revision`, which is `v1`-only, and
the adapter refuses that argument on `v1self`.

Release notes and the live schemas explain the drift:

- **Drive grew from 15 to 18 tools on 2026-12-04** with `add_comment_reply`,
  `resolve_comment_thread` and `share_file`
  ([release notes](https://developers.google.com/workspace/release-notes)).
  `share_file` overlaps the local `google_drive_share` tool; it was bridged as
  `partial` and audited in `docs/research/write-audit-workspace-2026-12-18.md`.
  The two comment tools have no local Drive equivalent.
- **Tasks grew from 9 to 12 on `v1` and 8 to 11 on `v1self` on 2026-12-15**
  with `create_task_list`, `update_task_list` and `move_task`. The two list
  tools overlap the local task-list tools and were bridged as `exact` and
  audited in `docs/research/write-audit-workspace-2026-12-18.md`; `move_task`
  has no local equivalent. The live `create_task` and `update_task` schemas
  still carry the fields the Tasks adapters map (`title`, `description`,
  `taskListId` on create; required `taskId` on update) and add optional ones
  such as `starred` and `precedingTaskId` that
  `src/bridge/adapters/tasks-write.ts` does not read.
- **Chat grew from 9 to 14 tools on 2026-12-17** with `add_membership`,
  `add_reaction`, `create_conversation`, `remove_membership` and
  `update_membership` ([release notes][release-notes]). This package has no
  Chat tools, so there is no adapter.
- **`workspacemcp` now serves `/mcp/v1self`** with `search_corpus` (the
  2026-11-24 Universal Search release added the self-mode endpoint). No local
  tool uses `workspacemcp`.
- **Gmail `RAW` format restriction (2026-12-01):** `get_message` and
  `get_draft` reject `RAW` for messages or drafts with attachments or non-body
  parts ([release notes][release-notes]). No `RAW` value appears in
  `src/bridge/adapters/gmail-read.ts`: `threadFormat` maps thread format to
  `FULL_CONTENT`, `METADATA_ONLY` or `MINIMAL`, and the `google_gmail_get` and
  `google_gmail_drafts_get` adapters send `messageFormat: "FULL_CONTENT"`.

All 102 `/mcp/v1` tools carry boolean `readOnlyHint`, `destructiveHint` and
`idempotentHint` annotations. Six omit a title: Chat `list_messages`,
`search_messages`, `search_conversations` and all three People tools. The
2026-11-27 spike recorded a title on every tool but kept only a summary, not
the raw response, so whether these six already omitted it then is not
recorded; the live 2026-12-18 response is authoritative and the spike sentence
is marked superseded for titles.

The 53 distinct upstream tools that backed the 73 adapters at this re-check
left 49 unreferenced tools on `/mcp/v1`. None is a new overlap with a local
REST-only tool:

- **Gmail (13):** `apply_sensitive_message_label`,
  `apply_sensitive_thread_label`, `forward`, `label_message`, `label_thread`,
  `mark_message_spam`, `mark_thread_spam`, `trash_thread`, `unlabel_message`,
  `unlabel_thread`, `unmark_message_spam`, `unmark_thread_spam`,
  `untrash_thread`. No adapter in `src/bridge/adapters/gmail-read.ts` or
  `gmail-write.ts` maps these; `google_gmail_modify` maps
  `update_message_labels`, `google_gmail_trash` maps `trash_message` and
  `google_gmail_untrash` maps `untrash_message`.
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
  review. It requires a Google Workspace (GWS) Access Tool driven by an AI
  agent to use a Google MCP and prohibits obfuscating that requirement.
- **API and MCP pricing** (<https://developers.google.com/workspace/guides/quota-pricing>):
  Standard Tier remains free; across the eight generally available Google
  Workspace MCP servers named on the pricing page (Gmail, Calendar, Drive,
  Docs, Sheets, Slides, Chat and Tasks), use is capped at 5,000 requests per
  day, per project, per product. People is a generally available server, but
  the pricing page does not name it in that cap. Scaled Tier is available for
  the Gmail, Calendar and Drive APIs and for generally available Google
  Workspace MCP servers. Scaled Tier MCP billing applies to the Gmail,
  Calendar and Drive MCP servers. Google's wording (`gwscli` is the Workspace
  CLI):
  "External AI agents or similar access tools must use MCP or gwscli to obtain
  data from Google Workspace APIs. Starting February 1, 2027, external AI
  agents calling Google Workspace REST APIs directly are limited to Standard
  Tier quotas regardless of tier. Internal agentic use cases aren't required
  to use MCP and can choose to use REST APIs, MCP servers, or gwscli." The
  internal-use exception that can raise quotas without Scaled Tier requires
  the Cloud project to be used exclusively by internal organizational users
  and not to share API or MCP access externally. From 2027-04-01, Scaled Tier
  billing starts (REST overages and billed MCP servers); MCP servers have no
  daily no-charge allowance on the Scaled Tier. `search_threads` and
  `list_drafts` each count as 10 requests per call; failed `tools/call`
  responses that are not billed still count toward rate limits and the
  Standard daily cap.
- **Deadlines unchanged:** 2027-02-01 for the MCP/CLI requirement and
  2027-04-01 for Scaled billing.
- **No Forms or Admin SDK MCP endpoint.** The generally available server
  reference lists nine servers: the eight named in the pricing cap plus
  People. Classroom and Universal Search stay in Developer Preview.
- **Personal-account reads (2026-12-17):** Workspace MCP servers now allow
  read, list and search requests for personal Google Accounts without
  confirmation prompts, while shared or external writes and trashing actions
  still require confirmation ([release notes][release-notes]). This was input
  for a later review of the six `exact` reads held from `auto` by the
  form-elicitation gate at this re-check: `google_docs_get`, `google_docs_read`,
  `google_sheets_read`, `google_slides_get`, `google_slides_get_page` and
  `google_drive_export` ([docs/TOOLS.md](../TOOLS.md)). Routing was unchanged in
  this re-check; PR #279 replaced the hold with a fail-closed prompt relay
  (see "Later changes").
- **Saved approvals (2026-12-18):** users can view MCP approval history and
  revoke saved `Always allow` permissions in Workspace Studio; saved
  permissions expire after 90 days ([release notes][release-notes]).

Policy review dates were updated in `google-services-mcp` and
`google-workspace-admin-mcp` to 2026-12-18, with the next review due in
January 2027 before 2027-02-01.

## Later changes (2026-12-19–20)

Two changes landed after this re-check, so the counts and routing above are
historical:

- **PR #279 (2026-12-19, released `v0.1.129`)** made `--mode auto` register the
  union of REST-backed and Google-only tools (182 tools on `v1`, 167 on
  `v1self`) and route every adapter, including partial and confirmation-gated
  ones, to Google MCP. It added the 48 Google-only proxies and one partial
  `list_events` adapter for `google_calendar_list_events` (74 bridged: 24 read,
  50 write), and made `v1` the default MCP variant. The six reads above no
  longer stay on REST: prompts relay through form elicitation, and a client
  without form elicitation gets an error naming `--mode rest`.
- **PR #280 (2026-12-20, released `v0.1.130`)** added two discovery-backed
  dynamic REST tools, `google_rest_methods` and `google_rest_call`, covering
  425 methods across 12 REST APIs.

Current counts in [docs/TOOLS.md](../TOOLS.md): 74 bridged (24 read, 50 write),
48 Google-only, 57 rest-only (55 named tools plus the 2 dynamic REST tools) and
5 local = 184 tools in `auto`. All 102 `/mcp/v1` tools and all 80 `/mcp/v1self`
tools are covered. Strict `--mode google-mcp` registers 127 tools on `v1` and
105 on `v1self`. The default serve mode is `auto`; `--mode rest` keeps the
136-tool REST surface.

[release-notes]: https://developers.google.com/workspace/release-notes
