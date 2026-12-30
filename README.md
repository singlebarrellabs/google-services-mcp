# google-services-mcp

_Vendor policy reviewed 2026-12-21; next review January 2027 before
2027-02-01. See
[Google Workspace API changes](#google-workspace-api-changes-20262027)._

MCP (Model Context Protocol) server that gives AI agents direct access to your
Google services — **Gmail, Calendar, Google Meet, Drive, Contacts, Tasks,
Sheets, Docs, Slides, Chat, YouTube, Forms, and Universal Search** — with
multi-account OAuth support.

Add one account, wire the server into any MCP-compatible AI client, and your
agent can read and send email, manage your calendar, find files in Drive,
create documents and spreadsheets, and more — using your real Google data.

```bash
npm install -g google-services-mcp     # or run without installing: npx -y google-services-mcp
```

## Google Workspace MCP

One MCP server for your Google Workspace apps — Gmail, Calendar, Google Meet,
Drive, Contacts, Tasks, Sheets, Docs, Slides, Chat, YouTube, Forms, and
Universal Search — with multi-account OAuth. Every tool is prefixed `google_`
(e.g. `google_gmail_list`, `google_calendar_list_events`), so agents can
combine services freely: read email, then create a Calendar event from it, or
attach a Drive file to a draft. In `auto` mode the tool list is the union of
the REST-backed tools and Google's MCP tools, with every overlap routed to
Google MCP.

## Features

- **Gmail** — full Gmail access: send, draft, reply, list, read, search,
  label, and manage attachments
- **Calendar** — Google Calendar events: list calendars,
  create/read/update/delete events, create Google Meet links
- **Drive** — list, read, upload, update, delete, and share files
- **Contacts** — list, search, and create contacts
- **Tasks** — list task lists, create/complete/delete tasks
- **Sheets** — create spreadsheets, read/write/append cell ranges, batch update
- **Docs** — create documents, read text, insert/replace text, batch update
- **Slides** — create presentations, add/delete slides, find-and-replace text
- **Chat** — messages, conversations, memberships, reactions, read state and
  notification settings through Google Chat MCP
- **YouTube** — search videos, manage uploads/playlists/subscriptions, and
  fetch captions and frames (thumbnail, storyboard sheets) for public videos
  (including Shorts) with no Google account. Transcripts and storyboards come
  from YouTube's player response and public image endpoints, an unofficial
  source that can break when YouTube changes its player.
- **Forms** — create forms, add questions, read responses
- **Universal Search** — cross-product search through
  [Google's Universal Search MCP][universal-search] (`search_corpus`; Developer
  Preview membership required)
- **Google MCP proxy** — `auto` exposes the REST + Google MCP union and routes
  every overlap to Google MCP, covering all 102 live Google MCP tools
- **Dynamic REST layer** — `google_rest_methods` and `google_rest_call` expose
  every method of the 12 supported Google REST APIs (425 methods), including
  endpoints no named tool wraps, from Google's discovery documents
- **Multi-account** — connect several Google accounts, set a default, or pass
  an `account` argument to any tool. Most MCP clients can also register the
  same server twice with separate logins; `account` saves you that, and is the
  only way to switch accounts inside a single request.
- **OAuth 2.0** — one-time browser authorization; tokens are stored locally and refreshed automatically

> **186 tools** across 13 services in the default `--mode auto` (138 tools
> across 11 in `--mode rest`), all prefixed `google_`. Full reference:
> [docs/TOOLS.md](docs/TOOLS.md).

## Requirements

- Node.js **24+** (CI runs Node 24; local dev on 26)
- A Google Cloud project with the required APIs enabled and an OAuth 2.0
  **Desktop app** client (one-time setup, ~10 minutes — see below)

## Google Workspace API changes (2026–2027)

Google is changing how AI agents may reach Workspace data. This server calls
Workspace REST APIs directly, using an OAuth client from **your** Cloud
project, so these changes apply to your project, not to the maintainer.

| Date | Change |
| --- | --- |
| 2026-11-24 | Standard and Scaled tiers live for Gmail, Drive and Calendar |
| 2027-02-01 | External AI agents must use MCP or Workspace CLI; REST stays on Standard quotas |
| 2027-04-01 | Scaled tier billing starts; REST agent calls stay capped |

What that means for this server:

- **Tiers apply to your project.** Standard is free and enforces the published
  quotas for each API. Google's pricing page caps the eight generally available
  Google MCP servers it names (Gmail, Calendar, Drive, Docs, Sheets, Slides,
  Chat and Tasks) at 5,000 requests per day, per project, per product on
  Standard; People is a generally available server in the
  [MCP server tools reference][tools-ref], but the pricing page does not name
  it in that cap. `search_threads` and `list_drafts` each count as 10 requests
  per call. REST calls use each API's own published quotas. Over 99% of active
  developers sit inside these limits.
- **External agent use over REST is not the compliant path from 2027-02-01.**
  External AI agents or similar access tools must use a Google MCP or the
  Workspace CLI to obtain Workspace data; external agents calling REST APIs
  directly are limited to Standard Tier quotas regardless of the tier chosen,
  so Scaled does not buy headroom for `--mode rest`. Internal agentic use
  cases may choose REST, MCP or the CLI. The Standard Tier internal-use
  exception, which requires a Cloud project used exclusively by internal
  organizational users and not shared externally, can raise quotas without
  Scaled Tier. The default `--mode auto` registers all 186 tools in the union
  (122 Google MCP-backed, 59 with no Google MCP counterpart and 5 local
  account tools) and routes every Google
  MCP-backed tool to Google MCP. With the explicit
  `GOOGLE_MCP_GMAIL_REST_WRITES=on` opt-in, the three recoverable Gmail writes
  (`google_gmail_trash`, `google_gmail_untrash`, `google_gmail_modify`) run
  their local REST handlers instead. `--mode google-mcp` is the strict Google
  MCP path: 122 tools covering all 102 Google MCP tools plus the 5 local
  account tools on the default `v1` variant (127 total; 105 on `v1self`).
- **Gmail send is covered on Google's side.** The live `gmailmcp` endpoint
  exposes `send_message`, `reply`, `forward`, `update_draft`, labels and
  filters. Gmail attachments are the exception: Google exposes no attachment
  tool.
- **Coverage, enumerated with `tools/list` on 2026-12-18:** Gmail 30, Drive 18,
  Calendar 9, Chat 14, Sheets 9, Tasks 12, Slides 4, People 3, Docs 2, Universal
  Search 1: 102 tools on `/mcp/v1` (39 read-only) and 80 on `/mcp/v1self`. All
  102 are backed by `auto` and `google-mcp` tools: the 74 REST-overlap adapters
  and 48 Google-only proxies cover every live Google MCP tool. Sheets, Docs and
  Slides edits go through a `batchUpdate` passthrough, so one tool covers many
  operations. The full drift record is
  `docs/research/google-mcp-recheck-2026-12-18.md`.
- **What stays on REST:** Gmail permanent delete, attachments, send-as,
  vacation, filter delete and label delete; Drive restore, permission delete,
  permanent delete and multi-parent moves; Calendar create, update and delete
  calendar, Meet link creation and free/busy; Contacts list, get, create,
  update and delete; creating a document, spreadsheet or presentation; Forms;
  and YouTube. Some have a Google tool that does less or differs; see
  [docs/TOOLS.md](docs/TOOLS.md) for every tool's bridge status and parity
  notes.

Sources: [usage tiers and quotas][tiers], [API and MCP pricing][pricing],
[MCP server tools reference][tools-ref], [configure the MCP servers][configure-mcp],
[Universal Search MCP][universal-search] and the
[Workspace AI Tools Addendum][addendum] (updated 2026-12-21). This section
was last reviewed on 2026-12-21; the next review is due in January 2027 before
2027-02-01.

[tiers]: https://developers.google.com/workspace/guides/quota-usage-tiers
[pricing]: https://developers.google.com/workspace/guides/quota-pricing
[tools-ref]: https://developers.google.com/workspace/guides/mcp-server-tools
[configure-mcp]: https://developers.google.com/workspace/guides/configure-mcp-servers
[universal-search]: https://developers.google.com/workspace/guides/universal-search-mcp
[addendum]: https://workspace.google.com/terms/ai-tools/

## Install

No install needed — run straight from npm via `npx`:

```bash
npx -y google-services-mcp --version
```

`npx` downloads the package on first run and caches it. Every command in
this README (`add`, `list`, `status`, ...) works the same way:

```bash
npx -y google-services-mcp add personal
```

> **Pin a version for reproducibility** — check the current release with
> `npm view google-services-mcp version`, then run an exact version:
>
> ```bash
> npx -y google-services-mcp@<version> add personal
> ```
>
> MCP clients auto-launch this server, so pinning avoids surprise breakage
> when a new release ships.

### Alternative: global install

Prefer a persistent `google-services-mcp` command (and faster MCP client
startup)?

```bash
npm install -g google-services-mcp
```

Then replace `npx -y google-services-mcp` with `google-services-mcp`
everywhere below.

### Release channels

- `latest` — stable releases, published automatically when a merge to `main`
  changes something the package ships
- `beta` — preview builds, not a snapshot of `main`. The tag moves to whichever
  build ran last: a PR branch (each push to a non-draft PR, including the moment
  it is marked ready for review), a `v*-beta*` tag, or a manual run from `main`.
  Installing `@beta` gets you unmerged code that is currently under review.

Install a stable version unless you specifically want to try a branch:

```bash
npx -y google-services-mcp@latest --version   # stable
npx -y google-services-mcp@beta --version     # preview build
```

All publishes are signed with npm **provenance** (trusted publishing via
GitHub Actions OIDC) — no npm token is stored in CI.

## Quick start

1. **Add a Google account** — opens your browser for one-time authorization:

   ```bash
   npx -y google-services-mcp add personal
   ```

2. **Register the server** with your MCP client (see
   [MCP client configuration](#mcp-client-configuration) for Claude Desktop,
   opencode, and generic configs).

3. **Start using it** — ask your agent to "check my email" or "add an event to
   my calendar". Or add more accounts any time: `npx -y google-services-mcp add work`.

## MCP client configuration

The server speaks MCP over stdio. Point your client at the
`google-services-mcp` package via `npx` and pass your OAuth credentials via
environment variables. (If you installed globally, use `google-services-mcp`
as the command instead.)

### opencode

In `opencode.json` (or your global config):

```json
{
  "mcp": {
    "google-services-mcp": {
      "type": "local",
      "command": ["npx", "-y", "google-services-mcp"],
      "enabled": true,
      "environment": {
        "GOOGLE_MCP_CLIENT_ID": "your-client-id",
        "GOOGLE_MCP_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

### Trimming the tool surface

Every tool definition is sent to the client on connect, and most hosts repeat
them in every request. With 186 tools that is real context. Register only the
families you use:

```bash
npx -y google-services-mcp serve --services gmail,calendar
```

That registers only the requested families instead of all 186 tools in the
default `auto` mode. Names are the `google_<domain>_` prefixes: `account`,
`calendar`, `chat`, `contacts`,
`docs`, `drive`, `forms`, `gmail`, `rest`, `sheets`, `slides`, `tasks`,
`workspace`, `youtube`. The `rest` service selects only the dynamic REST layer
(`google_rest_methods` and `google_rest_call`). An unknown name is an error,
not a silent no-op. Omit the flag and nothing changes.

### Dynamic REST layer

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

In opencode, pass the flag as arguments:

```json
{
  "mcp": {
    "google-services-mcp": {
      "type": "local",
      "command": [
        "npx", "-y", "google-services-mcp", "serve", "--services", "gmail,calendar"
      ],
      "environment": {
        "GOOGLE_MCP_CLIENT_ID": "your-client-id",
        "GOOGLE_MCP_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

### Bridge mode (Google MCP, the 2027 path)

From 2027-02-01 Google requires an external AI agent to reach Workspace data
through a Google MCP or the Workspace CLI, not the Workspace REST APIs.
`--mode google-mcp` does that: every registered service tool calls Google's own
MCP endpoint over Streamable HTTP, using the same OAuth client and the same
stored token. The default variant is `v1`, which exposes all 102 Google MCP
tools.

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
`google_drive_add_comment_reply`, and so on; see [docs/TOOLS.md](docs/TOOLS.md)).
Together they cover all 102 Google MCP tools on `/mcp/v1` (80 on
`/mcp/v1self`); several local adapters call the same upstream tool.

A call can ask for confirmation; gated writes relay the prompt to the client
as MCP form elicitation (a prompt the server sends to the client for the user's
answer) when the client advertises that capability. A client that does not
advertise form elicitation gets an error naming `--mode rest` (or
`google_rest_call` for a Google-only proxy) instead of waiting for a prompt it
cannot show. Partial adapters refuse an argument they
cannot honor instead of dropping it. There is no silent REST fallback: a tool
that cannot run on the current variant is absent from `tools/list`.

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
  Search `workspacemcp` requires
  [Developer Preview membership][universal-search]).
- Tick **Use this client for an AI-powered agent** on the OAuth client. Without
  it the endpoints reject the token with HTTP 401.
- Chat write tools also need a Chat app configured in the Cloud project.
- Calls count against your project's per-product quota — 5,000 requests per day,
  per project, per product on the Standard tier.
- Re-authorize existing accounts with `npx -y google-services-mcp add <name>`
  to grant the new Chat, People directory/profile and Universal Search scopes.

### Auto mode (REST + Google MCP union, default)

The default `--mode auto` registers the union of the REST-backed tools and
Google's MCP tools: 186 tools on the default `v1` surface (74 bridged
adapters, 48 Google-only proxies, 55 REST-only named tools, the public YouTube
transcript and frames tools, 2 dynamic REST tools and 5 local account tools),
or 171 on `v1self`. Every tool with a
Google MCP counterpart uses Google MCP:

- 74 bridged adapters (24 reads and 50 writes) keep the existing local tool
  names and route to Google MCP, including adapters whose parity is `partial`
  or that ask for confirmation. Set `GOOGLE_MCP_GMAIL_REST_WRITES=on` (or the
  former `GOOGLE_MCP_SPAM_REST_FALLBACK` when the new name is unset or empty)
  to route three recoverable Gmail writes (`google_gmail_trash`,
  `google_gmail_untrash`, `google_gmail_modify`) to their local REST handlers
  in `auto` instead. This opt-in avoids the Gmail MCP Spam refusal and the
  per-call `trash_message` approval observed on 2026-12-21
  (`docs/research/gmail-spam-refusal-2026-12-21.md`). It is off by default;
  an unknown value fails startup. Their local REST handlers return only
  `{id, labelIds}` in both `auto` and `rest`.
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
[docs/TOOLS.md](docs/TOOLS.md) and the audit records under `docs/research/`.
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
A decline, a
cancel, or a client without form elicitation refuses the send.
`google_rest_call` refuses the two Gmail send methods. Set
`GOOGLE_MCP_SEND_CONFIRMATION=off` to disable the prompt (default on; an unknown
value fails startup).

```bash
npx -y google-services-mcp serve --mode auto
```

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

### Claude Desktop / Cursor / other MCP clients

In the client's MCP settings file (e.g. `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "google-services-mcp": {
      "command": "npx",
      "args": ["-y", "google-services-mcp"],
      "env": {
        "GOOGLE_MCP_CLIENT_ID": "your-client-id",
        "GOOGLE_MCP_CLIENT_SECRET": "your-client-secret"
      }
    }
  }
}
```

## Google Cloud setup (one-time)

Each installation uses its own OAuth client — credentials are per-user and
never shared.

### 1. Create a project

Open the [Google Cloud Console](https://console.cloud.google.com/), choose
**Select a project → New Project**, and name it (e.g. `google-services-mcp`).

### 2. Configure the OAuth consent screen

**APIs & Services → OAuth consent screen**:

1. User type: **External** (required for regular Google accounts).
2. App name: anything you like (e.g. `Google Service MCP`); support email = yours.
3. Under **Audience → Test users**, click **Add users** and enter **every Google
   account that will use this server**. While the app is in Testing mode,
   accounts not on this list get `access blocked` on the consent screen.
4. Testing mode also expires refresh tokens after 7 days, so consent is asked
   again weekly. Publishing the app, or using an Internal app in a Workspace
   organization, removes that limit.

### 3. Enable the required APIs

**APIs & Services → Library**, search and **Enable** each:

`Gmail API` · `Google Calendar API` · `Google Drive API` · `People API` ·
`Google Tasks API` · `Google Sheets API` · `Google Docs API` ·
`Google Slides API` · `Google Chat API` · `YouTube Data API v3` ·
`Google Forms API`

`--mode auto` and `--mode google-mcp` also use the product MCP services:
`Gmail MCP API` · `Calendar MCP API` · `Drive MCP API` · `Docs MCP API` ·
`Sheets MCP API` · `Slides MCP API` · `Tasks MCP API` · `Chat MCP API`
(`gmailmcp.googleapis.com` and so on; People uses the existing People API).
Universal Search (`workspacemcp.googleapis.com`) requires membership in the
Google Workspace Developer Preview Program ([Universal Search MCP][universal-search]).
Chat write operations also require a Chat app configured at **Google Cloud
Console → Google Chat API → Configuration** (interactive features off; see
[Google's MCP setup guide][configure-mcp]). Then tick **Use this client for an
AI-powered agent** on the OAuth client at **Credentials → your client → Edit**.

> **Automated:** with the `gcloud` CLI installed and authenticated
> (`gcloud auth login`), enable all 11 REST APIs at once — idempotent, safe to
> re-run:
>
> ```bash
> bash scripts/enable-apis.sh --project your-project-id
> ```

### 4. Create OAuth client credentials

**APIs & Services → Credentials → Create Credentials → OAuth client ID**:

1. Application type: **Desktop app**.
2. Authorized redirect URIs: `http://localhost:8787`.
3. Copy the **Client ID** and **Client Secret**.

