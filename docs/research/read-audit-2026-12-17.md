# Read parity audit, 2026-12-17

Method: each read tool ran on the audited personal account through the REST
server (`--mode rest`) and the strict `google-mcp` server on both variants
(`--mcp-variant v1` and the default `v1self`), with identical arguments.
Results were compared key by key and value for value after masking. Contacts
search ran on `v1` only because `people.googleapis.com` has no `v1self`
endpoint. Test objects were created over REST, read through both servers, and
deleted: one draft, one filter, one disposable calendar with an
override-reminder event, a calendar-default event and an all-day event, a task
list with one task and its subtask, two documents (one single-tab with a table
and one three-tab), one spreadsheet with ragged rows and an empty cell, one
two-slide deck with a created text box, one text file, one export document and
one CSV spreadsheet. All 17 cleanup actions succeeded; a post-cleanup Drive
query for the run's tag returned 0 items, and the draft, filter, calendar,
task list, events and tagged tasks were confirmed gone (the deleted calendar
event reads back absent or cancelled). Gmail message and thread cases sampled
the newest inbox message at run time, so a later inbox arrival changes which
message is sampled on a rerun. No prompts were recorded. The summary is
`docs/research/read-audit-2026-12-17.json`.

## Results

- `google_docs_get` and `google_docs_read`: both variants matched REST key for
  key and value for value on the single-tab document with text and a table, and
  on the three-tab document (REST also returns the first tab's fields at the
  top level). The adapter lifts the first tab's `body`, `documentStyle` and
  `namedStyles` out of upstream's tabs envelope and drops `tabs`; plain text
  uses the same helper as the REST reader, including table flattening. Both are
  `exact` and stay held from `auto` as a precaution for the form-elicitation
  gate below (no prompt was recorded).
- `google_sheets_read`: both variants matched REST for ROWS and COLUMNS on the
  spreadsheet with ragged rows and an interior empty cell, and on rows with
  leading missing cells (`[["a"], ["x", "y"], ["", "", "z"]]` returned
  `[["a", "x"], ["", "y"], ["", "", "z"]]` on both sides). Upstream has no
  `majorDimension` parameter, so COLUMNS is produced by transposing the rows
  locally, keeping a shorter row's missing cell as an empty string so later
  values stay on their row, and trimming trailing empty cells from each column
  as Sheets does. `exact`, held from `auto` as a precaution for the
  form-elicitation gate.
- `google_sheets_get`: without a range both variants matched REST's metadata
  document. A supplied `range` is refused before the upstream call because
  `get_spreadsheet` returns metadata only while the local tool also returns
  cell values; the refusal names `google_sheets_read` and `--mode rest`. Stays
  `partial`.
- `google_slides_get` and `google_slides_get_page`: both variants matched REST
  key for key and value for value on the two-slide deck with a created text box
  and text. Both are `exact`, held from `auto` as a precaution for the
  form-elicitation gate.
- `google_drive_export`: both variants matched REST for `text/plain`,
  `text/html`, `application/pdf` and `text/csv` exports, and for a `saveToPath`
  export (same result object and the same bytes written). Google prepends a
  UTF-8 byte-order mark to the MCP `text/plain` payload; the adapter strips a
  leading byte-order mark for text exports before decoding or saving. `exact`,
  held from `auto` as a precaution for the form-elicitation gate.
- `google_gmail_get`, `google_gmail_drafts_get`: on the audited inbox message
  `google_gmail_get` differed in `body` (REST 796 characters against upstream
  777, common prefix 54), `date` (RFC 2822 header against an ISO timestamp),
  `from` (REST display-name header against the bare address) and `to` (REST
  formatted recipient header against the bare addresses). The HTML-only draft
  matched REST's `body` with `FULL_CONTENT`; its differences were `date` and
  `from`. Multipart bodies come back in REST's stored form against upstream's
  normalized plain text. Stays `partial`.
- `google_gmail_threads_get`: the adapter now takes `historyId` from the last
  message (matching REST) and no longer adds a top-level `snippet` REST does
  not return. `FULL_CONTENT` left the same `body`, `date`, `from` and `to`
  differences on the sampled message; `format: "metadata"` omitted the message
  `snippet` and `subject` because upstream's `METADATA_ONLY` response omits
  them, and also differed in `date`, `from` and `to`. Stays `partial`.
