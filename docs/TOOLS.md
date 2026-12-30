# Tools reference

All tools are prefixed `google_` to avoid collisions with client-native tools.
Every tool that talks to a Google service accepts an optional `account`
argument (nickname) — when omitted, the default account is used.

Account nicknames are stored normalized: lowercased, with every character
other than letters, digits, `_` and `-` replaced by `_`. `Work Account` and
`work_account` are the same account, and any spelling that normalizes to it
works in tool calls.

## Registering a subset

Every tool definition is sent to the client on connect. Pass
`serve --services <list>` to register only some domains, where each name below
is the `google_<domain>_` prefix: `account`, `calendar`, `chat`, `contacts`,
`docs`, `drive`, `forms`, `gmail`, `rest`, `sheets`, `slides`, `tasks`,
`workspace`, `youtube`.

With no flag every tool registers, which is the default.

## Dynamic REST layer

Two discovery-backed tools cover every method of the 12 supported Google REST
APIs — Gmail, Calendar, Drive, People, Tasks, Sheets, Docs, Slides, Chat,
YouTube, Forms and Meet (425 methods at the bundled snapshot): `google_rest_methods`
and `google_rest_call`. They register in `rest` and `auto` mode, are absent
from strict `google-mcp`, and are selected alone by `--services rest`. Prefer
a named `google_*` tool when one covers the operation.

`google_rest_methods` inspects Google's public discovery catalogs without
calling them. Omit all arguments to list the 12 services; pass `method` (for
example `youtube.captions.download`) to describe one method's parameters,
request and response schema references (`$ref` names), scopes and media-upload
support; pass `service` and/or `query` to search method ids, paths and
descriptions with `limit` (default 50, max 200) and `offset` pagination; pass
`refresh: true` to force a live discovery fetch. Catalogs are cached per
service for 24 hours (time to live, TTL; `GOOGLE_MCP_DISCOVERY_TTL_MS`
overrides it) under the data directory with a bundled snapshot fallback when
offline. The snapshot carries parameters (including defaults and patterns),
scopes, upload metadata and schema references; method and parameter
descriptions are available only from a live catalog. Regenerate the snapshot
with `node scripts/generate-rest-discovery-snapshot.mjs`.

`google_rest_call` invokes a method by its discovery id:

- `method` (string, required) — fully qualified discovery method id, e.g.
  `chat.spaces.list`.
- `params` (object, optional) — path and query parameters keyed by discovery
  name. Repeated query parameters take an array. Standard query parameters
  `alt`, `fields` and `prettyPrint` are accepted too.
- `body` (object, optional) — JSON request body for methods that accept one.
- `upload` (object, optional) — `path` or `contentBase64`, plus `mimeType`, for
  methods with `supportsMediaUpload`; sent as `multipart/related` with `body`
  as the JSON metadata part. `path` must be a regular file inside
  `GOOGLE_MCP_UPLOAD_ROOT` (defaults to the save root); a relative path
  resolves against that root. Named attachment and upload tools keep their
  existing unrestricted local-path behavior.
- `saveToPath` (string, optional) — write the raw response bytes to a path
  inside the save root instead of returning them inline; a relative path
  resolves against the save root.
- `account` (string, optional) — account nickname to use.

`google_rest_call` refuses `gmail.users.messages.send` and
`gmail.users.drafts.send`; the named send tools confirm the message with the
user before sending.

Uploads are bounded by the method's discovery `maxSize` and
`GOOGLE_MCP_MAX_UPLOAD_BYTES` (default 128 MiB). Binary responses are returned
inline only under `GOOGLE_MCP_MAX_INLINE_RESPONSE_BYTES` (default 6 MiB); pass
`saveToPath` for larger downloads. Requests use a `GOOGLE_MCP_REQUEST_TIMEOUT_MS`
deadline (default 5 minutes).

Responses come back as parsed JSON, text, or a base64 binary object
`{ binary, contentType, size, data }`. Failures return one redacted error
line naming the HTTP status and the likely fix (re-authorize on 401, enable
the API or grant the method scope on 403, wait on 429).

## Bridge status

The server exposes the union of REST-backed tools and Google's Model Context
Protocol (MCP) tools by default. `--mode auto` (the default) registers every
REST-backed tool plus every Google MCP tool (186 tools on the default `v1`
surface; 171 on `v1self`). `--mode rest` registers the original REST surface
plus the two dynamic REST tools (138 tools). `--mode google-mcp` registers only
Google MCP-backed tools plus local account management (127 on `v1`; 105 on
`v1self`).

Each tool has one status:

- **bridged-read** — a local REST-backed read whose backend is Google's MCP
  tool. The adapter shapes arguments and results to the local contract.
- **bridged-write** — a local REST-backed write whose backend is Google's MCP
  tool. A `v1`-only write is absent from `v1self`. Confirmation-gated writes
  relay Google's MCP form elicitation (a prompt the server sends to the client
  for the user's answer). With `GOOGLE_MCP_GMAIL_REST_WRITES=on`, the three
  recoverable Gmail writes (`google_gmail_trash`, `google_gmail_untrash`,
  `google_gmail_modify`) run their local REST handler in `auto` instead; the
  switch defaults off and keeps them on Google MCP.
- **google-only** — a raw proxy of a Google MCP tool with no local REST
  counterpart. Registered in `auto` and `google-mcp`; absent in `rest`.
- **rest-only** — no Google MCP equivalent, or only one that cannot honor the
  local tool's contract. Registered in `rest` and `auto`; absent in
  `google-mcp`. REST-only named tools use Google REST. `google_youtube_transcript`
  and `google_youtube_frames` share the status because they register in the
  same modes; they call YouTube's public web endpoints over HTTP and need no
  Google account.
- **local** — account management. Runs in-process in every mode.

`exact`, `additive` and `partial` describe how faithfully a bridged adapter
matches the REST tool. `exact` returns the same keys and values after a
value-level audit; `additive` adds keys; `partial` omits or renames a key,
changes a value, caps a page, refuses an argument, or prompts for confirmation.
Google-native `size` is excluded from value comparison because Google reports
it as `1` or `1024` across reads. A value-level audit runs the bridged and REST
tools on throwaway objects and compares result keys, values and readback (the
record read back over REST after the write).

Counts against the 2026-12-18 Google surface: 74 bridged (24 read, 50 write),
48 google-only, 59 rest-only (55 REST-only named tools, the public YouTube
transcript and frames tools, and the 2 dynamic REST tools) and 5 local = 186
tools. In `auto`, every bridged and google-only tool routes
to Google MCP; with `GOOGLE_MCP_GMAIL_REST_WRITES=on`, the three Gmail writes
marked `restInAuto` use their local REST handler instead, `rest-only` tools
use REST and `local` tools run in-process. Google's `/mcp/v1` has 102 tools
and `/mcp/v1self` has 80; every one is covered by an adapter or raw proxy.

Default `--mcp-variant` is `v1`. On explicit `v1self`, 15 google-only proxies
whose upstream exists only on `v1` are absent, and 7 bridged local tools whose
upstream exists only on `v1` (or People, which has no `v1self` endpoint) fall
back to REST in `auto` or are absent in `google-mcp`.

On the strict `google-mcp` surface, the Docs, Sheets and Slides reads and
`google_drive_export` may ask for confirmation through MCP form elicitation
for files the app cannot open directly. That file-prompt gate is a precaution
whose source is not recorded, and it was not observed in the 2026-12-17 read
audit (no prompts were recorded). The bridge relays any prompt to the connected
client and returns its answer. A client that does not advertise form
elicitation gets an error naming `--mode rest` instead of waiting for a prompt
it cannot show; for a Google-only proxy, which has no named REST tool, the error
names `google_rest_call` as the `--mode rest` path. `auto` relays the same
prompts; when a client cannot render one the tool fails closed and never falls
back to REST silently.

Every Gmail send (`google_gmail_send`, `google_gmail_reply`,
`google_gmail_drafts_send`, and the `google_gmail_forward` proxy) confirms
through MCP form elicitation before it runs, on every backend (`rest`, `auto`,
and `google-mcp`). The prompt shows the account, the From and Reply-To
overrides when set, the effective To, Cc, and Bcc recipients, the subject, the
full body, and every attachment: local files by recipient filename, local path,
size, and SHA-256 digest; Drive files by name, id, and MD5 checksum when Drive
reports one, else a SHA-256 digest of bytes downloaded at preview time; draft
and forwarded originals by filename and size; draft attachments include parts Gmail returns inline in
`body.data` without an attachment id, each hashed by its bytes. When Drive
returns no checksum its size is checked and the bytes are downloaded through a
bounded read (aborted past the attachment limit) to compute SHA-256; a Drive
metadata or byte read failure, or an oversized file, refuses the send before
the prompt. Recipient and header-override fields containing a control
character such as a line break are refused before the prompt, because the send
path emits those values as header lines. A local attachment is read through the
same bounded reader as the send path and refused when unreadable or over the
attachment limit. A reply preview resolves its target the way the send path
does: the original `Reply-To` when set, else `From`, plus `replyAll`-derived and
explicit Cc, and the reply's own Bcc. A forward preview shows both the
plain-text and HTML comments when both are supplied, the original message's
sender, subject, and attachments, and the original body that the forward
discloses; `includeSignature` is refused because the confirmation cannot show
the signature Gmail would append. A draft send preview hashes each draft
attachment's bytes. A reply, draft, or forward preview reads the source message
through the Gmail REST API in every mode, including bridged modes, and fails
closed when that read fails.

After the user accepts, the preview is built again and compared with what they
approved, including attachment digests; a draft, original message, or
attachment that changed in the meantime refuses the send. The approved local
and Drive digests also travel to the send path, which requires a digest for
every local and Drive attachment and re-checks the bytes it is about to send
against it before building the message (REST send and reply, and local
attachments on the bridged path); a missing or mismatched digest refuses the
send. Gmail sends a draft or forward by its id, and the API has no
version-conditioned send, so an edit that lands in the moment between that
final check and the send cannot be excluded. A decline, a cancel, or a client
without form elicitation refuses the send, so nothing is sent. For a reply,
the body shown is the new body, not the quoted original. Set
`GOOGLE_MCP_SEND_CONFIRMATION=off` to disable the prompt (default on; an
unknown value fails startup).

On the bridged path, Google's endpoint prompts for external sends and can skip
sends to the account's own address or honor saved always-allow choices (Google
for Developers, "Handle user approvals with form elicitation",
<https://developers.google.com/workspace/guides/mcp-elicitation>, checked
2026-12-29), so its prompt still runs after this one where Google applies it.