### 5. Provide the credentials

Set these environment variables (or put them in your MCP client config as
above):

```text
GOOGLE_MCP_CLIENT_ID=<your-oauth-client-id>
GOOGLE_MCP_CLIENT_SECRET=<your-oauth-client-secret>
```

Optional:

```text
GOOGLE_MCP_DIR=~/.google-services-mcp   # where config and tokens live (default ~/.google-services-mcp)
GOOGLE_MCP_REDIRECT_PORT=8787          # local loopback port for OAuth (default 8787)
GOOGLE_MCP_DISCOVERY_TTL_MS=86400000   # discovery cache lifetime in ms (default 24h)
GOOGLE_MCP_UPLOAD_ROOT=~/Downloads     # readable root for dynamic REST upload.path (default save root)
GOOGLE_MCP_MAX_UPLOAD_BYTES=134217728  # buffered upload cap in bytes (default 128 MiB)
GOOGLE_MCP_REQUEST_TIMEOUT_MS=300000   # dynamic REST request timeout in ms (default 5 min)
GOOGLE_MCP_MAX_INLINE_RESPONSE_BYTES=6291456  # inline binary response cap (default 6 MiB)
GOOGLE_MCP_GMAIL_REST_WRITES=on  # opt in to Gmail trash/untrash/modify on REST in auto (default off)
# disable the per-send confirmation prompt (default on; unattended automation only)
GOOGLE_MCP_SEND_CONFIRMATION=off
# A client secret supplied through the environment is never written to
# config.json; an invalid port fails at startup instead of binding a NaN port.
# Full redirect URI override. Takes precedence over REDIRECT_PORT and must
# exactly match a URI registered for this OAuth client in the Cloud Console.
# GOOGLE_MCP_REDIRECT_URI=http://127.0.0.1:8787/oauth2callback
```