- `google_gmail_threads_list`: items now project to REST's
  `{id, snippet, historyId}` using the last message (snippet and historyId
  matched REST on all 10 sampled threads), and values matched; `nextPageToken`
  values are backend-specific opaque strings. A `maxResults` above 50 is
  refused with the 50-per-page message rather than clamped. Stays `partial`.
- `google_gmail_drafts_list`: the upstream flat draft items now project to
  REST's summary keys and matched REST on the audited page. The 50-per-page
  cap still refuses `maxResults` above 50. Stays `partial`.
- `google_gmail_labels_list`: upstream label types and visibilities are now
  mapped back to the REST casing (`SYSTEM` to `system`, `LABEL_SHOW` to
  `labelShow`, and so on). The list stays `partial` because upstream returned
  44 labels against REST's 45, omitting the legacy `YELLOW_STAR` system label.
- `google_gmail_filters_list`: 9 filters returned on both sides; upstream omits
  `action.forward` (5 filters), uses `criteria.containWords` where REST reports
  `criteria.query` (2 filters), and omits `criteria.excludeChats` (1 filter).
  A page with `nextPageToken` is still refused because the local tool has no
  page-token argument. Stays `partial`.
- `google_calendar_list_calendars`: the adapter now projects upstream's `id`
  and `summary` onto the local fields; upstream does not expose `isPrimary` or
  `accessRole`, which REST returns for both calendars. Stays `partial`.
- `google_calendar_get_event`: matched REST on both variants for the
  override-reminder timed event after converting the UTC `start`/`end`
  instants into the event zone's stored offset, rewriting the
  `calendar.google.com` link host to `www.google.com`, mapping `availability`
  to `transparency` and rebuilding `reminders` from `overrideReminders`. The
  calendar-default timed event and the all-day event differed only in
  `reminders`: upstream omits the field while REST returns `{useDefault: true}`.
  Attendee fields and events without a time zone remain unmapped, as recorded
  in the write audit. Stays `partial`.
- `google_contacts_search`: the REST baseline failed on the audited account
  with `Request had insufficient authentication scopes`, while the bridged
  call succeeded and returned items with a name and one email. It lacks the
  REST `resourceName` and `phones` fields, so it stays `partial`.
- `google_tasks_list_lists`: the default list id is `~default` upstream against
  REST's 32-character opaque id (one value difference). Stays `partial`.
- `google_tasks_list`: the created task and subtask and the named-list case
  matched REST; on the default list one pre-existing task carried an
  unrecognized upstream id, returned unchanged with a warning on the item and
  the page against REST's 32-character id. The named list case matched key for
  key and value for value. Stays `partial` (and `dueBefore`/`dueAfter` remain
  refused because upstream `timeFilter` windows a different time field).
- `google_drive_list`: a query now matches REST's item values and order after
  requesting `orderBy: "modifiedTime desc"`; the only differences are the
  extra `parents` and `trashed` fields (additive) for the matched item. The
  no-query recent listing sent with the local default page size (25, now sent
  explicitly instead of upstream's 10) matched the core fields of items 0-7
  but differed at items 8 and 9 (different ids, names, MIME types, sizes,
  links and timestamps) and in `nextPageToken`, because
  `list_recent_files` returns a different item set from REST's Drive listing.
  Stays `partial`.
- Refusals: `google_gmail_threads_list` and `google_gmail_drafts_list` with
  `maxResults: 100` returned the 50-per-page refusal naming `pageToken`, and
  `google_sheets_get` with `range` returned the metadata-only refusal naming
  `google_sheets_read` and `--mode rest`, on both variants. All ran before an
  upstream call.

The six `exact` reads stay on REST in `auto` as a precaution for the strict
surface's form-elicitation gate (`docs/TOOLS.md`, "Bridge status"): upstream
may ask for confirmation on files the app cannot open directly, and a client
that cannot render the prompt would fail where REST succeeds. This audit
recorded no prompts on the standard files tested, so the gate was not observed
here and the hold is precautionary.

## Consequence

The `exact` reads are `google_docs_get`, `google_docs_read`,
`google_sheets_read`, `google_slides_get`, `google_slides_get_page` and
`google_drive_export`; all six carry `holdFromAuto` and keep their REST
handler in `auto`. The routed set is unchanged: 3 of 23 bridged reads
(`google_drive_get`, `google_drive_download`, `google_drive_list_permissions`)
and 4 of 29 bridged writes. The remaining fourteen reads stay `partial` with
the gaps above, and the strict `google-mcp` surface now returns REST-shaped
results for the fields recorded here.