`google_calendar_list_events` routes to Google MCP `list_events` in `auto` and
is `partial`: upstream has no `singleEvents` switch, so a recurring series is
not expanded into occurrences the way the REST handler does.

| Tool | Status |
| --- | --- |
| `google_gmail_get` | bridged-read |
| `google_gmail_threads_list` | bridged-read |
| `google_gmail_threads_get` | bridged-read |
| `google_gmail_drafts_list` | bridged-read |
| `google_gmail_drafts_get` | bridged-read |
| `google_gmail_labels_list` | bridged-read |
| `google_gmail_filters_list` | bridged-read |
| `google_calendar_list_calendars` | bridged-read |
| `google_calendar_get_event` | bridged-read |
| `google_drive_list` | bridged-read |
| `google_drive_get` | bridged-read |
| `google_drive_list_permissions` | bridged-read |
| `google_drive_download` | bridged-read |
| `google_drive_export` | bridged-read |
| `google_contacts_search` | bridged-read |
| `google_tasks_list_lists` | bridged-read |
| `google_tasks_list` | bridged-read |
| `google_sheets_get` | bridged-read |
| `google_sheets_read` | bridged-read |
| `google_docs_get` | bridged-read |
| `google_docs_read` | bridged-read |
| `google_slides_get` | bridged-read |
| `google_slides_get_page` | bridged-read |
| `google_tasks_create` | bridged-write |
| `google_tasks_update` | bridged-write |
| `google_tasks_complete` | bridged-write |
| `google_tasks_delete` | bridged-write |
| `google_gmail_send` | bridged-write |
| `google_gmail_reply` | bridged-write |
| `google_gmail_drafts_create` | bridged-write |
| `google_gmail_drafts_update` | bridged-write |
| `google_gmail_drafts_send` | bridged-write |
| `google_gmail_labels_create` | bridged-write |
| `google_gmail_labels_update` | bridged-write |
| `google_gmail_filters_create` | bridged-write |
| `google_gmail_trash` | bridged-write (REST opt-in) |
| `google_gmail_untrash` | bridged-write (REST opt-in) |
| `google_gmail_modify` | bridged-write (REST opt-in) |
| `google_gmail_delete` | rest-only |
| `google_calendar_create_event` | bridged-write |
| `google_calendar_create_meet` | rest-only |
| `google_calendar_update_event` | bridged-write |
| `google_calendar_delete_event` | bridged-write |
| `google_calendar_respond` | bridged-write |
| `google_drive_upload` | bridged-write |
| `google_drive_update` | bridged-write |
| `google_drive_delete` | rest-only |
| `google_drive_trash` | bridged-write |
| `google_drive_create_folder` | bridged-write |
| `google_drive_copy` | bridged-write |
| `google_drive_move` | rest-only |
| `google_drive_share` | bridged-write |
| `google_tasks_create_list` | bridged-write |
| `google_tasks_update_list` | bridged-write |
| `google_sheets_write` | bridged-write |
| `google_sheets_append` | bridged-write |
| `google_sheets_batch_update` | bridged-write |
| `google_sheets_add_sheet` | bridged-write |
| `google_sheets_delete_sheet` | bridged-write |
| `google_sheets_rename_sheet` | bridged-write |
| `google_sheets_insert_rows` | bridged-write |
| `google_sheets_delete_rows` | bridged-write |
| `google_sheets_set_named_range` | bridged-write |
| `google_docs_insert_text` | bridged-write |
| `google_docs_replace_text` | bridged-write |
| `google_docs_batch_update` | bridged-write |
| `google_docs_delete_range` | bridged-write |
| `google_docs_insert_table` | bridged-write |
| `google_docs_insert_inline_image` | bridged-write |
| `google_slides_replace_text` | bridged-write |
| `google_slides_add_slide` | bridged-write |
| `google_slides_delete_slide` | bridged-write |
| `google_slides_batch_update` | bridged-write |
| `google_slides_duplicate_slide` | bridged-write |
| `google_slides_move_slide` | bridged-write |
| `google_slides_create_textbox` | bridged-write |
| `google_slides_create_image` | bridged-write |
| `google_gmail_list` | rest-only |
| `google_gmail_list_attachments` | rest-only |
| `google_gmail_get_attachment` | rest-only |
| `google_gmail_message_to_pdf` | rest-only |
| `google_gmail_drafts_delete` | rest-only |
| `google_gmail_labels_delete` | rest-only |
| `google_gmail_vacation_get` | rest-only |
| `google_gmail_vacation_update` | rest-only |
| `google_gmail_sendas_list` | rest-only |
| `google_gmail_filters_delete` | rest-only |
| `google_calendar_list_events` | bridged-read |
| `google_calendar_create` | rest-only |
| `google_calendar_update` | rest-only |
| `google_calendar_delete` | rest-only |
| `google_calendar_free_busy` | rest-only |
| `google_drive_restore` | rest-only |
| `google_drive_delete_permission` | rest-only |
| `google_contacts_list` | rest-only |
| `google_contacts_create` | rest-only |
| `google_contacts_update` | rest-only |
| `google_contacts_get` | rest-only |
| `google_contacts_delete` | rest-only |
| `google_tasks_delete_list` | rest-only |
| `google_sheets_create` | rest-only |
| `google_sheets_get_named_ranges` | rest-only |
| `google_docs_create` | rest-only |
| `google_slides_create` | rest-only |
| `google_youtube_search` | rest-only |
| `google_youtube_upload` | rest-only |
| `google_youtube_get_video` | rest-only |
| `google_youtube_update_video` | rest-only |
| `google_youtube_my_videos` | rest-only |
| `google_youtube_list_playlists` | rest-only |
| `google_youtube_create_playlist` | rest-only |
| `google_youtube_delete_playlist` | rest-only |
| `google_youtube_add_to_playlist` | rest-only |
| `google_youtube_remove_from_playlist` | rest-only |
| `google_youtube_subscriptions` | rest-only |
| `google_youtube_list_comments` | rest-only |
| `google_youtube_insert_comment` | rest-only |
| `google_youtube_set_comment_moderation` | rest-only |
| `google_youtube_mark_comment_spam` | rest-only |
| `google_youtube_transcript` | rest-only |
| `google_youtube_frames` | rest-only |
| `google_forms_get` | rest-only |
| `google_forms_responses` | rest-only |
| `google_forms_create` | rest-only |
| `google_forms_add_question` | rest-only |
| `google_forms_update_question` | rest-only |
| `google_forms_delete_question` | rest-only |
| `google_forms_move_question` | rest-only |
| `google_forms_rename` | rest-only |
| `google_forms_delete` | rest-only |
| `google_forms_export_responses` | rest-only |
| `google_gmail_apply_sensitive_message_label` | google-only |
| `google_gmail_apply_sensitive_thread_label` | google-only |
| `google_gmail_forward` | google-only |
| `google_gmail_label_message` | google-only |
| `google_gmail_label_thread` | google-only |
| `google_gmail_mark_message_spam` | google-only |
| `google_gmail_mark_thread_spam` | google-only |
| `google_gmail_trash_thread` | google-only |
| `google_gmail_unlabel_message` | google-only |
| `google_gmail_unlabel_thread` | google-only |
| `google_gmail_unmark_message_spam` | google-only |
| `google_gmail_unmark_thread_spam` | google-only |
| `google_gmail_untrash_thread` | google-only |
| `google_drive_add_comment_reply` | google-only |
| `google_drive_get_shared_drive_metadata` | google-only |
| `google_drive_list_file_revisions` | google-only |
| `google_drive_list_shared_drives` | google-only |
| `google_drive_read_file_content` | google-only |
| `google_drive_request_access` | google-only |
| `google_drive_resolve_comment_thread` | google-only |
| `google_calendar_search_events` | google-only |
| `google_calendar_suggest_time` | google-only |
| `google_chat_list_messages` | google-only |
| `google_chat_search_messages` | google-only |
| `google_chat_search_conversations` | google-only |
| `google_chat_send_message` | google-only |
| `google_chat_create_conversation` | google-only |
| `google_chat_add_reaction` | google-only |
| `google_chat_list_memberships` | google-only |
| `google_chat_add_membership` | google-only |
| `google_chat_update_membership` | google-only |
| `google_chat_remove_membership` | google-only |
| `google_chat_mark_as_read` | google-only |
| `google_chat_mark_as_unread` | google-only |
| `google_chat_update_notification_settings` | google-only |
| `google_chat_get_notification_settings` | google-only |
| `google_sheets_batch_clear_values` | google-only |
| `google_sheets_copy_sheet_to_another_spreadsheet` | google-only |
| `google_sheets_insert_dimension` | google-only |
| `google_sheets_update_formulas` | google-only |
| `google_tasks_get_task` | google-only |
| `google_tasks_move_task` | google-only |
| `google_tasks_uncomplete_task` | google-only |
| `google_tasks_undelete_task` | google-only |
| `google_slides_read_slide_page_thumbnail` | google-only |
| `google_contacts_get_user_profile` | google-only |
| `google_contacts_search_directory_people` | google-only |
| `google_workspace_search_corpus` | google-only |
| `google_account_add` | local |
| `google_account_list` | local |
| `google_account_remove` | local |
| `google_account_set_default` | local |
| `google_account_status` | local |

`google_tasks_delete`, `google_calendar_delete_event`, `google_gmail_send`,
`google_gmail_reply`, `google_gmail_drafts_send` and `google_drive_share`
exist only on `v1`; `v1self` omits them. `google_gmail_filters_create` and
`google_drive_trash` exist on both variants and ask for confirmation either
way.
`google_calendar_delete_event` asks for confirmation on `v1`, and a
`google_calendar_respond` on a secondary calendar asks on both variants; a
primary-calendar response and create and update did not prompt in the audit.
The bridge relays the form and retries with the answer.

The Calendar writes refuse an attendee replacement and a recurrence change,
because `update_event` has no field for them. They also refuse an end-only
update, a date-only start without an end, and a `timeZone` without a start or
end: the upstream tool documents duration preservation only for a start given
alone, the local tool derives the missing end by reading the event, and the
local update applies `timeZone` only with a time range (a given `start`, with
or without `end`, whose missing end is derived from the stored event). Every
bridged Calendar write sends `notificationLevel: EXTERNAL_ONLY` when the
caller does not choose one, the REST default documented for
[`events.insert`], [`events.patch`] and [`events.delete`] (checked 2026-12-16).
Switching to `remindersUseDefault` on the REST update clears stored overrides
in the same patch; Google rejects `useDefault: true` while overrides remain
(recorded in `docs/research/write-audit-calendar-2026-12-16.md`).

