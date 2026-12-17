# Drive write audit, 2026-12-17

Method: each of the five Drive write tools ran twice on separate throwaway files
or folders, once through the REST service and once through the strict
`google-mcp` server (`--mcp-variant v1`), with identical arguments. Upload,
folder creation, rename, trash and copy were also exercised on the default
`--mcp-variant v1self`. Both files in a comparison pair started with the same
name and bytes (Drive allows duplicate names). Content replacement uses the
upstream `upload_file_revision` tool, which `v1self` does not serve, so those
cases ran on `v1`. Effects were read back over REST and results compared key by
key. Test objects lived in a disposable folder, except two throwaway folders
created at the root for the `v1self` folder case. The 42 test files and 6
folders were deleted and the disposable folder was confirmed unreadable; no
test objects remain. The account is a personal Google account; ids, the address
and the account id are masked. The readback summary is
`docs/research/write-audit-drive-2026-12-17.json`.

## Results

- `google_drive_upload`: text, JSON, nested-folder, blank Google Doc, blank
  Google Sheet (`v1self`) and a Google Doc with empty-string content matched
  REST result keys and values and REST readback on `v1` and `v1self`; text and
  JSON downloads matched REST bytes. Native files have no downloadable bytes
  without an export type, so download was skipped for them. An empty
  non-Google-native upload (no content, or `content: ""`) creates a 0-byte file
  through REST while upstream rejects empty files for other types; the adapter
  now refuses before the call, naming `--mode rest`. A local `path` and content
  on a Google-native type are refused before the call on both variants, and the
  folder held 40 children before and after the refusal checks. Stays `partial`.
- `google_drive_update`: rename matched result and readback on `v1` and
  `v1self`. Content replacement (text, and HTML with `mimeType`) matched REST
  readback and bytes, but the upstream revision result carries only `id`,
  `mimeType` and `modifiedTime` against REST's nine-key file record, and it
  cannot change the stored `mimeType` because the adapter sends the content
  type only. An empty content replacement succeeds without changing the file on
  REST while upstream rejects it; the adapter now refuses before the call,
  naming `--mode rest`. Refusals for a local path, a combined rename and
  content replacement, a type-only change, a content replacement on `v1self`
  and content on a Google-native type all fired before an upstream call and left
  the file unchanged. Stays `partial`.
- `google_drive_trash`: result `{status, fileId, trashed}` matched REST and the
  REST readback showed `trashed: true` on `v1` and `v1self`. Upstream returns an
  empty object and prompts once for an `approval_choice` on both variants.
  Stays `partial`.
- `google_drive_copy`: a named copy and a native Google Doc copy matched result
  and readback on `v1`. A copy with no `name` keeps the source name on REST;
  upstream names it `Copy of <name>` (measured on `v1self`). Stays `partial`.
- `google_drive_create_folder`: nested and root folder creation matched result
  keys and values and readback on `v1` and `v1self`.

Google appends the signed-in account's numeric id to native-file `viewUrl`
values as `ouid` (`...&ouid=...`); REST `webViewLink` does not. The Drive read
and write adapters now remove only the `ouid` parameter, so `google_drive_get`,
already routed in `auto`, and the bridged writes return the REST link.

## Consequence

All five Drive writes stay `partial` and on REST in `auto`; the strict
`google-mcp` surface bridges them with the gaps above. `google_drive_trash`
asks for approval on both variants, and a content replacement exists only on
`v1`.
