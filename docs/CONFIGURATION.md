# Configuration

Credentials come from the environment first, then the config file at
`<data dir>/config.json`, which defaults to `~/.google-services-mcp/config.json`.
`GOOGLE_MCP_DIR` overrides the data directory. The server runs over stdio;
pass credentials through the MCP client's environment block.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `GOOGLE_MCP_CLIENT_ID` | — | OAuth 2.0 client ID |
| `GOOGLE_MCP_CLIENT_SECRET` | — | OAuth 2.0 client secret; never written to `config.json` |
| `GOOGLE_MCP_DIR` | `~/.google-services-mcp` | Config, token, and discovery cache directory |
| `GOOGLE_MCP_REDIRECT_PORT` | `8787` | Local loopback port for OAuth |
| `GOOGLE_MCP_REDIRECT_URI` | — | Full redirect URI; overrides `REDIRECT_PORT` |
| `GOOGLE_MCP_DISCOVERY_TTL_MS` | `86400000` (24 h) | Discovery catalog cache lifetime |
| `GOOGLE_MCP_SAVE_ROOT` | `~/Downloads` | Writable root for `saveToPath` downloads |
| `GOOGLE_MCP_UPLOAD_ROOT` | save root | Readable root for dynamic REST `upload.path` |
| `GOOGLE_MCP_MAX_UPLOAD_BYTES` | `134217728` (128 MiB) | Buffered upload cap for dynamic REST |
| `GOOGLE_MCP_MAX_INLINE_RESPONSE_BYTES` | `6291456` (6 MiB) | Inline binary response cap |
| `GOOGLE_MCP_REQUEST_TIMEOUT_MS` | `300000` (5 min) | Dynamic REST request timeout |
| `GOOGLE_MCP_GMAIL_REST_WRITES` | off | `on` routes three Gmail writes to REST in `auto` |
| `GOOGLE_MCP_SEND_CONFIRMATION` | on | `off` disables the Gmail send prompt |
| `GOOGLE_MCP_ENDPOINT_OVERRIDES` | — | JSON map of bridge domains to endpoint URLs |

An unknown value for `GOOGLE_MCP_GMAIL_REST_WRITES` or
`GOOGLE_MCP_SEND_CONFIRMATION`, and an invalid redirect port, fail at startup.

The legacy `GOOGLE_MCP_SPAM_REST_FALLBACK` variable is read when
`GOOGLE_MCP_GMAIL_REST_WRITES` is unset or empty.

## Config file

`config.json` stores `clientId`, `clientSecret`, `redirectPort`, `redirectUri`,
`defaultAccount`, and `scopes`. File permissions are set to `0600` and the data
and accounts directories to `0700`. A client secret supplied through the
environment is never written to disk.

An explicit `scopes` list is kept as an override unless it exactly matches a
legacy default set, in which case it is upgraded to the current default scopes.
Re-run `npx -y google-services-mcp add <name>` to grant newly added scopes to an
existing account.
