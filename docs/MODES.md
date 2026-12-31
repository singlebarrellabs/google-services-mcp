# Modes and backends

`serve --mode` selects the tool backend. `--mcp-variant` selects the Google
Model Context Protocol (MCP) endpoint variant for `auto` and `google-mcp`. Mode
selection is a flag,
never persisted in `config.json`, so an omitted flag always uses the defaults.

| Mode | Variant | Tools | Behavior |
| --- | --- | --- | --- |
| `auto` (default) | `v1` | 186 | REST and Google MCP union; overlaps go to Google MCP |
| `auto` | `v1self` | 171 | Same union without `v1`-only tools that have no REST fallback |
| `rest` | — | 138 | Original REST tools, public YouTube tools, and the 2 dynamic REST tools |
| `google-mcp` | `v1` (default) | 127 | 122 Google MCP-backed tools + 5 local account tools |
| `google-mcp` | `v1self` | 105 | 100 Google MCP-backed tools + 5 local account tools |

## Dynamic REST layer

Two tools cover every method of the 12 supported Google REST APIs — Gmail,
Calendar, Drive, People, Tasks, Sheets, Docs, Slides, Chat, YouTube, Forms
and Meet (425 methods at the bundled snapshot) — including endpoints no named
tool wraps:

- `google_rest_methods` searches or describes methods from Google's live
  discovery catalogs, cached for a day (time to live, TTL;
  `GOOGLE_MCP_DISCOVERY_TTL_MS` overrides it) with a bundled snapshot
  fallback. Pass `method` to see a method's parameters, request/response
  schema references (`$ref` names), scopes and upload support, or
  `service`/`query` to search paginated results. Offline snapshot search
  matches ids and paths; parameter defaults, patterns and scopes are included
  in the snapshot, while descriptions require a live catalog.
- `google_rest_call` invokes a method by its discovery id, for example
  `youtube.captions.download` or `chat.spaces.list`. Path and query parameters
  share `params`; JSON bodies go in `body`; media uploads take `path` or
  `contentBase64` plus `mimeType`; `alt: "media"` with `saveToPath` writes a
  download inside the save root instead of returning it inline. `upload.path`
  must be a regular file inside `GOOGLE_MCP_UPLOAD_ROOT` (defaults to the save
  root); a relative path resolves against that root. Uploads are bounded by
  the method's discovery `maxSize` and
  `GOOGLE_MCP_MAX_UPLOAD_BYTES` (default 128 MiB); binary responses over
  `GOOGLE_MCP_MAX_INLINE_RESPONSE_BYTES` (default 6 MiB) require `saveToPath`;
  requests time out after `GOOGLE_MCP_REQUEST_TIMEOUT_MS` (default 5 minutes).

Both tools register in `rest` and `auto` mode and are absent from strict
`google-mcp` mode. Prefer a named `google_*` tool when one covers the
operation; the dynamic layer exists for the gaps. Refresh the bundled fallback
with `node scripts/generate-rest-discovery-snapshot.mjs`.

## Google MCP bridge mode

From 2027-02-01 Google requires an external AI agent to reach Workspace data
through a Google MCP or the Workspace CLI, not the Workspace REST APIs.
`--mode google-mcp` does that: every registered service tool calls Google's
own MCP endpoint over Streamable HTTP, using the same OAuth client and the
same stored token. The default variant is `v1`, which exposes all 102 Google
MCP tools.

```bash
npx -y google-services-mcp serve --mode google-mcp
```

What registers in this mode:

| Variant | Tools | Contents |
| --- | --- | --- |
| `v1` (default) | 127 | 122 Google MCP-backed (74 adapters + 48 proxies) + 5 local `account_*` |
| `v1self` | 105 | 100 Google MCP-backed (80-tool surface) + 5 local; omits 22 `v1`-only/People |

The 74 REST-overlap adapters keep the existing local tool names and shapes.
The 48 Google-only proxies forward directly to the Google MCP tools that have
no local REST-backed counterpart (`google_chat_*`, `google_gmail_forward`,
`google_drive_add_comment_reply`, and so on; see [TOOLS.md](TOOLS.md)).
Together they cover all 102 Google MCP tools on `/mcp/v1` (80 on
`/mcp/v1self`); several local adapters call the same upstream tool.

A call can ask for confirmation; gated writes relay the prompt to the client
as MCP form elicitation (a prompt the server sends to the client for the
user's answer) when the client advertises that capability. A client that does
not advertise form elicitation gets an error naming `--mode rest` (or
`google_rest_call` for a Google-only proxy) instead of waiting for a prompt it
cannot show. Partial adapters refuse an argument they cannot honor instead of
dropping it. There is no silent REST fallback: a tool that cannot run on the
current variant is absent from `tools/list`.

Fifty-nine local tools have no Google MCP counterpart and stay absent from
this mode: Gmail permanent delete, attachments, send-as, vacation, filter and
label deletes; Drive permanent delete, permission changes, restore and
multi-parent moves; calendar management, Meet link creation and free/busy;
Contacts list/get/create/update/delete; creating a document, spreadsheet or
presentation; Forms; YouTube; and the dynamic REST layer. `--mode rest`
restores the pre-bridge surface unchanged.

Requirements:

- Enable each product's MCP API in your Cloud project (`gmailmcp`,
  `calendarmcp`, `drivemcp`, `sheetsmcp`, `docsmcp`, `slidesmcp`, `tasksmcp`,
  `chatmcp`, `workspacemcp`; People uses `people.googleapis.com`, and Universal
  Search `workspacemcp` requires [Developer Preview membership][universal-search]).
