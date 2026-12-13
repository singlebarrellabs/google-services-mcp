# Workspace write audit, 2026-12-13

Method: each tool ran twice on separate disposable files: once through the REST
service the server already ships, once through the bridge against Google's MCP
endpoint. Inputs were identical. The persisted effect was read back over REST
and compared, then the result objects were compared key by key. All disposable
files were removed; none remained.

Account: a personal Google account. Spreadsheet, document and presentation ids
and reply ids differ per run and are not compared.

## Results

| Tool | Effect compared | Effect | Result keys | Decision |
| --- | --- | --- | --- | --- |
| `google_sheets_write` | cell values | equal | REST keys plus `status` | `partial`: `RAW` is refused |
| `google_sheets_append` | cell values | equal | REST keys plus `status` | `partial`: `RAW` is refused |
| `google_sheets_batch_update` | sheet tabs, added-sheet reply title | equal | REST keys plus `status` | `additive`; routed in `auto` |
| `google_docs_batch_update` | document text | equal | omits `commentUpdateState` and `suggestionResponses` | `partial` |
| `google_slides_batch_update` | slide count | equal | omits `commentUpdateState` and `writeControl` | `partial` |

The two value writers also stored `=1+1` as `2` with no option on both paths,
which matches USER_ENTERED.

## Consequence

`google_sheets_batch_update` passes its value-level audit and is served by
Google MCP in `auto` mode. The Docs and Slides batch tools keep full effect
parity but not full result parity, so they stay on REST in `auto` and remain
bridged on the strict `google-mcp` surface. The value writers stay on REST in
`auto` because `RAW` cannot be honored.
