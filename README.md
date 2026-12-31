# google-services-mcp

MCP server for AI agents: 186 Google Workspace tools across 13 services, multi-account OAuth.

Released under the MIT license · Node.js 24+ · package `google-services-mcp` on npm

MCP (Model Context Protocol) server that lets AI agents read and act on Google
Workspace data using your own OAuth 2.0 client. The default `--mode auto`
registers 186 tools across Gmail, Calendar, Google Meet, Drive, Contacts, Tasks,
Sheets, Docs, Slides, Chat, YouTube, Forms, and Universal Search.

## Requirements

- Node.js 24 or newer.
- A Google Cloud project with the required APIs enabled and an OAuth 2.0
  **Desktop app** client. The one-time setup is in [docs/SETUP.md](docs/SETUP.md).
- Google's 2026–2027 Workspace API tier and MCP rules apply to your Cloud
  project; see [docs/google-workspace-api-changes.md](docs/google-workspace-api-changes.md).

## Install

Run from npm without a global install:

```bash
npx -y google-services-mcp --version
```

Or install the `google-services-mcp` command globally:

```bash
npm install -g google-services-mcp
```

Pin an exact version in MCP client configuration so a release cannot change
behavior unexpectedly. Check the current version with
`npm view google-services-mcp version`, then use `@<version>`:

```bash
npx -y google-services-mcp@<version> serve
```

## Quick start

1. Add a Google account. This opens a browser for one-time consent:

   ```bash
   npx -y google-services-mcp add personal
   ```

   Success prints `Added account "personal" for you@example.com` and stores
   tokens in `~/.google-services-mcp/accounts/`.

2. Register the server with your MCP client. In `opencode.json`:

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

   For Claude Desktop, Cursor, or another client using `mcpServers`:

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

   With a global install, replace `npx -y google-services-mcp` with
   `google-services-mcp`. The client ID and secret come from
   [docs/SETUP.md](docs/SETUP.md).

3. Verify the server can see the account:

   ```bash
   npx -y google-services-mcp list
   ```

   Expected output:

   ```text
   Accounts:
     personal (default) — you@example.com
   ```

4. Ask the agent to use a tool, for example "list my Gmail labels"
   (`google_gmail_labels_list`). Agents can also connect accounts through the
   `google_account_add` tool.

Run `npx -y google-services-mcp --help` for every command and `serve` flag.

## What it does

Every tool is prefixed `google_`. Account-backed tools accept an optional
`account` argument (the nickname from `add`) and otherwise use the default
account. Every Gmail send tool, including `google_gmail_forward`, asks the
connected client to confirm the recipients, subject, body, and attachments
through MCP form elicitation before sending; a client that cannot show the
prompt, a decline, or a cancel refuses the send. Set
`GOOGLE_MCP_SEND_CONFIRMATION=off` only for unattended automation.

- **Gmail** — list, search, read, send, draft, reply, forward, label, filter,
  and manage attachments; message-to-PDF export.
- **Calendar and Meet** — list calendars, manage events, create Meet links,
  query free/busy.
- **Drive** — list, read, upload, download, export, update, move, delete, and
  share files and folders.
- **Contacts and Tasks** — manage contacts, task lists, and tasks.
- **Sheets, Docs, Slides** — read and edit spreadsheets, documents, and
  presentations, including batch updates.
- **Chat, Forms, YouTube** — Chat messages and spaces through Google MCP; Forms
  create/read/responses; YouTube search and channel management. Public YouTube
  transcript and frame tools need no Google account and use YouTube's public
  web endpoints, an unofficial source that can break when YouTube changes them.
- **Universal Search** — `google_workspace_search_corpus` over Google's
  Universal Search MCP; requires Developer Preview membership.
- **Dynamic REST layer** — `google_rest_methods` and `google_rest_call` cover
  all methods of 12 supported Google REST (Representational State Transfer)
  APIs (425 methods in the bundled snapshot), including methods no named tool
  wraps. See [docs/MODES.md](docs/MODES.md).
- **Multi-account OAuth** — connect several accounts, set a default, or pass
  `account` on any tool call.