### 6. Connect your first account

```bash
npx -y google-services-mcp add personal
```

A browser opens to the Google consent screen. After you approve, the account is
stored in `~/.google-services-mcp/accounts/` and ready to use. Repeat with a
different name (e.g. `work`) to connect more accounts.

Re-run `add <name>` for an account you already have when a release adds a scope:
the consent screen grants only what the new build asks for, and the stored token
keeps its old scopes until you re-authorize. For example, accounts authorized
before the Gmail settings scope was added must be re-added before
`google_gmail_filters_create` or `google_gmail_filters_delete` will work.
Accounts authorized before Chat, People directory/profile and Universal Search
support must be re-added before the Chat tools, the directory/profile tools or
`google_workspace_search_corpus` will work. A stored `scopes` list in
`config.json` that exactly matches an older default set is upgraded to the
current default list on load, so `add <name>` asks for the new scopes; any
other list, including a custom subset of the defaults, is kept as an override.

## CLI reference

```bash
npx -y google-services-mcp                     # run the MCP server over stdio
npx -y google-services-mcp add <name>          # add a Google account (opens browser)
npx -y google-services-mcp list                # list connected accounts
npx -y google-services-mcp remove <name>       # remove an account
npx -y google-services-mcp set-default <name>  # set the default account
npx -y google-services-mcp status              # show config and token health
npx -y google-services-mcp audit               # diff Google's live tools against the adapters
npx -y google-services-mcp --help              # show help
```