[`events.insert`]: https://developers.google.com/workspace/calendar/api/v3/reference/events/insert
[`events.patch`]: https://developers.google.com/workspace/calendar/api/v3/reference/events/patch
[`events.delete`]: https://developers.google.com/workspace/calendar/api/v3/reference/events/delete

`google_calendar_respond` acts as the signed-in account. Unlike the local tool,
it does not read the event first to confirm that the account is on the attendee
list; Google applies its own rule, and an explicit `email` is refused.

The Calendar writes were audited against REST on 2026-12-16. Create timed full
arguments matched result keys and values on `v1` and `v1self`, and the full
update-fields case matched on `v1`, after mapping upstream `availability` to
REST `transparency` and the upstream link host to the REST host; create and
update readbacks matched for timed, all-day, recurring, range and reminder
updates, including `timeZone` with a lone timed start. All four writes stay
`partial`: create and update results omit `reminders` for calendar default
reminders; create drops a self-only attendee list and, with the account plus
another address (a plus-alias of it), carried the account as `accepted` where
REST kept `needsAction`, plus a Meet link REST did not create;
`google_calendar_delete_event` matched result and effect (status `cancelled`
on readback) but notification delivery was not measured; `respond` result
times and attendee items differ and a secondary-calendar response changed the
organizer entry instead of the account attendee. The record is
`docs/research/write-audit-calendar-2026-12-16.md`.

`google_calendar_create_meet` stays on REST. The upstream create tool can add a
Meet link, but its result carries no conference data, so the local tool's
`hangoutLink` cannot be returned.

The Drive writes upload inline text, a local file `path` (read as bytes and
sent as base64 content, with type conversion disabled on create), or blank
native files, rename, replace a blob's content, copy, trash and create
folders. A local `path` over `GOOGLE_MCP_MAX_UPLOAD_BYTES` (default 128 MiB)
is refused before reading, naming `--mode rest` to stream a larger file. They
refuse a combined rename and content replacement, a type-only change,
non-empty content or a local `path` on a Google-native type named by the
`mimeType` argument (empty content is treated as omitted), an empty
non-Google-native upload (content and path omitted or content empty), and an
empty content replacement, each naming `--mode rest`. A content replacement
uses a `v1`-only
upstream tool and is refused on `v1self`. A content replacement on an existing
Google-native file without a `mimeType` argument is not pre-checked; upstream
rejects it where REST accepts the call. A content update's result carries only
`id`, `mimeType` and `modifiedTime`, because the revision tool returns no other
fields; the stored `mimeType` follows the content type as it does on REST. An empty
`parentFolderId` is omitted, so folder creation and upload place the file at
the root as REST does. A copy with no `name` is named `Copy of <name>` on
`v1self` where REST keeps the source name, and `google_drive_trash` prompts for
approval on both variants and returns no file record. Google appends the
signed-in account id as `ouid` to file view links; the Drive read and write
adapters drop that parameter, and a live `google_drive_get` on a native Doc
matched the REST link with no `ouid`.

The Drive writes were audited against REST on 2026-12-17. Nested, root and
empty-parent folder creation matched REST result, readback and link on `v1` and
`v1self`, so `google_drive_create_folder` is `exact`.
Uploads of text, JSON, nested files and blank native Docs matched REST result
keys and values on `v1`; text also matched on `v1self`, the blank Sheet matched
on `v1self`, and uploads with an empty `parentFolderId` matched root placement
on both variants.
Rename and trash matched on `v1` and `v1self`. Content replacement readback
and bytes matched on `v1` only; its result stays `partial` because it omits
fields REST returns, and a content replacement on an existing native file fails
upstream where REST accepts it.
Named and native copies matched result keys and values on `v1`; an unnamed copy
is named `Copy of <name>` on `v1self`, as noted above. Google reports `size` as
`1` or `1024` for Google-native files across reads and writes, so native `size`
is excluded from the parity comparison. The other four writes stay `partial`
(audit: `docs/research/write-audit-drive-2026-12-17.md`).

`google_drive_move` stays on REST:
`update_file` with `parentId` was measured to make the destination the only
parent, while the local tool removes just the named one. Permanent delete,
restore and permission changes also stay on REST.

`google_drive_share` is bridged on `v1` only (`share_file` is absent from
`v1self`) and stays `partial`. Domain sharing, an owner or `transferOwnership`
role and `sendNotificationEmail: false` are refused naming `--mode rest`. Link
sharing returns the REST `{id: "anyoneWithLink"}` result. User and group shares
read the permission id back with `get_file_permissions`; if no permission
matches, the result is `{id: null, warning}` saying the share may be in effect
instead of an error. The call prompts for an `approval_choice` on `v1`. The
REST share service now sends `sendNotificationEmail` only for user and group
permissions, because the
[Drive `permissions.create` reference][drive-permissions-create] allows that
parameter only for those types.

The Sheets value writers and the three raw batch-update tools are bridged:
`google_sheets_write`, `google_sheets_append`, `google_sheets_batch_update`,
`google_docs_batch_update` and `google_slides_batch_update`. The batch tools
pass the caller's request array through unchanged. `RAW` value input is refused
because the upstream writers expose no input option; a live call showed `=1+1`
stored as `2`, consistent with `USER_ENTERED`, the local default.

The five workspace writers were audited against REST on 2026-12-13: the
persisted values, tabs, text and slide counts matched. `google_sheets_batch_update`
returns the REST keys plus `status`. The Docs batch result omits
`commentUpdateState` and `suggestionResponses`; the Slides batch result omits
`commentUpdateState` and `writeControl`. Both stay `partial`.
`google_sheets_create`, `google_docs_create` and `google_slides_create` stay
on REST: no upstream tool creates them.

The granular Docs, Sheets and Slides writers were bridged and audited against
REST on 2026-12-18 (record:
`docs/research/write-audit-workspace-2026-12-18.md`).
`google_sheets_add_sheet`, `google_sheets_rename_sheet`,
`google_sheets_insert_rows` and `google_sheets_delete_rows` return the REST
keys plus `status`, so they are `additive`; the Sheets deletes ask for an
`approval_choice` on both variants, and the bridge relays the prompt.
`google_sheets_set_named_range` is `exact`. The five Docs writers
(`google_docs_insert_text`, `google_docs_replace_text`,
`google_docs_delete_range`, `google_docs_insert_table`,
`google_docs_insert_inline_image`) and the seven Slides writers
(`google_slides_replace_text`, `google_slides_add_slide`,
`google_slides_delete_slide`, `google_slides_duplicate_slide`,
`google_slides_move_slide`, `google_slides_create_textbox`,
`google_slides_create_image`) matched REST result and readback and are `exact`.
Docs `update_doc` wraps each batch reply in an
`api_replies` envelope; the adapters flatten it back to the REST `replies`
array, and the rechecked `google_docs_batch_update` stays `partial` for the two
missing keys. A non-empty `errors` entry inside the envelope fails the call
with an unconfirmed-write message instead of reporting success. The five
granular Docs writers also require at least one reply before claiming success.
`google_slides_move_slide` confirms the expected post-move position from
before-and-after deck reads on both backends, because `updateSlidesPosition`
returns an empty reply, and reports it as `position`. The REST service's move
result was fixed the same way.

Tasks ids from Google's MCP endpoint are raw strings, while the REST API and
the local tools use unpadded base64url. The bridge converts the observed
16-character base64url task and list ids in both directions, so an id from a
bridged Tasks tool works with REST tools and an id from a REST tool works with
bridged Tasks tools. One default-list task id in a live sample used a
`digits:digits:digits` shape; it is returned unchanged with a `warning` field
and refused on writes, so use `--mode rest` for that task. Use `@default` or
`~default` for the default list. If a read receives an id in an unrecognized
shape, it returns that id unchanged and adds a `warning` field on that item
and on the result page rather than failing the page; a write whose upstream
result carries such an id still reports success and adds the same warning.
Writes refuse an unrecognized id before calling Google, unless that id is
canonical base64url that decodes to a 16-character raw id; in that narrow case
it is decoded and the warning is advisory. Do not pass a flagged id back to a
bridged Tasks write; use `--mode rest` for it. `google_tasks_create` forwards
a named task list. Update, complete and delete find the task by id alone, so a
named task list is rejected rather than silently ignored. Google's
`complete_task` marks the task hidden, so `google_tasks_list` omits it where a
REST-completed task stays listed. All four Tasks writes stay `partial` (audit:
`docs/research/write-audit-tasks-2026-12-14.md`).
A live `tools/list` on 2026-12-18 shows the Tasks endpoint now also serves
`create_task_list` and `update_task_list` on both variants, along with
`get_task`, `move_task`, `uncomplete_task` and `undelete_task`. The two list
writes are bridged, matched REST result and list readback in the 2026-12-18
audit, and are `exact`. No upstream tool deletes a whole task list, so
`google_tasks_delete_list` stays on REST.

The Gmail writes read local attachment paths and send them as inline base64
content with filename and MIME type; a custom `cid` is refused because upstream
addresses inline attachments as `cid:attN` by list position. They also refuse
Drive file ids, `from`, `replyTo`, and a `threadId` on a draft update (upstream
has no field for them). The
bridged `google_gmail_modify` also refuses `TRASH` (use the trash or untrash
tool) and `SPAM` (no bridged tool sets it; use `--mode rest`); with
`GOOGLE_MCP_GMAIL_REST_WRITES=on` in `auto`, that tool runs its REST handler
and the upstream label guard does not apply, so the REST API handles the
labels directly. `google_gmail_reply` does
not forward its required `threadId`: the upstream `reply` tool addresses the
message by `messageId` and has no thread argument. An empty `threadId` is
refused; a non-empty one that names a different thread is not checked, because
the reply has no thread field to carry it.

Google's Gmail MCP endpoint refused calls on messages in Spam during the
2026-12-21 check with the tool error "I can't use spam messages."
(`docs/research/gmail-spam-refusal-2026-12-21.md`). With
`GOOGLE_MCP_GMAIL_REST_WRITES=on`, `google_gmail_trash`,
`google_gmail_untrash`, and `google_gmail_modify` run their local REST handler
in `auto` instead of calling Google MCP, so they avoid the Spam refusal and
the per-call `trash_message` approval observed on 2026-12-21 (no saved
approval option appeared in that form; see the research note). Their local
REST handlers return only `{id, labelIds}` in `auto` and `rest`, with no
message content. The switch defaults off, keeping all three on Google MCP;
an unknown value fails startup. The former `GOOGLE_MCP_SPAM_REST_FALLBACK`
name is honored when the new name is unset or empty. Read adapters such as
`google_gmail_get`, Google-only tools, and every other Gmail write stay on
Google MCP (or REST when they have no adapter) and keep the Spam refusal.
Strict `google-mcp` mode routes all three to Google MCP, where Spam messages
keep the refusal and `google_gmail_modify` refuses `TRASH`/`SPAM` labels
before any call. Every other Google MCP failure returns its error and is never
retried on REST.

