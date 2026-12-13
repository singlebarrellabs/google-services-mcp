# Workspace write audit, 2026-12-13

Method: each tool ran twice on separate disposable files: once through the REST
service the server already ships, once through the bridge against Google's MCP
endpoint. Inputs were identical. The persisted effect was read back over REST
and compared, then the result objects were compared key by key. All disposable
files were removed; none remained.

Account: a personal Google account. Spreadsheet, document and presentation ids
and reply ids differ per run and are not compared.

## Results

| Tool | Effect | Result keys | Decision |
| --- | --- | --- | --- |
| sheets write | cell values | REST keys + status | partial: RAW refused |
| sheets append | cell values | REST keys + status | partial: RAW refused |
| sheets batch | tabs, reply title | REST keys + status | additive, routed |
| docs batch | document text | 2 keys missing | partial |
| slides batch | slide count | 2 keys missing | partial |

The two value writers also stored `=1+1` as `2` with no option on both paths,
which matches USER_ENTERED. The Docs batch omits `commentUpdateState` and
`suggestionResponses`; the Slides batch omits `commentUpdateState` and
`writeControl`.

## Consequence

`google_sheets_batch_update` passes its value-level audit and is served by
Google MCP in `auto` mode. The Docs and Slides batch tools keep full effect
parity but not full result parity, so they stay on REST in `auto` and remain
bridged on the strict `google-mcp` surface. The value writers stay on REST in
`auto` because `RAW` cannot be honored.
