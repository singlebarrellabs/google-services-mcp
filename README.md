# google-services-mcp

_Vendor policy reviewed 2026-12-18; next review January 2027 before
2027-02-01. See
[Google Workspace API changes](#google-workspace-api-changes-20262027)._

MCP (Model Context Protocol) server that gives AI agents direct access to your
Google services — **Gmail, Calendar, Google Meet, Drive, Contacts, Tasks,
Sheets, Docs, Slides, YouTube, and Forms** — with multi-account OAuth support.

Add one account, wire the server into any MCP-compatible AI client, and your
agent can read and send email, manage your calendar, find files in Drive,
create documents and spreadsheets, and more — using your real Google data.

```bash
npm install -g google-services-mcp     # or run without installing: npx -y google-services-mcp
```

## Google Workspace MCP

One MCP server for your Google Workspace apps — Gmail, Calendar, Google Meet,
Drive, Contacts, Tasks, Sheets, Docs, Slides, YouTube, and Forms — with
multi-account OAuth. Every tool is prefixed `google_` (e.g. `google_gmail_list`,
`google_calendar_list_events`), so agents can combine services freely: read
email, then create a Calendar event from it, or attach a Drive file to a draft.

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
- **YouTube** — search videos, manage uploads/playlists/subscriptions
- **Forms** — create forms, add questions, read responses
- **Multi-account** — connect several Google accounts, set a default, or pass
  an `account` argument to any tool. Most MCP clients can also register the
  same server twice with separate logins; `account` saves you that, and is the
  only way to switch accounts inside a single request.
- **OAuth 2.0** — one-time browser authorization; tokens are stored locally and refreshed automatically

> **134 tools** across 11 services, all prefixed `google_`. Full reference:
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
  Scaled Tier. `--mode google-mcp` is the Google MCP path: 66 bridged tools on
  the default `v1self` variant plus the 5 local account tools (71 total).
  `--mode auto` keeps all 134 tools (`docs/TOOLS.md`: 73 bridged, 56 rest-only,
  5 local) registered and routes audited tools to Google MCP.
- **Gmail send is covered on Google's side.** The live `gmailmcp` endpoint
  exposes `send_message`, `reply`, `forward`, `update_draft`, labels and
  filters. Gmail attachments are the exception: Google exposes no attachment
  tool.
- **Coverage, enumerated with `tools/list` on 2026-12-18:** Gmail 30, Drive 18,
  Calendar 9, Chat 14, Sheets 9, Tasks 12, Slides 4, People 3, Docs 2, Universal
  Search 1: 102 tools on `/mcp/v1` (39 read-only) and 80 on `/mcp/v1self`.
  Sheets, Docs and Slides edits go through a `batchUpdate` passthrough, so one
  tool covers many operations. The full drift record is
  `docs/research/google-mcp-recheck-2026-12-18.md`.
- **What stays on REST:** Gmail permanent delete, attachments, send-as,
  vacation, filter delete and label delete; Drive restore, permission delete,
  permanent delete and multi-parent moves; Calendar create, update and delete
  calendar, Meet link creation and event listing/free-busy; Contacts list, get,
  create, update and delete; creating a document, spreadsheet or presentation;
  Forms; and YouTube. Some have a Google tool that does less or differs; see
  [docs/TOOLS.md](docs/TOOLS.md) for every tool's bridge status and parity
  notes.

Sources: [usage tiers and quotas][tiers], [API and MCP pricing][pricing],
[MCP server tools reference][tools-ref] and the
[Workspace AI Tools Addendum][addendum]. This section was last reviewed on
2026-12-18; the next review is due in January 2027 before 2027-02-01.

[tiers]: https://developers.google.com/workspace/guides/quota-usage-tiers
[pricing]: https://developers.google.com/workspace/guides/quota-pricing
[tools-ref]: https://developers.google.com/workspace/guides/mcp-server-tools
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
them in every request. With 134 tools that is real context. Register only the
families you use:

```bash
npx -y google-services-mcp serve --services gmail,calendar
```

That registers 41 tools instead of 134. Names are the `google_<domain>_`
prefixes: `account`, `calendar`, `contacts`, `docs`, `drive`, `forms`, `gmail`,
`sheets`, `slides`, `tasks`, `youtube`. An unknown name is an error, not a
silent no-op. Omit the flag and nothing changes.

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
`--mode google-mcp` does that: every tool call is forwarded to Google's own
MCP endpoint over Streamable HTTP, using the same OAuth client and the same
stored token.

```bash
npx -y google-services-mcp serve --mode google-mcp
```

What registers in this mode:

| Variant | Tools | Contents |
| --- | --- | --- |
| `v1self` (default) | 71 | 22 forwarded read tools + 44 write tools + 5 local `account_*` tools |
| `v1` | 78 | adds Contacts search, Tasks/Calendar delete, three Gmail send tools, Drive share |

`--mcp-variant v1self` leaves out the tools Google serves only on `v1`. A
bridged call can ask for confirmation; approval-gated writes did, and the
prompt is relayed to the client as an MCP form elicitation when the client
advertises that capability.
`google_gmail_filters_create`, `google_drive_trash`, `google_sheets_delete_sheet`
and `google_sheets_delete_rows` ask on both variants; `google_tasks_delete`,
`google_drive_share` and `google_calendar_delete_event` ask on `v1`, and a
`google_calendar_respond` on a secondary calendar asks on both variants.
Contacts is v1 only:
`people.googleapis.com` has no `v1self` endpoint. `--mode rest` remains the
default and is unchanged.

The bridged writes are the four Tasks task writes and two task-list writes,
the Gmail drafts, labels, filters, trash and label-modification tools, the
Calendar create, update, respond and delete tools, the Drive upload, update,
copy, trash, folder and `v1`-only share tools, the Sheets value writers, the
Sheets, Docs and Slides batch tools, and the granular Docs, Sheets and Slides
writers. Several stay partial: upstream finds a task by id alone,
splits the local `due` timestamp, takes inline base64 attachments rather than
local paths or Drive file ids, and names fields differently (`allDay`,
`notificationLevel`, `availability`, `recurrenceData`, and Drive's `title`,
`fileSize`, `parentId`, `viewUrl`). A local attachment, `from`, `replyTo`, or
thread change on a draft update is refused rather than dropped, and so are a
Calendar attendee replacement, recurrence change, one-sided all-day update or
`timeZone` without a time range, a Drive local path, an empty upload of a
non-Google-native type, an empty content replacement, non-empty content on a
Google-native type, a combined rename with new content, `RAW` value input,
domain sharing, an ownership transfer, or `sendNotificationEmail: false` on
Drive share. Permanent delete stays on REST. An omitted `bodyType` is escaped
and converted to HTML, the same as the local handler.

Everything else stays unregistered in this mode. That covers the remaining
writes, Gmail permanent delete and Send-As, Drive permanent delete and
permission changes, Forms, YouTube and the admin plane, and also the reads
where Google's MCP only
offers a partial answer: message listing (upstream returns threads),
recurring-event expansion, free/busy intervals, and contact lookup by resource
name. There is no silent REST fallback: a tool that is not bridged is absent
from `tools/list`, and a bridged tool refuses an argument it cannot honor
instead of dropping it.

### Routed mode (Google MCP where it fits, REST for the rest)

`--mode auto` is the shape the server is moving to. Every tool stays
registered, and each call goes to the backend that can serve it.

```bash
npx -y google-services-mcp serve --mode auto
```

A call goes to Google MCP only when that cannot change the answer: the bridged
result matches the REST one (same keys, or same keys plus extras; Google-native
`size` is excluded because Google varies it across reads) and the call does not
need a confirmation the client cannot render. An upstream failure still comes
back as an error and is never retried on REST.

Three of the 23 bridged reads meet that bar today and route: Drive get,
download and permission listing. Six more reads passed the 2026-12-17
value-level audit and are `exact`: Docs get and read, Sheets read, Slides get
and get-page, and Drive export. They stay held from `auto` as a precaution for
the form-elicitation gate described below; the audit recorded no prompts, so
whether upstream asks for confirmation on files the app cannot open directly
is unmeasured for these reads, while a client that cannot render such a prompt
would fail where REST succeeds (record:
`docs/research/read-audit-2026-12-17.md`). Of the fifty bridged writes,
twenty-four are `exact` or `additive` and audited; twenty-two route in `auto`,
and `google_sheets_delete_sheet` and `google_sheets_delete_rows` are held by
`holdFromAuto` because they prompt for approval on both variants. The routable
writes are `google_sheets_batch_update`, `google_sheets_add_sheet`,
`google_sheets_rename_sheet`, `google_sheets_insert_rows`,
`google_sheets_set_named_range`, the five granular Docs writers, the seven
granular Slides writers, the two Tasks list writes
(`google_tasks_create_list`, `google_tasks_update_list`), the two Gmail label
writes (`google_gmail_labels_create`, `google_gmail_labels_update`) and
`google_drive_create_folder`. The other twenty-six bridged writes stay on REST
in `auto`; `google_docs_batch_update` and `google_drive_share` stay `partial`
(records: `docs/research/write-audit-2026-12-13.md`,
`docs/research/write-audit-workspace-2026-12-18.md` and
`docs/research/write-audit-drive-2026-12-17.md`). The other twenty reads keep
their REST handler in `auto` mode: six are the audited `exact` reads held by
the confirmation precaution above, and fourteen are `partial`:

- Gmail message, draft and thread detail reads (`google_gmail_get`,
  `google_gmail_drafts_get`, `google_gmail_threads_get`): `FULL_CONTENT`
  returned the REST body for the audited draft, but the audited inbox message's
  `body` differed, `from`, `to` and `date` lose header formatting, and
  upstream's metadata format omits subject and snippet.
- `google_gmail_threads_list`, `google_gmail_drafts_list`: items now project to
  the REST summaries and matched on the audited account, but upstream caps a
  page at 50 while the local tools accept up to 100, so a larger `maxResults`
  is refused.
- `google_gmail_labels_list`: upstream omits the legacy `YELLOW_STAR` system
  label (44 against REST's 45).
- `google_gmail_filters_list`: upstream omits `action.forward` and
  `criteria.excludeChats`, reports `containWords` instead of `query`, and a
  truncated page cannot be continued because the local tool has no page token.
- `google_calendar_list_calendars`: upstream omits `isPrimary` and
  `accessRole`.
- `google_calendar_get_event`: matches an override-reminder event on both
  variants, but upstream omits reminders for calendar-default events (REST
  reports `{useDefault: true}`), attendee items carry upstream-only fields, and
  an event with no time zone cannot be converted to its stored offset.
- `google_contacts_search`: no `resourceName` or phones; the REST baseline also
  returned an insufficient-scope error on the audited account, so the audit
  records the upstream shape only.
- `google_tasks_list`, `google_tasks_list_lists`: Google's list ids and
  unrecognized task ids differ from REST (`~default` against an opaque id, with
  a warning for a legacy task id), and `dueBefore`/`dueAfter` are refused
  because `timeFilter` is a different window.
- `google_sheets_get`: metadata matches REST without a range, but the local
  `range` argument also returns cell values and upstream returns metadata only,
  so a range is refused.
- `google_drive_list`: the default page size is now 25 and the REST sort order
  is requested; a query matches REST items, order and values apart from the
  extra `parents` and `trashed` fields, but the no-query recent listing returns
  a different item set from REST's Drive listing.

On the strict `google-mcp` surface the bridge relays a confirmation request to
the connected client and returns its answer. A client that does not advertise
form elicitation gets an error naming `--mode rest` instead of waiting for a
prompt it cannot show.

When Google publishes an MCP tool that covers one of the REST-served reads, it
becomes the preferred backend: the tool keeps its name, the backend moves, and
the same audit decides when that happens.

`rest` stays the default for now, so an upgrade without a flag behaves exactly
as before. `--mode google-mcp` remains the strict surface, where avoiding REST
matters more than matching the REST payload.

Requirements:

- Enable each product's MCP API in your Cloud project (`gmailmcp`,
  `calendarmcp`, `drivemcp`, `sheetsmcp`, `docsmcp`, `slidesmcp`, `tasksmcp`,
  `chatmcp`; People uses the existing `people.googleapis.com`).
- Tick **Use this client for an AI-powered agent** on the OAuth client. Without
  it the endpoints reject the token with HTTP 401.
- Calls count against your project's per-product quota — 5,000 requests per day,
  per project, per product on the Standard tier.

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
`Google Slides API` · `YouTube Data API v3` · `Google Forms API`

`--mode google-mcp` uses separate services, enabled the same way:
`Gmail MCP API` · `Calendar MCP API` · `Drive MCP API` · `Docs MCP API` ·
`Sheets MCP API` · `Slides MCP API` · `Tasks MCP API` · `Chat MCP API`
(`gmailmcp.googleapis.com` and so on; People needs no extra service). Then tick
**Use this client for an AI-powered agent** on the OAuth client at
**Credentials → your client → Edit**.

> **Automated:** with the `gcloud` CLI installed and authenticated
> (`gcloud auth login`), enable all 10 APIs at once — idempotent, safe to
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
- Scopes requested: Gmail modify and settings, Calendar, Drive, Contacts, Tasks,
  Sheets, Docs, Slides, YouTube, Forms, plus `userinfo.email` for account
  display.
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
