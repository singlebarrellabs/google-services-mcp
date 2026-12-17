# Drive write audit, 2026-12-17

Method: each of the five Drive write tools ran twice on separate throwaway files
or folders, once through the REST service and once through the strict
`google-mcp` server (`--mcp-variant v1`, and `v1self` where noted), with
identical arguments. Folder
creation ran nested, at the root and with an empty `parentFolderId` on both
`v1` and `v1self`. Upload text and the blank Sheet, rename, trash and unnamed
copy also ran on `v1self`; named copy and native copy ran on `v1`. Both files in
a comparison pair started with the same name and bytes (Drive allows duplicate
names). Content replacement uses the upstream `upload_file_revision` tool,
which `v1self` does not serve, so those cases ran on `v1`. Effects were read
back over REST and results compared key by key. Test objects lived in a
disposable folder, except eight throwaway folders and four files created at the
root for the root and empty-parent cases. Before deletion the disposable folder
held 50 children: 45 files and 5 folders directly, plus 2 files inside its
subfolder. In total there were 51 files and 14 folders: 45 direct files, 2
nested files, 4 root files, 5 folders inside the disposable folder, 8 root
folders, and the disposable folder itself. All 51 files and 14 folders were
deleted (including all 4 root files and 8 root folders), no untracked child was
listed, and the disposable folder was confirmed unreadable. The account is a
personal Google account; ids, the address and the account id are masked. `v1`
and `v1self` are the two upstream tool sets selected by `--mcp-variant`;
`exact`, `additive` and `partial` are the parity levels defined in
`docs/TOOLS.md`. The readback summary is
`docs/research/write-audit-drive-2026-12-17.json`.

## Results

- `google_drive_create_folder`: nested, root and empty-parent folder creation
  matched result keys and values and REST readback on both `v1` and `v1self`
  (six cases). An empty `parentFolderId` is omitted, matching REST root
  placement. It is `exact` and routes in `auto`.
- `google_drive_upload`: text, JSON, nested-folder, blank Google Doc and a
  Google Doc with empty-string content matched REST result keys and values on
  `v1`; text matched again on `v1self` and the blank Sheet matched on `v1self`.
  Readback matched on every field except native `size`, and text and JSON
  downloads matched REST bytes. Native files have no downloadable bytes without
  an export type, so download was skipped for them. Google reports `size` as `1`
  or `1024` for a Google-native file, and the value differed between the REST
  and bridge files in this run: the three native upload readbacks differed,
  while all creation results matched. Native `size` is excluded from the parity
  comparison (`compared-excluding-size` in the JSON). An empty non-Google-native upload
  (no content, or `content: ""`) creates a 0-byte file through REST while
  upstream rejects empty files for other types; the adapter now refuses before
  the call, naming `--mode rest`.
  An empty `parentFolderId` is omitted, and live upload cases on `v1` and
  `v1self` matched REST root placement, result and content. A local `path` and
  any content other than omitted or empty string on a Google-native type are
  refused before the call on both variants, and the disposable folder listing
  returned 47 items before and after the refusal checks. Stays `partial`.
- `google_drive_update`: rename matched result and readback on `v1` and
  `v1self`. Content replacement matched REST readback and bytes on `v1`. The stored
  `mimeType` follows the content type on both sides: updating content with
  `mimeType: text/html` read back `text/html` through REST and the bridge, and
  a content-only update to a `text/csv` file read back `text/plain` through
  both. The upstream revision result carries only `id`, `mimeType` and
  `modifiedTime` against REST's nine-key file record, so the result stays
  partial. REST accepts an empty content replacement and returns the file
  record, while upstream rejects it; the adapter now refuses before the call,
  naming `--mode rest`. Refusals for a local path, a combined rename and
  content replacement, a type-only change, a content replacement on `v1self`
  and content on a Google-native type all fired before an upstream call and
  left the file unchanged. A content replacement on an existing Google-native
  Doc with no `mimeType` argument is not refused by the adapter, because it
  checks only the `mimeType` argument: REST accepted the call and returned the
  file record, while upstream returned `Uploading a revision to a Google Native
  file type is not supported.` Recorded as a gap. Stays `partial`.
- `google_drive_trash`: result `{status, fileId, trashed}` matched REST and the
  REST readback showed `trashed: true` on `v1` and `v1self`. Upstream returns an
  empty object and prompts once for an `approval_choice` on both variants.
  Stays `partial`.
- `google_drive_copy`: a named copy matched result and readback on `v1`. A
  native Google Doc copy matched result and creation values (`size: "1"` on
  both) on `v1`; its immediate readback returned `size: "1"` against `"1024"`
  for the REST copy, the same `size` variation excluded from parity on native
  uploads. A copy with no `name`, measured on `v1self`, keeps the source name
  on REST; upstream names it `Copy of <name>`. Stays `partial`.
- `google_drive_get` (routed read): on a native Google Doc, REST and bridge
  results matched keys and values including `size` (`1024` on both) on `v1` and
  `v1self`; `webViewLink` matched REST and carried no `ouid`. A repeated probe
  on one native Doc returned `size: "1"` on the first REST read and `"1024"` on
  later REST and bridge reads, the same native `size` variation; comparisons are
  recorded as `compared-excluding-size`, and the probe series is in the JSON.

The adapter's refusals for empty non-native uploads and empty content
replacement are pre-call errors. Before the adapter change, the upstream tool
returned these errors on 2026-12-17:

- Empty non-native upload, measured with content omitted (the empty-string case
  was not sent upstream before the refusal was added): `Only the following
  first-party mimetypes are supported for empty files:
  [application/vnd.google-apps.document,
  application/vnd.google-apps.spreadsheet,
  application/vnd.google-apps.presentation, application/vnd.google-apps.vid,
  application/vnd.google-apps.folder, application/vnd.google-apps.form].`
- Empty content replacement: `Can't create a new revision without content. Make
  sure to set 'TextContent' or 'Base64Content'`

Google appends the signed-in account's numeric id to file view links as `ouid`
(`...&ouid=...`); REST `webViewLink` does not. The Drive read and write
adapters remove every `ouid` query parameter without re-encoding the rest of
the query. A live `google_drive_get` on a native Doc matched the REST link with
no `ouid` on `v1` and `v1self`, and the bridged writes return the REST link.
The masked upstream `get_file_metadata` `viewUrl` sample is in the JSON.

## Consequence

`google_drive_create_folder` is `exact` and routes in `auto`. The other four
Drive writes stay `partial` and on REST in `auto`; the strict `google-mcp`
surface bridges them with the gaps above. `google_drive_trash` asks for approval
on both variants, and a content replacement exists only on `v1`.