`auto` mode already runs REST-only tools locally, so `google_gmail_list`,
`google_gmail_get_attachment`, and `google_rest_call` can return Spam snippets
or bodies regardless of this routing.

The Gmail writes were audited against REST on 2026-12-15. The label create and
update tools matched effect and result values after upstream visibility
spellings were mapped back to the REST casing, so both are `exact`; an
unrecognized upstream visibility spelling is omitted from the result. Draft
create and update matched for supported arguments but keep their custom `cid`,
Drive file id, and header refusals. Send, reply, and draft send omit REST's
`labelIds`;
bridged trash and untrash omit `labelIds`. When routed locally (in `rest`, or
in `auto` with the opt-in), the local REST handlers for trash, untrash, and
modify return only `{id, labelIds}`. Filter
creation stays `partial` because the upstream tool stores
`criteria.excludeChats: true` where REST omits it, and it has no
`criteria.negatedQuery`, `criteria.excludeChats` or `action.forward` field, so
on the bridge the adapter refuses those arguments; use `--mode rest`. The
record is `docs/research/write-audit-gmail-2026-12-15.md`.

The bridged reads were audited against REST on 2026-12-17 (record:
`docs/research/read-audit-2026-12-17.md`). Docs get/read, Sheets read (ROWS and
COLUMNS), Slides get/get-page and Drive export matched REST key for key and
value for value on both `v1` and `v1self` and are `exact`; `auto` routes them
to Google MCP and relays any form-elicitation prompt (the audit recorded no
prompts). Docs get/read lift the first tab's `body`, `documentStyle` and
`namedStyles` from upstream's tabs envelope, Sheets read transposes rows
locally for COLUMNS (preserving leading empty cells and trimming trailing
ones), and Drive export strips the UTF-8 byte-order mark Google prepends to
`text/plain` exports. Gmail thread and draft
list items, thread and draft detail `historyId`, thread list items and label
casing now project to the REST shape; those reads stay `partial` because the
audited inbox message's body differed (REST 796 characters against upstream
777), sender, recipient and date strings lose header formatting, upstream's
metadata format omits subject and snippet, labels omit
the legacy `YELLOW_STAR` system label, filters omit `action.forward` and
`criteria.excludeChats` and use `criteria.containWords` for `query`, and the
50-per-page upstream cap refuses a 51-100 `maxResults` instead of reducing it.
Calendar `get_event` matched an override-reminder event on both variants after
converting UTC times to the stored zone offset, rewriting the link host and
rebuilding reminders; it stays `partial` because upstream omits reminders for
calendar-default events (REST reports `{useDefault: true}`), attendee items
carry upstream-only fields, and an event with no time zone cannot be converted.
`list_calendars` omits `isPrimary` and `accessRole`. Sheets get matches REST
metadata without a range and refuses `range` because upstream returns metadata
only. Drive list sends the REST sort order and default page size 25; a query
matches items, order and values apart from the extra `parents` and `trashed`
fields, while the no-query recent listing returns a different item set from
REST's Drive listing. Tasks list keeps the `~default` id and flagged
unrecognized task ids against REST's opaque ids, refuses `dueBefore`/`dueAfter`,
and keeps the `complete_task` hidden difference. Contacts search has no REST
baseline on the audited account (the REST call returned an insufficient
authentication scopes error); upstream returns only a name and one email.

## Paginated lists

Every tool that lists many items returns one page in a fixed shape:

```json
{ "items": [ ... ], "nextPageToken": "..." }
```

`nextPageToken` is present only when another page exists. Pass it back as
`pageToken` to fetch that page; when it is absent you have everything.

A few list tools return a bare array instead and have no pagination: Gmail
labels and filters, Contacts search, and Drive file permissions. Contacts
search is capped at 25 results, the same cap the REST tool has, and carries
only the name and one email that Google reports — no `resourceName` or
`phones`, because the endpoint exposes neither.

In `--mode google-mcp`, a page size above what the upstream tool accepts is
refused with an error naming the cap, never silently clamped. Where Google
returns no continuation token and the cap is below the local default, the tool
is not bridged at all. `google_tasks_list_lists` returns `{items}`: Google
sends every list in one response with a `hasMoreItems` flag, and the tool
errors if that flag is set rather than returning a short list.

## Local file I/O

Tools that touch the local filesystem share one pair of arg names.

| direction | arg | result |
| --- | --- | --- |
| read a local file | `path` | — |
| write bytes to a local file | `saveToPath` | `{ savedTo }` in place of the inline payload |

With `saveToPath` the raw bytes are written to that path and the inline payload
(`dataBase64`, `text`) is omitted; the result carries `savedTo` and `kind:
"saved"` alongside the tool's metadata. Missing parent directories are created
recursively, so a path under a directory that does not exist yet still works.

Writes are confined to a save root: `GOOGLE_MCP_SAVE_ROOT` when set, otherwise
`~/Downloads`. A path outside it is refused before any Google API call, and so
is a symlink inside the root that points out of it. This keeps
attacker-controlled bytes (an email attachment, a shared Drive file) away from
shell rc files and SSH keys.

| tool | reads `path` | writes `saveToPath` |
| --- | --- | --- |
| `google_gmail_send` | yes | — |
| `google_gmail_reply` | yes | — |
| `google_gmail_drafts_create` | yes | — |
| `google_gmail_drafts_update` | yes | — |
| `google_drive_upload` | yes | — |
| `google_drive_update` | yes | — |
| `google_youtube_upload` | yes | — |
| `google_youtube_transcript` | — | yes |
| `google_youtube_frames` | — | yes |
| `google_drive_download` | — | yes |
| `google_gmail_get_attachment` | — | yes |
| `google_gmail_message_to_pdf` | — | yes |
| `google_drive_export` | — | yes |

## Account management

### `google_account_add`

Start the OAuth consent flow to connect a new Google account. Opens a browser for
sign-in. An existing account name is refused rather than overwritten: remove it
first or pick a different nickname.

Authorization must return a refresh token. If it does not, no account is saved;
authorize again rather than leaving an account that can work only until its
first access token expires. An already-stored account with an expired access
token but no refresh token reports the same recovery: remove and re-add it.

New account records remember the OAuth client ID that authorized them. If the
configured client changes, those accounts are refused rather than sending a
refresh token to the wrong client; restore the original credentials or
remove and re-add the account. Legacy records without this field remain
compatible.

| arg | type | notes |
| --- | --- | --- |
| `name` | string | required. Account nickname (e.g. `personal`, `work`). |
| `openBrowser` | boolean | optional, default true. Set false to print the auth URL only. |

### `google_account_list`

List connected accounts with email and default status. No args.

### `google_account_remove`

Disconnect an account and delete its stored tokens.

| arg    | type   | notes                                 |
| ---    | ---    | ---                                   |
| `name` | string | required. Account nickname to remove. |

### `google_account_set_default`

Set which account is used when no `account` is specified.

| arg    | type   | notes                                         |
| ---    | ---    | ---                                           |
| `name` | string | required. Account nickname to use as default. |

### `google_account_status`

Show credential configuration, data directory, connected accounts and token health. No args.

## Gmail

### `google_gmail_send`

Send an email from the connected account. Two size limits apply and are
checked before the request: a single attachment may not exceed 18 MiB, and the
base64-encoded message may not exceed Gmail's 25 MiB, which an attachment
costs about a third more than its file size to fit. Both errors name the limit
that was hit. Attachment filenames that are not ASCII are RFC 2231-encoded, and
a long non-ASCII subject is folded into several RFC 2047 encoded-words.

| arg | type | notes |
| --- | --- | --- |
| `to` | string \| string[] | required. Recipient(s). |
| `subject` | string | required. |
| `body` | string | required. |
| `cc` | string \| string[] | optional. |
| `bcc` | string \| string[] | optional. |
| `bodyType` | `text` \| `html` | optional, default `html`. Plain text is escaped; `text` opts out |
| `attachments` | object[] | optional. Files `{ path, filename?, mimeType?, disposition?, cid? }`. |
| `driveFileIds` | string[] | optional. Drive files by ID (under Gmail limit). |
| `from` | string | optional. Send-as alias or address for the From header. |
| `replyTo` | string | optional. Address for the Reply-To header. |
| `threadId` | string | optional. Thread ID to join an existing conversation. |

Google-native Drive files (Docs, Sheets, Slides, …) cannot be attached: they
have no raw bytes, so the send is refused and names the file. Export the file
(`google_drive_export`) and attach the exported copy, or share the link.

`threadId` only decides which conversation Gmail files the message under. It
does not set `In-Reply-To`/`References`, so per-message reply threading stays
the caller's job (`google_gmail_reply` does both for a known message).

Confirms the message with the user through MCP form elicitation before
sending; see the send-confirmation note above.

### `google_gmail_list`

List messages, newest first, with an optional Gmail search query.

| arg | type | notes |
| --- | --- | --- |
| `query` | string | optional. Gmail syntax, e.g. `from:bob newer_than:2d`. |
| `maxResults` | number (1–100) | optional, default 25. |
| `pageToken` | string | optional. From a previous page's `nextPageToken`. |

### `google_gmail_get`

Fetch a single message with parsed headers, body and attachment metadata.

| arg  | type   | notes                 |
| ---  | ---    | ---                   |
| `id` | string | required. Message ID. |

### `google_gmail_threads_list`

List conversation threads, newest first, with an optional Gmail search query.

| arg | type | notes |
| --- | --- | --- |
| `query` | string | optional. Gmail syntax, e.g. `from:bob newer_than:2d`. |
| `maxResults` | number (1–100) | optional, default 25. |
| `pageToken` | string | optional. From a previous page's `nextPageToken`. |

### `google_gmail_threads_get`

Fetch a full conversation thread with every message parsed (headers, body,
attachments).

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Thread ID. |
| `format` | `full` \| `metadata` \| `minimal` | optional, default `full`. |

### `google_gmail_modify`

Add or remove labels on a message (mark read/unread, star, archive…).

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Message ID. |
| `addLabels` | string[] | optional. e.g. `STARRED`, `INBOX`, `TRASH`. |
| `removeLabels` | string[] | optional. e.g. `UNREAD`. |

### `google_gmail_reply`

Reply to an existing message inside its thread, preserving threading headers. The
reply goes to the message's `Reply-To` address when it sets one (mailing lists,
support desks), otherwise to `From`. Set `replyAll` to CC everyone on the
original message, or pass `cc`/`bcc` explicitly.