## For AI agents

- All tools are prefixed `google_`, e.g. `google_gmail_list`,
  `google_calendar_list_events`, `google_drive_list_files`.
- The `account` argument selects which connected account a tool uses;
  omit it to use the default account.
- Agents can connect new accounts themselves via the **`account_add`** tool —
  it opens the browser consent flow without needing the CLI.
- See [docs/TOOLS.md](docs/TOOLS.md) for the full tool reference.

## Security

- OAuth tokens are stored in `~/.google-services-mcp/accounts/<account-name>.json`
  with restrictive file permissions. Keep them private — never commit them.
- The server never logs tokens or credentials.
- Scopes requested: Gmail modify, settings and readonly, Calendar and
  calendar.readonly, Drive and drive.readonly, Contacts, directory readonly,
  userinfo profile, Tasks, Sheets, Docs, Slides, Chat scopes, YouTube and its
  comments scope, Forms, and the readonly scopes Universal Search needs for
  Gmail, Drive, Calendar and Chat.
- If a client secret is ever exposed, rotate it as soon as that is known. See
  [Rotating the OAuth client secret](#rotating-the-oauth-client-secret) below.

### Rotating the OAuth client secret

1. In **APIs & Services → Credentials**, reset the client's secret and copy the
   new value.
2. Update `GOOGLE_MCP_CLIENT_SECRET`, or `clientSecret` in
   `~/.google-services-mcp/config.json`.
3. Restart the MCP client.

If an account fails to refresh afterwards, `npx -y google-services-mcp add
<name>` re-authorizes it.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `access blocked` on consent | Account not in **Test users** (setup step 2.3) — add it and retry |
| `redirect_uri_mismatch` | Exactly `http://localhost:8787` (no trailing slash), per OAuth client |
| Tokens stop after ~7 days | App in **Testing** mode — re-run `add` or **Publish app** |
| `npx` not found | GUI clients may lack PATH — use `/usr/local/bin/npx` or global install |
| `Google hasn't verified this app` | Normal — click **Advanced → Continue** for personal use |

## Local development

```bash
git clone https://github.com/singlebarrellabs/google-services-mcp.git
cd google-services-mcp
npm install
npm run build        # compile to dist/
npm test             # vitest, TDD suites (incl. hermetic E2E in test/e2e/)
npm run typecheck    # tsc --noEmit
npm run dev          # run from source with tsx
```

See [AGENTS.md](AGENTS.md) for architecture and conventions.

## Releases (maintainers)

All publishing happens from GitHub Actions — no local npm login needed:

1. **Stable** — a merge to `main` that changes shipping files auto-publishes the
   next patch version
   to `latest` with provenance, then creates a `vX.Y.Z` tag and GitHub
   release. No manual steps. The next version is derived from the last
   published `latest` on npm, so repeated merges never collide; an
   intentional minor/major bump in `package.json` is honored.
2. **Preview** — the `beta` dist-tag points at the last preview build, and is
   advanced by three things:

   - a push to a non-draft PR in this repository (including the
     ready-for-review transition), as `<version>-beta.<run_number>`
   - a `v*-beta*` tag push
   - a manual run: **Actions → CI → Run workflow**, which publishes a
     `0.x.x-beta.X` build of `main`

   `beta` therefore tracks whichever build ran last, not `main`. Use `latest`
   for anything you rely on.

Prerelease tags `v*-beta*` publish to `beta` with a prerelease GitHub release
(patch/minor builds for milestone testing). Publishing uses npm **trusted
publishing** (OIDC): configure it once per package at
`npmjs.com/package/google-services-mcp/access` with the GitHub repository
`singlebarrellabs/google-services-mcp` and workflow name `ci.yml`.
npm allows **one trusted publisher per package** and validates the calling
workflow's filename — all channels run from the same `ci.yml` file.
No `NPM_TOKEN` secret is required.

## Admin plane

Managing the tenant — who exists, what happened, what is licensed, legal holds,
offboarding — is a different surface and a different server:
[`google-workspace-admin-mcp`](https://github.com/singlebarrellabs/google-workspace-admin-mcp)
(`npx google-workspace-admin-mcp`). It uses admin OAuth only and has no
user-content scopes, so it cannot read the mail, files or calendars this server
works with.

## License

MIT