Default `--mode auto` registers 186 tools: 74 Google MCP adapters, 48
Google-only proxies, 55 REST-only named tools, 2 public YouTube tools, 2
dynamic REST tools, and 5 local account tools. `--mode rest` registers 138
tools; `--mode google-mcp` registers 127 on the default `v1` variant (105 on
`v1self`). `auto` and `google-mcp` route tools that have a Google MCP
counterpart to Google MCP; `rest` keeps every REST-backed tool local. Mode
details and `v1self` differences are in [docs/MODES.md](docs/MODES.md); the
per-tool reference is [docs/TOOLS.md](docs/TOOLS.md).

Trim the tool list sent to the client with `--services` and the
`google_<domain>_` names (`account`, `calendar`, `chat`, `contacts`, `docs`,
`drive`, `forms`, `gmail`, `rest`, `sheets`, `slides`, `tasks`, `workspace`,
`youtube`):

```bash
npx -y google-services-mcp serve --services gmail,calendar
```

## Configuration

The server speaks MCP over stdio. Credentials come from the environment first,
then `~/.google-services-mcp/config.json`. The commonly used variables:

| Variable | Purpose |
| --- | --- |
| `GOOGLE_MCP_CLIENT_ID` | OAuth 2.0 client ID |
| `GOOGLE_MCP_CLIENT_SECRET` | OAuth 2.0 client secret |
| `GOOGLE_MCP_DIR` | Data directory (default `~/.google-services-mcp`) |
| `GOOGLE_MCP_REDIRECT_PORT` | OAuth loopback port (default `8787`) |

See [docs/CONFIGURATION.md](docs/CONFIGURATION.md) for every variable, defaults,
and the config file fields. Cloud project setup is in
[docs/SETUP.md](docs/SETUP.md). To grant new scopes after an upgrade, re-run
`npx -y google-services-mcp add <name>` for each account.

### Security and network access

- Tokens live in `~/.google-services-mcp/accounts/<name>.json` with file mode
  `0600` and directory mode `0700`; the server does not log tokens or
  credentials. OAuth client secrets supplied through the environment are never
  written to `config.json`.
- Network egress goes to Google APIs and Google MCP endpoints for the project
  you configure, plus YouTube's public endpoints for the transcript and frames
  tools. The server runs no hosted service and sends data to no other third
  party. See [PRIVACY.md](PRIVACY.md) for the data-handling summary.
- `google_rest_call` can invoke any method of the 12 supported APIs, including
  writes; prefer a named tool when one exists. File uploads are confined to
  `GOOGLE_MCP_UPLOAD_ROOT` (defaults to the save root) and downloads with
  `saveToPath` to `GOOGLE_MCP_SAVE_ROOT` (default `~/Downloads`).
- Google MCP modes require the per-product MCP APIs enabled and the OAuth
  client's **Use this client for an AI-powered agent** option; see
  [docs/MODES.md](docs/MODES.md).

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `access blocked` on consent | Account is not under **Test users**; add it in [docs/SETUP.md](docs/SETUP.md) |
| `redirect_uri_mismatch` | The client's redirect URI must be `http://localhost:8787` |
| Tokens expire after about 7 days | App is in **Testing** mode; publish the app or re-run `add` |
| `npx` not found in a GUI client | Use the absolute `npx` path or install globally |
| `Google hasn't verified this app` | Expected for a personal client; use **Advanced → Continue** |
| Client cannot show a send prompt | Use form elicitation, or disable confirmation |
| Google MCP tool fails with 401 | Enable the MCP API and client AI-agent option in [docs/SETUP.md](docs/SETUP.md) |

Report bugs and ask questions at
<https://github.com/singlebarrellabs/google-services-mcp/issues>.

## Development

```bash
git clone https://github.com/singlebarrellabs/google-services-mcp.git
cd google-services-mcp
npm install
npm run build      # compile to dist/
npm test           # vitest suites, including hermetic end-to-end tests
npm run typecheck  # tsc --noEmit
npm run dev        # run from source with tsx
npm run check      # typecheck + lint + tests
```

Contributions open a pull request against `main` with tests and a passing
`npm run check`. Architecture and repository conventions are in
[AGENTS.md](AGENTS.md); release mechanics are in [RELEASING.md](RELEASING.md).

Administrative Workspace tasks (users, licenses, legal holds, audit) use the
separate [`google-workspace-admin-mcp`](https://github.com/singlebarrellabs/google-workspace-admin-mcp)
server, which holds admin scopes and cannot read user content.

## License

Released under the MIT license. See [LICENSE](LICENSE).