- Tick **Use this client for an AI-powered agent** on the OAuth client. Without
  it the endpoints reject the token with HTTP 401.
- Chat write tools also need a Chat app configured in the Cloud project.
- Calls count against your project's per-product quota — 5,000 requests per day,
  per project, per product on the Standard tier.
- Re-authorize existing accounts with `npx -y google-services-mcp add <name>`
  to grant the new Chat, People directory/profile and Universal Search scopes.

## Auto mode (REST + Google MCP union, default)

The default `--mode auto` registers the union of the REST-backed tools and
Google's MCP tools: 186 tools on the default `v1` surface (74 bridged
adapters, 48 Google-only proxies, 55 REST-only named tools, the public YouTube
transcript and frames tools, 2 dynamic REST tools and 5 local account tools),
or 171 on `v1self`. Every tool with a Google MCP counterpart uses Google MCP:

- 74 bridged adapters (24 reads and 50 writes) keep the existing local tool
  names and route to Google MCP, including adapters whose parity is `partial`
  or that ask for confirmation. Set `GOOGLE_MCP_GMAIL_REST_WRITES=on` (or the
  former `GOOGLE_MCP_SPAM_REST_FALLBACK` when the new name is unset or empty)
  to route three recoverable Gmail writes (`google_gmail_trash`,
  `google_gmail_untrash`, `google_gmail_modify`) to their local REST handlers
  in `auto` instead. This opt-in avoids the Gmail MCP Spam refusal and the
  per-call `trash_message` approval observed on 2026-12-21
  ([research/gmail-spam-refusal-2026-12-21.md](research/gmail-spam-refusal-2026-12-21.md)).
  It is off by default; an unknown value fails startup. Their local REST
  handlers return only `{id, labelIds}` in both `auto` and `rest`.
- 48 Google-only proxies route to Google MCP and expose the remaining Google
  MCP tools.
- 59 tools have no Google MCP counterpart: Google has no compatible tool for
  the 55 REST-only named tools and the two generic dynamic REST tools, and the
  public YouTube transcript and frames tools need no Google account and have no
  Google equivalent.
- 5 `google_account_*` tools run locally.

Parity labels (`exact`, `additive`, `partial`) and the audits behind them still
document how faithfully an adapter matches REST; they no longer keep a tool off
Google MCP in `auto`. Expected differences and refusals are in
[TOOLS.md](TOOLS.md) and the audit records under `research/`.
Google's Gmail MCP endpoint refuses Spam messages with "I can't use spam
messages." (observed 2026-12-21); when enabled, the three REST-routed writes
avoid that refusal, while read adapters, Google-only tools, and other writes
keep it.

Other Google MCP failures return their error and are not retried on REST. A
confirmation prompt is relayed through MCP form elicitation; a client without
that capability gets an error naming `--mode rest` (or `google_rest_call` for a
Google-only proxy).

Every Gmail send (`google_gmail_send`, `google_gmail_reply`,
`google_gmail_drafts_send`, and `google_gmail_forward`) confirms through MCP
form elicitation first, on every backend. The prompt shows the account,
effective recipients (including Cc, Bcc, and replyAll-derived addresses), the
From and Reply-To overrides, subject, the full body (for a forward, the
original body and both comment forms), and every attachment (local files with
path, size, and SHA-256; Drive files with name, id, and checksum; draft
attachments with a SHA-256); recipients with control characters are refused,
and `includeSignature` forward requests are refused because the signature
cannot be shown. Drive attachments need a content digest: the Drive MD5
checksum, else a SHA-256 of the downloaded bytes, and a Drive read failure
refuses the send. A draft, reply, or forward preview reads its source through
the Gmail REST API first, and the preview is rebuilt and compared after
acceptance, with local and Drive digests required and re-checked at send time.
A decline, a cancel, or a client without form elicitation refuses the send.
`google_rest_call` refuses the two Gmail send methods. Set
`GOOGLE_MCP_SEND_CONFIRMATION=off` to disable the prompt (default on; an unknown
value fails startup).

On explicit `--mcp-variant v1self`, the 15 Google-only proxies and the 7
bridged local tools whose upstream Google serves only on `v1` (including
People) are absent from Google MCP. The 7 bridged local tools still have local
handlers, so they fall back to REST in `auto`; strict `google-mcp` omits all
22. The default `v1` variant has no such gap.

`--mode rest` restores the original 134 REST tools, the public YouTube
transcript and frames tools, and the two dynamic REST tools. `--mode
google-mcp` is the strict surface where only Google MCP-backed tools plus local
account tools register. An upgrade from a release that defaulted to `rest` now
registers the 186-tool union; pass `--mode rest` to keep the previous surface.

[universal-search]: https://developers.google.com/workspace/guides/universal-search-mcp