| arg | type | notes |
| --- | --- | --- |
| `threadId` | string | required. Thread of the conversation. |
| `messageId` | string | required. Message being replied to. |
| `body` | string | required. |
| `bodyType` | `text` \| `html` | optional, default `html`. Plain text is escaped; `text` opts out |
| `attachments` | object[] | optional. Files `{ path, filename?, mimeType?, disposition?, cid? }`. |
| `driveFileIds` | string[] | optional. Drive files by ID (under Gmail limit). |
| `from` | string | optional. Send-as alias or address for the From header. |
| `replyTo` | string | optional. Address for the Reply-To header. |
| `cc` | string \| string[] | optional. Explicit CC, merged with `replyAll` results. |
| `bcc` | string \| string[] | optional. Explicit BCC. Never derived. |
| `replyAll` | boolean | optional. CC the original `To` + `Cc`, minus this account. |

Confirms the reply with the user through MCP form elicitation before sending;
the prompt shows the original subject (`Re: …`) and the new body.

### `google_gmail_list_attachments`

List attachments on a message (metadata only, no bytes).

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Message ID. |

### `google_gmail_get_attachment`

Download a single attachment by message ID and attachment ID. The result always
carries a `kind` discriminating which payload it holds:

| `kind` | payload | when |
| --- | --- | --- |
| `text` | `text` | text-like MIME type that decodes as UTF-8 |
| `base64` | `dataBase64` | binary MIME type, or text that is not valid UTF-8 |
| `saved` | `savedTo` | `saveToPath` was passed; bytes are on disk |

Text that is not valid UTF-8 (Latin-1, UTF-16) comes back as `base64` rather
than being mangled into replacement characters. Gmail rotates `attachmentId`
on every fetch, so `partId` is the stable key — an empty `partId` means the
attachment sits on the message root part. A lookup that matches no part falls
back to the message's only attachment; with several parts it is an error that
names the known parts (root shown as `<root>`) rather than guessing. The result
never labels unknown bytes as `application/octet-stream`. Attachments over 6 MB are
rejected inline — pass `saveToPath` to write the raw bytes to a local file
instead. The path must be inside the save root (`GOOGLE_MCP_SAVE_ROOT`, default
`~/Downloads`).

The cap is measured on the JSON-RPC frame the client receives, not the raw bytes.
The payload is escaped twice on the way out (into `content[0].text`, then into
the envelope), so NUL-heavy text costs about 7x its raw size, and base64 costs
about 1.33x plus envelope overhead. An attachment whose raw size equals the cap
is rejected for that overhead. The error message reports both sizes. The cap
does not apply when saving to disk.

`size` is the number of decoded bytes actually returned, so it is present even
when Gmail omits a size for the part. A response that carries no attachment
data is an error rather than an empty download.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Message ID. |
| `attachmentId` | string | required. From `list_attachments`. |
| `partId` | string | optional. Stable part ID; `""` means the root part. |
| `filename` | string | optional. From `list_attachments`; disambiguates a rotated `attachmentId`. |
| `mimeType` | string | optional. From `list_attachments`; narrows the filename match. |
| `size` | number | optional. From `list_attachments`; narrows the filename match. |
| `saveToPath` | string | optional. Local path inside the save root to write the raw bytes to. |
| `maxBytes` | number | optional, default 6291456. Caps raw and framed size; ignored when saving. |

### `google_gmail_message_to_pdf`

Write a message to a PDF as text, for a receipt or invoice that exists only in
the message body. The document carries a header block (From, To, Subject, Date,
Message ID), the body text, and a footer stating that it is a rendition rather
than the original.

A message that already carries a PDF attachment is refused, because that file
is the sender's document; `google_gmail_get_attachment` retrieves it. `force`
overrides the refusal. The check looks at the whole part tree for a part typed
`application/pdf` or named `.pdf`, so an inline part with no attachment id is
caught too.

The message's own HTML is never fetched or executed. An HTML-only body is
reduced to text by removing script, style, iframe, object and embed contents,
turning block boundaries into line breaks, and decoding entities; remote images
are not loaded. Bodies over 2 MB are refused rather than scanned. The built-in
fonts cover Windows-1252 (Western European) characters, so any other character
is written as `?` and counted in `replacedCharacters` rather than dropped
silently.

The file is written to a sibling temp path and renamed over the target, so a
failure cannot leave a truncated PDF under that name. An existing file is left
alone unless `overwrite` is set.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Message ID. |
| `saveToPath` | string | required. Local path inside the save root for the PDF. |
| `overwrite` | boolean | optional, default false. Replace an existing file. |
| `force` | boolean | optional, default false. Render despite a PDF attachment. |

### `google_gmail_drafts_create`

Create a draft email (not sent).

| arg | type | notes |
| --- | --- | --- |
| `to` | string \| string[] | required. Recipient(s). |
| `subject` | string | required. |
| `body` | string | required. |
| `cc` | string \| string[] | optional. |
| `bcc` | string \| string[] | optional. |
| `bodyType` | `text` \| `html` | optional, default `html`. Plain text is escaped; `text` opts out |
| `attachments` | object[] | optional. Files `{ path, filename?, mimeType?, disposition?, cid? }`. |
| `driveFileIds` | string[] | optional. Drive files by ID (under Gmail limit). |
| `from` | string | optional. Send-as alias or address for the From header. |
| `replyTo` | string | optional. Address for the Reply-To header. |

### `google_gmail_drafts_update`

Replace the contents of an existing draft (recipients, subject, body,
attachments). Same args as `google_gmail_drafts_create`, plus:

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Draft ID to update. |
| `threadId` | string | optional. When the draft continues a thread. |

### `google_gmail_drafts_list`

List draft emails.

| arg | type | notes |
| --- | --- | --- |
| `maxResults` | number (1–100) | optional, default 25. |
| `pageToken` | string | optional. From a previous page's `nextPageToken`. |

### `google_gmail_drafts_get`

Fetch a single draft with parsed headers, body and attachment metadata.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Draft ID. |

### `google_gmail_drafts_send`

Send an existing draft email. Confirms the draft with the user through MCP form
elicitation before sending; the prompt shows the draft's recipients, subject,
body, and attachments.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Draft ID. |

### `google_gmail_drafts_delete`

Delete a draft email.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Draft ID. |

### `google_gmail_labels_list`

List all Gmail labels. No args beyond `account`.

### `google_gmail_labels_create`

Create a custom Gmail label.

| arg | type | notes |
| --- | --- | --- |
| `name` | string | required. Label name. |
| `messageListVisibility` | string | optional. e.g. `show` or `hide`. |
| `labelListVisibility` | string | optional. e.g. `labelShow` or `labelHide`. |

### `google_gmail_labels_delete`

Delete a Gmail label.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Label ID. |

### `google_gmail_labels_update`

Update a Gmail label (partial).

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Label ID. |
| `name` | string | optional. New label name. |
| `messageListVisibility` | string | optional. e.g. `show` or `hide`. |
| `labelListVisibility` | string | optional. e.g. `labelShow` or `labelHide`. |

### `google_gmail_vacation_get`

Get the Gmail vacation (out-of-office) responder settings. No args beyond `account`.

### `google_gmail_vacation_update`

Update the vacation responder.

| arg | type | notes |
| --- | --- | --- |
| `enableAutoReply` | boolean | optional. Turn auto-reply on/off. |
| `responseSubject` | string | optional. |
| `responseBodyPlainText` | string | optional. |
| `responseBodyHtml` | string | optional. |
| `startTime` | string | optional. ms epoch string. |
| `endTime` | string | optional. ms epoch string. |

### `google_gmail_sendas_list`

List Gmail send-as aliases. No args beyond `account`.

### `google_gmail_filters_list`

List Gmail filters (auto-archive/apply rules). No args beyond `account`.

### `google_gmail_filters_create`

Create a Gmail filter with match criteria and an action.

| arg | type | notes |
| --- | --- | --- |
| `criteria` | object | opt. fields listed below. |
| `action` | object | opt. `addLabelIds`, `removeLabelIds`, `forward`. |

`criteria` fields: `from`, `to`, `subject`, `query`, `negatedQuery`,
`hasAttachment`, `excludeChats`. On the Google MCP bridge,
`criteria.negatedQuery`, `criteria.excludeChats` and `action.forward` are
refused because the upstream tool has no field for them; use `--mode rest`.

### `google_gmail_filters_delete`

Delete a Gmail filter. Arg: `id` (required).

### `google_gmail_trash`

Move a message to trash.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Message ID. |

### `google_gmail_untrash`

Restore a message from trash.

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Message ID. |

### `google_gmail_delete`

Permanently delete a message (irreversible).

| arg | type | notes |
| --- | --- | --- |
| `id` | string | required. Message ID. |

## Calendar

### `google_calendar_list_calendars`

List calendars the account can access. Args: `pageToken` (optional, from a
previous page's `nextPageToken`).

### `google_calendar_create`

Create a secondary calendar.

| arg | type | notes |
| --- | --- | --- |
| `summary` | string | required. Calendar name. |
| `timeZone` | string | optional. IANA timezone (e.g. `America/Los_Angeles`). |
| `description` | string | optional. |

### `google_calendar_update`

Partially update a calendar's metadata. `calendarId` required; all other
fields optional. `summary`, `timeZone`, `description` update the calendar
itself; `colorId` (1–24) updates the calendar's color in your view.

| arg | type | notes |
| --- | --- | --- |
| `calendarId` | string | required. Calendar ID. |
| `summary` | string | optional. New calendar name. |
| `colorId` | string | optional. Color ID (1–24). |
| `timeZone` | string | optional. IANA timezone. |
| `description` | string | optional. |

### `google_calendar_delete`

Delete a secondary calendar permanently (destructive). Args: `calendarId`
(required).

### `google_calendar_list_events`

List upcoming events, optionally filtered by time range or query. Recurring
events are expanded into individual occurrences (`singleEvents`), oldest first
within the requested range.

| arg | type | notes |
| --- | --- | --- |
| `timeMin` | string (ISO 8601) | optional, default now. |
| `timeMax` | string (ISO 8601) | optional. |
| `maxResults` | number (1–250) | optional, default 25. |
| `q` | string | optional free-text search. |
| `calendarId` | string | optional, default primary. |
| `pageToken` | string | optional. From a previous page's `nextPageToken`. |

Omitting `timeMin` means "from now", not "everything": the API's own default
starts at the oldest event in the calendar, so the first page would be years of
history rather than what is coming up.

A page token continues the query it was issued for: the original `timeMin`,
`timeMax`, `q`, `calendarId` and account travel inside it. Pass it back on its
own; only `maxResults` may be changed. Supplying a different filter or calendar
alongside a page token is rejected rather than silently ignored, and a token
this server did not issue is refused — omit `pageToken` to start a new query.

An occurrence carries the same fields as a single event plus `recurringEventId`
(the series' id) and `originalStartTime` (when that occurrence was scheduled).
Use the occurrence's own `id` to update or delete just that one; use
`recurringEventId` to address the series. `status` is `confirmed`, `tentative`
or `cancelled`.

### `google_calendar_create_event`

Create a timed or all-day event.

| arg | type | notes |
| --- | --- | --- |
| `summary` | string | required. |
| `start` | string | required. RFC3339 datetime or `YYYY-MM-DD` for all-day. |
| `end` | string | required. RFC3339 datetime or `YYYY-MM-DD` (exclusive) for all-day. |
| `description` | string | optional. |
| `location` | string | optional. |
| `attendees` | string[] (emails) | optional. |
| `timeZone` | string | optional. IANA zone; required for recurring timed events. |
| `recurrence` | string[] | optional. RRULE strings, e.g. `["RRULE:FREQ=WEEKLY;BYDAY=TH"]`. |
| `reminderMethod` | enum | optional. `email` or `popup`. |
| `reminderMinutes` | number | optional. Minutes before event. |
| `remindersUseDefault` | boolean | optional. Use calendar default reminders instead of overrides. |
| `sendUpdates` | enum | optional. `all`, `externalOnly`, or `none`. |
| `transparency` | enum | optional. `opaque` (busy) or `transparent` (free). |
| `colorId` | string | optional. Event color ID (1-11). |
| `calendarId` | string | optional, default primary. |

### `google_calendar_create_meet`

Create a calendar event with an attached Google Meet link.

| arg | type | notes |
| --- | --- | --- |
| `summary` | string | required. |
| `start` | string | required. RFC3339 datetime. |
| `end` | string | required. RFC3339 datetime. |
| `description` | string | optional. |
| `attendees` | string[] (emails) | optional. |
| `calendarId` | string | optional, default primary. |

### `google_calendar_get_event`

Fetch a single event by ID. Args: `eventId` (required), `calendarId` (optional).

### `google_calendar_update_event`

Partially update an existing event. `eventId` required; all other fields
optional (`summary`, `description`, `location`, `start`, `end`, `attendees`,
`timeZone`, `recurrence`, `reminderMethod`, `reminderMinutes`,
`remindersUseDefault`, `sendUpdates`, `transparency`, `colorId`, `calendarId`).

`start` and `end` may be changed one at a time: a lone side is completed from
the stored event, keeping the current duration. Converting between an all-day
event and a timed one needs both sides in the same call.

### `google_calendar_delete_event`

Delete an event by ID. Args: `eventId` (required), `calendarId` (optional).
On Google MCP, `status` is `deleted` only when Google confirms a cancelled or
deleted event; otherwise the result is `status: "unconfirmed"` with a
`warning` field.

### `google_calendar_respond`

Accept, decline, or mark tentative an event invite by setting the attendee
responseStatus. The address must already be on the invite: an address that is
not an attendee is an error, so responding cannot silently add a guest.

| arg | type | notes |
| --- | --- | --- |
| `eventId` | string | required. |
| `responseStatus` | `accepted` / `declined` / `tentative` | required. |
| `email` | string | optional. Attendee email to respond as (defaults to signed-in account). |
| `sendUpdates` | `all` / `externalOnly` / `none` | optional. Who to notify. |
| `calendarId` | string | optional. Default primary. |

### `google_calendar_free_busy`

Query busy intervals across calendars to find free meeting windows. Everything
outside the returned busy intervals is free, unless that calendar reports an
error: a calendar that could not be read comes back with `errors` alongside an
empty `busy` list, so an unreadable calendar is never mistaken for a free one.

| arg | type | notes |
| --- | --- | --- |
| `timeMin` | string | required. RFC3339 datetime. |
| `timeMax` | string | required. RFC3339 datetime. |
| `items` | string[] | optional. Calendar IDs to query (default primary). |
| `timeZone` | string | optional. IANA timezone, e.g. America/Los_Angeles. |

## Drive

### `google_drive_list`

List files, newest first, with an optional query.

| arg | type | notes |
| --- | --- | --- |
| `query` | string | optional. Drive query, e.g. `name contains "report"`. |
| `pageSize` | number (1–100) | optional, default 25. |
| `pageToken` | string | optional. From a previous page's `nextPageToken`. |

Files in shared drives are included, not only files in My Drive. Every call
that targets a file (get, download, upload, update, copy, move, trash, restore,
delete and the permission calls) declares shared-drive support, so an item
surfaced by `list` can be acted on afterwards: without that declaration Drive
answers 404 for shared-drive items. `export` is the exception — that endpoint
takes no such parameter.

### `google_drive_get`

Get metadata for a single file. Args: `fileId` (required).

Single-file results (`get`, `upload`, `update`, `copy`, `create_folder`, `move`,
`trash`, `restore`) carry `id`, `name`, `mimeType`, `size`, `createdTime`,
`modifiedTime`, `webViewLink`, `parents` and `trashed` where Drive reports them,
so a caller does not need a second read to get the link or confirm the new
parent.

### `google_drive_upload`

Create a file, optionally with text content or from a local file path.

| arg | type | notes |
| --- | --- | --- |
| `name` | string | required. |
| `mimeType` | string | required. e.g. `text/plain`, `image/png`, Google-native. |
| `content` | string | optional. Text content. Blank Google-native file if omitted. |
| `path` | string | optional. Local path, reads raw bytes (binary-safe). Use instead of `content`. |
| `parentFolderId` | string | optional. |

### `google_drive_update`

Rename a file and/or replace its content (text or local file path). `fileId`
required; `name`, `mimeType`, `content`, `path` optional.

### `google_drive_delete`

Permanently delete a file. Args: `fileId` (required).

> IRREVERSIBLE. Prefer `google_drive_trash` (recoverable) as the safer default.

### `google_drive_trash`

Move a file to trash (recoverable). Args: `fileId` (required). Sets
`trashed: true` via `files.update`.

### `google_drive_restore`

Restore a trashed file. Args: `fileId` (required). Sets `trashed: false` via
`files.update`.

### `google_drive_share`

Share a file with a user/group by email, anyone with the link, or a domain;
optionally transfer ownership.

| arg | type | notes |
| --- | --- | --- |
| `fileId` | string | required. |
| `email` | string (email) | optional. Required for type `user`/`group`. |
| `role` | `reader` \| `writer` \| `commenter` \| `owner` | required. |
| `type` | `user` \| `group` \| `anyone` \| `domain` | optional, default `user`. |
| `domain` | string | optional. For type `domain`, e.g. `example.com`. |
| `transferOwnership` | boolean | optional. Transfer ownership (requires role `owner`). |
| `sendNotificationEmail` | boolean | optional, default true. |

### `google_drive_list_permissions`

List who can access a file and with what role. Args: `fileId` (required).

### `google_drive_delete_permission`

Revoke a permission from a file by permission ID. Args: `fileId` (required),
`permissionId` (required, from `google_drive_list_permissions`).

### `google_drive_download`

Download a file's raw bytes (non-Google-native files). Text that decodes
unambiguously (UTF-8, or UTF-16 with a BOM or a zero-byte pattern) is returned
as text; anything else, including dense Windows-1252, returns base64. Pass
`saveToPath` to write bytes to a local file instead (returns `{ savedTo }`).
The path must be inside the save root (`GOOGLE_MCP_SAVE_ROOT`, default
`~/Downloads`).

| arg | type | notes |
| --- | --- | --- |
| `fileId` | string | required. Drive file ID. |
| `saveToPath` | string | optional. Local path inside the save root to write the raw bytes to. |

### `google_drive_export`

Export a Google-native file (Docs/Sheets/Slides/Drawings) to another format.
Pass `saveToPath` to write the exported bytes to a local file instead (returns
`{ savedTo }`). The path must be inside the save root (`GOOGLE_MCP_SAVE_ROOT`,
default `~/Downloads`).

| arg | type | notes |
| --- | --- | --- |
| `fileId` | string | required. Drive file ID. |
| `mimeType` | string | required. Target MIME type, e.g. `application/pdf`. |
| `saveToPath` | string | optional. Local path inside the save root to write bytes to. |

### `google_drive_create_folder`

Create a folder in Drive.

| arg | type | notes |
| --- | --- | --- |
| `name` | string | required. Folder name. |
| `parentFolderId` | string | optional. Parent folder ID (root if omitted). |

### `google_drive_copy`

Copy a file, optionally with a new name.

| arg | type | notes |
| --- | --- | --- |
| `fileId` | string | required. Drive file ID. |
| `name` | string | optional. New name. |

### `google_drive_move`

Move a file into a folder. Provide `removeParentFolderId` (the file's current
folder) to remove it from there — a true move; omit it to add the file to an
additional folder. The result lists the file's `parents` after the move.

| arg | type | notes |
| --- | --- | --- |
| `fileId` | string | required. Drive file ID. |
| `parentFolderId` | string | required. Destination folder ID. |
| `removeParentFolderId` | string | optional. Current folder ID to remove the file from. |

## Contacts

### `google_contacts_list`

List the account's contacts with names, emails and phones. Args: `pageSize`
(1–100, optional, default 100), `pageToken` (optional, from a previous page's
`nextPageToken`).

### `google_contacts_search`

Search contacts (including non-connected) by name, email or phone. Arg: `query` (required).

### `google_contacts_create`

Create a contact. `name` required; `email`, `phone`, `address`, `organization`,
`photoBytes` optional. `photoBytes` is base64 JPEG/PNG set after creation.

### `google_contacts_update`

Update an existing contact (name, email, phone, address, organization, photo) by
resourceName. Partial update; the current person is read first so the etag and
the values being merged are both current. A supplied `etag` is used instead of
the read one, but the read still happens.

Multi-valued fields keep their other entries: `email`, `phone`, `address` and
`organization` replace the primary value and leave the rest untouched. `name`
changes the display name and preserves a stored family name; a contact with no
family name gets `givenName` set too.

| arg | type | notes |
| --- | --- | --- |
| `resourceName` | string | required. e.g. `people/123` (from list/search). |
| `name` | string | optional. New full name. |
| `email` | string (email) | optional. New email. |
| `phone` | string | optional. New phone number. |
| `address` | string | optional. Freeform postal address. |
| `organization` | string | optional. |
| `photoBytes` | string | optional. Base64 JPEG/PNG photo. |

### `google_contacts_get`

Get a contact by resourceName with rich fields (name, email, phone, address,
organization). Arg: `resourceName` (required).

### `google_contacts_delete`

Delete a contact by resourceName. Arg: `resourceName` (required).

## Tasks

### `google_tasks_list_lists`

List the account's Google Tasks lists. Args: `pageToken` (optional, from a
previous page's `nextPageToken`).

### `google_tasks_list`

List tasks in a task list.

| arg | type | notes |
| --- | --- | --- |
| `tasklistId` | string | optional, default `@default`. |
| `dueBefore` | string (RFC3339) | optional. Only tasks due at or before this time. |
| `dueAfter` | string (RFC3339) | optional. Only tasks due at or after this time. |
| `pageToken` | string | optional. From a previous page's `nextPageToken`. |

### `google_tasks_create`

Create a task, optionally as a subtask.

| arg | type | notes |
| --- | --- | --- |
| `title` | string | required. |
| `notes` | string | optional. |
| `due` | string (RFC3339) | optional. |
| `parentTaskId` | string | optional. Parent task ID to create a subtask. |
| `tasklistId` | string | optional, default `@default`. |

### `google_tasks_update`

Update a task (partial).

| arg | type | notes |
| --- | --- | --- |
| `taskId` | string | required. |
| `title` | string | optional. |
| `notes` | string | optional. |
| `due` | string (RFC3339) | optional. |
| `status` | `needsAction` / `completed` | optional. |
| `tasklistId` | string | optional, default `@default`. |

### `google_tasks_complete`

Mark a task completed. Args: `taskId` (required), `tasklistId` (optional).

### `google_tasks_delete`

Delete a task. Args: `taskId` (required), `tasklistId` (optional).

### `google_tasks_create_list`

Create a new task list. Arg: `title` (required).

### `google_tasks_update_list`

Rename a task list. Args: `tasklistId` (required), `title` (required).

### `google_tasks_delete_list`

Delete a task list (removes its tasks). Arg: `tasklistId` (required).

## Sheets

### `google_sheets_get`

Get spreadsheet metadata. Arg: `spreadsheetId` (required), `range` (optional
A1 range to also read values from).

### `google_sheets_read`

Read cell values from a range as rows of strings. Args: `spreadsheetId`
(required), `range` (required A1 notation), `majorDimension`
(`ROWS`|`COLUMNS`, default `ROWS`).

### `google_sheets_write`

Write values to a range. Args: `spreadsheetId` (required), `range`
(required), `values` (required rows of strings), `valueInputOption`
(`RAW`|`USER_ENTERED`, default `USER_ENTERED`).

### `google_sheets_append`

Append rows below existing data. Args: `spreadsheetId` (required), `range`
(required), `values` (required), `valueInputOption` (default `USER_ENTERED`).

### `google_sheets_create`

Create a new spreadsheet. Args: `title` (required), `sheets` (optional array of tab titles to pre-create).

### `google_sheets_add_sheet`

Add a new tab (sheet) to a spreadsheet.

| arg | type | notes |
| --- | --- | --- |
| `spreadsheetId` | string | required. |
| `title` | string | required. Title of the new tab. |
| `index` | number (int ≥ 0) | optional. 0-based insert position; appended at end if omitted. |

### `google_sheets_delete_sheet`

Permanently delete a tab (sheet) from a spreadsheet. Args: `spreadsheetId`
(required), `sheetId` (required numeric sheet ID, from `google_sheets_get`
metadata).

### `google_sheets_rename_sheet`

Rename a tab (sheet) in a spreadsheet. Args: `spreadsheetId` (required),
`sheetId` (required numeric sheet ID), `title` (required new tab title).

### `google_sheets_insert_rows`

Insert blank rows. Args: `spreadsheetId`, `sheetId`, `startIndex` (required,
0-based), `numRows` (default 1).

### `google_sheets_delete_rows`

Delete rows. Args: `spreadsheetId`, `sheetId`, `startIndex` (required, 0-based),
`numRows` (default 1).

### `google_sheets_get_named_ranges`

List named ranges. Arg: `spreadsheetId` (required). Returns
`{ name, namedRangeId, range }` per range.

### `google_sheets_set_named_range`

Create a named range. Args: `spreadsheetId`, `name` (required), `range`
(required grid region: `sheetId` plus optional row/column index bounds).

### `google_sheets_batch_update`

Send raw Sheets batchUpdate requests. Args: `spreadsheetId` (required),
`requests` (required array of request objects).

## Docs

### `google_docs_get`

Get a document's full JSON (body, paragraphs, runs). Arg: `documentId` (required).

### `google_docs_read`

Read a document's plain text. Arg: `documentId` (required).

### `google_docs_create`

Create a new document. Arg: `title` (required).

### `google_docs_insert_text`

Insert text into a document. Args: `documentId` (required), `text`
(required), `index` (optional 1-based character index; defaults to end of
document).

Google Docs counts from 1, not 0: the body's first character is index 1, so an
index of 0 is refused rather than inserted one character early. Read exact
positions from `google_docs_get`.

### `google_docs_replace_text`

Find and replace text. Args: `documentId` (required), `find` (required),
`replace` (required), `matchCase` (boolean, default `true`). Returns
`occurrencesChanged`; `0` means the API confirmed no match.

### `google_docs_batch_update`

Send raw Docs batchUpdate requests. Args: `documentId` (required), `requests` (required array).
Indices inside these requests are passed through unvalidated.

### `google_docs_delete_range`

Delete a content range. Args: `documentId`, `startIndex` (required, 1-based,
inclusive), `endIndex` (required, 1-based, exclusive, and greater than
`startIndex`).

### `google_docs_insert_table`

Insert an empty table. Args: `documentId`, `rows` (required), `columns`
(required), `index` (required 1-based insertion point; a newline is added
first).

### `google_docs_insert_inline_image`

Insert an inline image from a public URI. Args: `documentId`, `uri` (required
PNG/JPEG/GIF, < 50MB, <= 25MP), `index` (required, 1-based, inside an existing
paragraph). Returns `{ objectId }`.

## Slides

Every Slides/Docs/Sheets tool that reads a result id from `batchUpdate` fails
when the API returns no reply for its request: batch-update replies are
positional, so an absent reply leaves the change unconfirmed and reporting
success would be a guess. Raw `*_batch_update` tools pass requests through as
they are.

### `google_slides_get`

Get a presentation's full JSON. Arg: `presentationId` (required).

### `google_slides_create`

Create a new presentation. Arg: `title` (required).

### `google_slides_replace_text`

Find and replace text across slides. Args: `presentationId` (required),
`find` (required), `replace` (required), `matchCase` (default `true`). Returns
`occurrencesChanged`; `0` means the API confirmed no match, not that the call
was skipped.

### `google_slides_add_slide`

Add a blank slide. Arg: `presentationId` (required). Returns the new slide
`objectId`.

### `google_slides_delete_slide`

Delete a slide. Args: `presentationId` (required), `slideObjectId` (required).

### `google_slides_get_page`

Get the contents of a single slide page by object ID. Args:
`presentationId` (required), `pageObjectId` (required).

### `google_slides_batch_update`

Send raw Slides batchUpdate requests. Args: `presentationId` (required), `requests` (required array).

### `google_slides_duplicate_slide`

Duplicate a slide. Args: `presentationId`, `slideObjectId` (required).
Returns the new slide object ID.

### `google_slides_move_slide`

Move a slide to a new position. Args: `presentationId`, `slideObjectId`,
`insertionIndex` (required, 0-based; Google interprets it against the
arrangement before the move, so an index after the slide's current position
lands one earlier: see the [UpdateSlidesPositionRequest reference][slides-position]).
Returns `{slideObjectIds, position}`, where `position` is the confirmed 0-based
index after the move. A failed readback returns `position: null` with a
`warning` saying the move may be in effect; a readback that disagrees with the
expected index or omits the slide fails with an unconfirmed-write error.

### `google_slides_create_textbox`

Add a text box to a slide, optionally with initial text. Args: `presentationId`,
`pageObjectId` (required), `text`, `width` (default 100), `height` (default 50),
`x`, `y` (points).

### `google_slides_create_image`

Insert an image from a URL onto a slide. Args: `presentationId`, `pageObjectId`,
`url` (required), `width` (default 200), `height` (default 150), `x`, `y` (points).

## YouTube

### `google_youtube_search`

Search YouTube videos. Args: `query` (required), `maxResults` (default 10),
`pageToken` (optional). Returns `{ id, type, title, channelTitle }` per item.

### `google_youtube_get_video`

Get video details (snippet, contentDetails, statistics). Arg: `videoId` (required).

### `google_youtube_upload`

Upload a video to YouTube via `videos.insert` (multipart). Provide either a
local `path` (preferred, streamed) or base64 `content` (small files only) —
never both. Defaults to `private`; set `notifySubscribers` only if intended.

| arg | type | notes |
| --- | --- | --- |
| `path` | string | optional. Local file path. |
| `content` | string | optional. Base64 bytes. Mutually exclusive with `path`. |
| `title` | string | required. |
| `description` | string | optional. |
| `tags` | string[] | optional. |
| `privacyStatus` | enum | optional. `public`, `private`, or `unlisted` (default `private`). |
| `categoryId` | string | optional. YouTube category ID. |
| `notifySubscribers` | boolean | optional. Default `false`. |

Note: uploading consumes significant YouTube API quota (~1600 units per
video). Keep videos private until ready.

### `google_youtube_update_video`

Update a video's title, description, tags, or privacy status. All fields
optional except `videoId`.

| arg | type | notes |
| --- | --- | --- |
| `videoId` | string | required. |
| `title` | string | optional. New title. |
| `description` | string | optional. New description. |
| `tags` | string[] | optional. New tags. |
| `privacyStatus` | enum | optional. `public`, `private`, or `unlisted`. |

Note: private videos are not usable with the comment APIs — they report
`commentsDisabled`. Use unlisted/public for comment workflows.

### `google_youtube_my_videos`

List the signed-in channel's uploads. Args: `maxResults` (default 25),
`pageToken` (optional). Returns `{ uploadsPlaylistId, items, nextPageToken }`.

### `google_youtube_list_playlists`

List the signed-in channel's playlists. Args: `maxResults` (default 25),
`pageToken` (optional).

### `google_youtube_create_playlist`

Create a playlist. Args: `title` (required), `description` (optional), `privacyStatus` (default `private`).

### `google_youtube_delete_playlist`

Delete a playlist. Arg: `playlistId` (required).

### `google_youtube_add_to_playlist`

Add a video to a playlist. Args: `playlistId` (required), `videoId` (required).

### `google_youtube_remove_from_playlist`

Remove a video from a playlist. Arg: `playlistItemId` (required). To find the
playlist item ID for a video, list the playlist and match the item by video ID.

### `google_youtube_list_comments`

List comment threads for a video, most recent first. Args: `videoId`
(required), `maxResults` (1–100, optional, default 20), `pageToken` (optional,
from a previous page's `nextPageToken`). Returns
`{ id, authorDisplayName, textDisplay, likeCount, publishedAt }` per thread plus
`nextPageToken`.

### `google_youtube_insert_comment`

Post a top-level comment on a video. Args: `videoId` (required), `text`
(required). Note: comment threads may take a few seconds to appear in
`google_youtube_list_comments` (API eventual consistency).

### `google_youtube_set_comment_moderation`

Set a comment's moderation status. Args: `commentId` (required),
`moderationStatus` (required: `heldForReview`, `published`, or `rejected`).

### `google_youtube_mark_comment_spam`

Mark a comment as spam. Arg: `commentId` (required).

### `google_youtube_transcript`

Fetch captions for any public YouTube video, including Shorts, with no Google
account. Args:

- `videoId` (string, required) — bare ID or URL: `watch?v=`, `youtu.be/`, `/shorts/`.
- `lang` (string, optional) — caption language code (default `en`).
- `includeAuto` (boolean, optional) — fall back to auto-generated captions when
  no manual track exists (default `true`).
- `timestamps` (boolean, optional) — prefix each line of `text` with a `[m:ss]`
  timestamp (default `false`).
- `saveToPath` (string, optional) — write the transcript to a file in the save
  root and return `{ savedTo }`.

Returns `{ videoId, title?, language, kind, segments: [{ startMs, text }], text }`.
A manual caption track is preferred over an auto-generated one. The transcript
comes from YouTube's player response and its `timedtext` endpoint (json3,
srv3 or WebVTT). There is no official API for another channel's captions:
`youtube.captions.download` requires permission to edit the video's captions
(YouTube Data API v3 reference, `https://developers.google.com/youtube/v3/docs/captions/download`,
checked 2026-12-30), so this is an unofficial source that can break when
YouTube changes its player.
HTTP 429 and transient failures retry with backoff. A video with no caption
track, a missing language, or a bot check returns an error naming the reason.

### `google_youtube_frames`

Return JPEG frames for a public YouTube video, including Shorts, with no Google
account. Args:

- `videoId` (string, required) — bare ID or URL: `watch?v=`, `youtu.be/`,
  `/shorts/`.
- `mode` (string, required) — `thumbnail` returns one thumbnail; `storyboard`
  returns the storyboard tile sheets nearest `timesSec`.
- `timesSec` (number[], optional) — storyboard timestamps in seconds, 1 to 8
  values, non-negative (default `[0]`). A time past the storyboard's coverage
  is an error naming the covered range. Each distinct sheet is returned once
  with the first timestamp that landed on it.
- `saveToPath` (string, optional) — write the JPEG bytes inside the save root
  and return `{ savedTo }`; several sheets get `-1`, `-2`, ... before the
  extension and `savedTo` is then an array.

Inline results carry a text block with `{ videoId, mode, frames: [{ kind, url,
mimeType, bytes, timeSec?, level?, sheet? }] }` followed by one `image` block
per frame. Thumbnails try `maxresdefault`, then `sddefault`, then `hqdefault`
on `i.ytimg.com`. Storyboards read the player response's storyboard spec and
fetch the sheet holding the tile nearest each time (rounded to the tile grid)
at the highest-resolution level that covers the time; the sheet is returned
whole and tiles are not cropped.
Exact-timestamp frames are not supported: there is no video download and no
ffmpeg. Inline frames share a 2 MiB raw-byte cap; larger frames need
`saveToPath`. The player response and `i.ytimg.com` are an unofficial source
that can break when YouTube changes its player.

### `google_youtube_subscriptions`

List the signed-in channel's subscriptions. Args: `maxResults` (default 50),
`pageToken` (optional). Returns `{ title, channelId }` per item.

## Forms

### `google_forms_get`

Get a form's questions and settings. Arg: `formId` (required).

### `google_forms_responses`

List form responses. Args: `formId` (required), `pageSize` (default 100),
`pageToken` (optional). The API caps a page at 100 responses, so follow
`nextPageToken` for the rest.

### `google_forms_create`

Create a new form. Arg: `title` (required). Returns the form ID and responder URI.

### `google_forms_add_question`

Add a question to a form. Args: `formId` (required), `title` (required),
`description` (optional), `type` (`text`|`multiple_choice`, default `text`),
`options` (array, required for multiple_choice), `required` (default `false`).

### `google_forms_update_question`

Update a question's title, description, options or required flag. Args:
`formId`, `questionId` (required), `title`, `description`, `options`,
`required` (all optional).

### `google_forms_delete_question`

Delete a question by `questionId`. Args: `formId`, `questionId` (required).

### `google_forms_move_question`

Reorder a question. Args: `formId`, `questionId`, `newIndex` (required,
0-based item index).

### `google_forms_rename`

Rename a form. Args: `formId`, `title` (required).

### `google_forms_delete`

Permanently delete a form. Arg: `formId` (required).

### `google_forms_export_responses`

Append form responses to a spreadsheet. Args: `formId`, `spreadsheetId`
(required), `sheetName` (default `Sheet1`). Adds a `__google_forms_response_id`
column after question columns and uses response IDs for repeat-safe
deduplication, so distinct responses with identical answers remain distinct.
Existing tabs get the ID column appended; rows from older exports are matched
by answers one-for-one and assigned IDs, before new rows are written with IDs.
Legacy rows have no identity; a matching row is assumed to be an earlier export,
so identical answers cannot prove whether it came from that response or a manual
row. If the form later gains questions, their columns are added after the ID
column without shifting existing data. If question order or titles no longer
match existing columns, export fails without appending rows; reconcile the sheet
header before retrying. A legacy question using the reserved ID header with
existing data fails safely until that header is renamed. Answer edits to a
response ID already in the tab do not update its exported row. Returns
`appendedRows`, `responses` and `skippedExisting`. A tab that does not exist yet
counts as empty; a tab that cannot be read fails the call rather than risking
duplicates.

## Google-only MCP proxies

These 48 tools forward directly to Google MCP tools that have no local
REST-backed counterpart. The adapter passes arguments through unchanged except
for the local `account` argument and otherwise returns Google's result
unchanged. The four Tasks proxies also translate recognized local base64url
task and list ids into the raw ids Google MCP uses and translate result ids
back. The `google_sheets_update_formulas` input schema accepts the formula
strings the tool description and Sheets API require even though Google's live
schema declares object items. Titles, descriptions and argument schemas come
from Google's live `tools/list` and are embedded in
`src/bridge/google-only-tools.ts`. Each item below is local name → Google MCP
tool (access, availability): `both` is on `v1` and `v1self`; `v1` is absent on
`v1self`.

- `google_gmail_apply_sensitive_message_label` → `apply_sensitive_message_label` (write, `v1`)
- `google_gmail_apply_sensitive_thread_label` → `apply_sensitive_thread_label` (write, `v1`)
- `google_gmail_forward` → `forward` (write, `v1`)
- `google_gmail_label_message` → `label_message` (write, both)
- `google_gmail_label_thread` → `label_thread` (write, both)
- `google_gmail_mark_message_spam` → `mark_message_spam` (write, both)
- `google_gmail_mark_thread_spam` → `mark_thread_spam` (write, both)
- `google_gmail_trash_thread` → `trash_thread` (write, both)
- `google_gmail_unlabel_message` → `unlabel_message` (write, both)
- `google_gmail_unlabel_thread` → `unlabel_thread` (write, both)
- `google_gmail_unmark_message_spam` → `unmark_message_spam` (write, both)
- `google_gmail_unmark_thread_spam` → `unmark_thread_spam` (write, both)
- `google_gmail_untrash_thread` → `untrash_thread` (write, both)
- `google_drive_add_comment_reply` → `add_comment_reply` (write, `v1`)
- `google_drive_get_shared_drive_metadata` → `get_shared_drive_metadata` (read, both)
- `google_drive_list_file_revisions` → `list_file_revisions` (read, both)
- `google_drive_list_shared_drives` → `list_shared_drives` (read, `v1`)
- `google_drive_read_file_content` → `read_file_content` (read, both)
- `google_drive_request_access` → `request_access` (write, `v1`)
- `google_drive_resolve_comment_thread` → `resolve_comment_thread` (write, `v1`)
- `google_calendar_search_events` → `search_events` (read, both)
- `google_calendar_suggest_time` → `suggest_time` (read, both)
- `google_chat_list_messages` → `list_messages` (read, both)
- `google_chat_search_messages` → `search_messages` (read, both)
- `google_chat_search_conversations` → `search_conversations` (read, both)
- `google_chat_send_message` → `send_message` (write, `v1`)
- `google_chat_create_conversation` → `create_conversation` (write, `v1`)
- `google_chat_add_reaction` → `add_reaction` (write, `v1`)
- `google_chat_list_memberships` → `list_memberships` (read, both)
- `google_chat_add_membership` → `add_membership` (write, `v1`)
- `google_chat_update_membership` → `update_membership` (write, `v1`)
- `google_chat_remove_membership` → `remove_membership` (write, `v1`)
- `google_chat_mark_as_read` → `mark_as_read` (write, both)
- `google_chat_mark_as_unread` → `mark_as_unread` (write, both)
- `google_chat_update_notification_settings` → `update_notification_settings` (write, both)
- `google_chat_get_notification_settings` → `get_notification_settings` (read, both)
- `google_sheets_batch_clear_values` → `batch_clear_values` (write, both)
- `google_sheets_copy_sheet_to_another_spreadsheet` → `copy_sheet_to_another_spreadsheet`
  (write, both)
- `google_sheets_insert_dimension` → `insert_dimension` (write, both)
- `google_sheets_update_formulas` → `update_formulas` (write, both)
- `google_tasks_get_task` → `get_task` (read, both)
- `google_tasks_move_task` → `move_task` (write, both)
- `google_tasks_uncomplete_task` → `uncomplete_task` (write, both)
- `google_tasks_undelete_task` → `undelete_task` (write, both)
- `google_slides_read_slide_page_thumbnail` → `read_slide_page_thumbnail` (read, both)
- `google_contacts_get_user_profile` → `get_user_profile` (read, `v1`)
- `google_contacts_search_directory_people` → `search_directory_people` (read, `v1`)
- `google_workspace_search_corpus` → `search_corpus` (read, both)

[drive-permissions-create]: https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create
[slides-position]: https://developers.google.com/workspace/slides/api/reference/rest/v1/presentations/request#UpdateSlidesPositionRequest
