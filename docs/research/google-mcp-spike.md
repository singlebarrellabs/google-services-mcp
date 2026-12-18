# Spike: Google Workspace MCP endpoints

Started 2026-11-27; Phase 3 gate completed 2026-12-10 (**GO**). `tools/list`,
auth metadata, live OAuth consent, multi-endpoint shared-token verification,
and `/mcp/v1self` comparison are complete. Only Claude Code (`S-5`) and live
write-approval rendering (`S-7`, Track D) remain deferred.

## Method

`tools/list` is accepted without credentials, so the surface can be enumerated
directly. Tool calls are not open.

```bash
curl -s https://gmailmcp.googleapis.com/mcp/v1 \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Tool surface, measured 2026-11-27

| Endpoint | `/mcp/v1` | read-only | `/mcp/v1self` |
| --- | --- | --- | --- |
| gmailmcp | 30 | 7 | 25 |
| drivemcp | 15 | 9 | 12 |
| calendarmcp | 9 | 5 | 8 |
| chatmcp | 9 | 5 | 8 |
| sheetsmcp | 9 | 2 | 9 |
| tasksmcp | 9 | 3 | 8 |
| slidesmcp | 4 | 3 | 4 |
| people | 3 | 3 | none (404) |
| docsmcp | 2 | 1 | 2 |
| workspacemcp | 1 | 1 | n/a |
| **total** | **91** | **39** | **76** |

Every tool on `/mcp/v1` carries annotations: `readOnlyHint`, `destructiveHint`,
`idempotentHint`, `title`. No tool is missing them.

> Re-checked 2026-12-18: the live surface drifted after this measurement. This
> sentence is superseded for titles: six live `/mcp/v1` tools carry no `title`.
> See `google-mcp-recheck-2026-12-18.md` for current counts (102 on `/mcp/v1`,
> 80 on `/mcp/v1self`), drift details and official-doc cross-checks.

### What `/mcp/v1self` drops

Measured 2026-12-11, exactly the approval-gated tools known at that time. A
later live check found `create_filter` asks for confirmation but is served on
`v1self`, so approval and variant are separate rules.

- gmail: `send_message`, `reply`, `forward`, `apply_sensitive_thread_label`,
  `apply_sensitive_message_label`
- drive: `list_shared_drives`, `request_access`, `upload_file_revision`
- calendar: `delete_event`
- chat: `send_message`
- tasks: `delete_task`

So `v1self` is the no-human-in-the-loop variant. It is a downgrade, not a
neutral alias, and the plan treats it that way.

## Auth metadata

An unauthenticated `tools/call` returns `401` with:

```http
www-authenticate: Bearer resource_metadata="https://gmailmcp.googleapis.com/.well-known/oauth-protected-resource/search_threads"
```

That document advertises `authorization_servers: ["https://accounts.google.com/"]`
and five Gmail scopes: `mail.google.com`, `gmail.messages`,
`gmail.messages.readonly`, `gmail.modify`, `gmail.readonly`.

`https://accounts.google.com/.well-known/oauth-authorization-server` returns
`issuer`, `authorization_endpoint`, `token_endpoint`, and
`code_challenge_methods_supported: ["plain","S256"]` — but **no
`registration_endpoint`**. Dynamic client registration is unavailable, so every
host needs a pre-registered client ID and a fixed redirect URI. That is the
single biggest constraint on the bridge.

## What this changes

1. **Coverage is near parity.** Gmail 30 vs 29 here, Drive 15 vs 15, Tasks 9 vs
   9, Calendar 9 vs 12, Chat 9 (this package has none). Sheets, Docs and Slides
   expose `batchUpdate` passthroughs, so one tool covers many edits — notably
   `update_file` takes `parentId`, so moving a Drive file is covered, and
   `update_presentation` creates slides.
2. **The pre-registered-client requirement is confirmed, not assumed.** No DCR
   on Google's authorization server. OpenCode and Claude Code both accept
   pre-registered credentials, but a fixed callback port must be registered.
3. **`/mcp/v1self` is not a free fallback.** It removes 15 tools including
   Gmail send, Chat send and Calendar delete.
4. **The published tool tables are not stable.** An early read of the Gmail
   reference listed ten tools; the same page later listed 30, matching the live
   endpoint. Enumerate every time.

## Gaps that remain

Gmail attachments, send-as, vacation, filter update/delete, label delete; Drive
share, permission delete, export, untrash, permanent delete; Calendar
create/update/delete calendar; Contacts create/update/delete; creating a
document, spreadsheet or presentation; Forms; YouTube.

## Questions resolved by S-1..S-6 (2026-12-10)

- **Desktop-app client accepted?** Yes — loopback `http://127.0.0.1:8801/callback`
  succeeded without a Web client or HTTPS redirect (`S-2b`).
- **One token across endpoints?** Yes — a single multi-scope token from
  `google-services-mcp`'s existing `AuthManager` (no RFC 8707 `resource=`)
  succeeded across Gmail, Calendar, Drive, and People (`S-6`).
- **Consumer `@gmail.com` eligible?** Yes — both consumer `@gmail.com` and
  Workspace accounts succeeded at runtime (`S-2b`, closes `P0-4`).
- **Approval rendering?** Unverified at runtime on `/mcp/v1`; bridge defaults
  to `/mcp/v1self` (`S-7`) and defers `/mcp/v1` elicitation to Track D.

## S-2 — OpenCode remote MCP, measured 2026-11-29

S-1 done: the existing Desktop client in `opencode-mcp-498623` now has *Use
this client for an AI-powered agent* ticked. Google warns the change takes
5 minutes to a few hours. Quota observed alongside it: Gmail MCP API requests
per day = 5,000 per project, 0% used — a separate, much smaller allowance than
the REST product quotas.

Host under test: OpenCode 2.4.1. V2 config shape is `mcp.servers.<name>` with
snake_case OAuth fields (`client_id`, `client_secret`, `scope`,
`callback_port`, `redirect_uri`, `auth_server_metadata_url`). The flat
`mcp.<name>` form in the published schema is the deprecated one.

Measured on the authorize request OpenCode builds:

- PKCE `S256`, no client secret exposed to the browser.
- `redirect_uri=http://127.0.0.1:8801/callback`.
- `resource=https://gmailmcp.googleapis.com/mcp/v1` — RFC 8707 resource
  indicator is sent, which Google's endpoints require.
- Scopes are taken from the `401` challenge, not from config: 19 Gmail scopes
  including `gmail.send` and `gmail.settings.filters`.

Two things that cost time and belong in the bridge's own docs:

1. `{env:VAR}` substitution works in `headers` but **not** in
   `oauth.client_id`; a placeholder there resolves empty and the host falls
   through to dynamic client registration, failing with *Incompatible auth
   server: does not support dynamic client registration*. The client ID must be
   literal in config.
2. `callback_port` loses to a port the long-running `opencode serve --service`
   already holds. 8801 was bound by that service, so a competing listener fails
   with *Failed to start server. Is port 8801 in use?* while the service itself
   still receives the callback.

Elicitation: OpenCode documents MCP elicitation as *Input requests* — a form,
or a link for URL requests, dismissed to cancel. Runtime confirmation still
pending.

## S-2b — live consent and account eligibility, measured 2026-12-10

`opencode mcp auth gmail-mcp --standalone` against a project-local config in
`/tmp/gmcp-spike` (literal `client_id` from the local config, client secret via
env, loopback port `8801`). One human click on a consumer `@gmail.com` account
completed the flow: the CLI printed **Connected to gmail-mcp** and exited 0.

Multi-account check: using existing tokens minted by the same agent-flagged
Desktop client in `opencode-mcp-498623`, both consumer `@gmail.com` and two
Google Workspace accounts returned HTTP 200 on `gmailmcp.googleapis.com/mcp/v1`
(`list_labels`).

Answers the open questions S-1 unblocked:

- A **Desktop-app OAuth client is accepted** for Google's MCP endpoints, with a
  plain `http://127.0.0.1:8801/callback` loopback redirect. No Web client or
  HTTPS redirect is required.
- **Consumer `@gmail.com` and Workspace accounts are both eligible** at runtime,
  not just at API enablement (closes `P0-4`).

No secrets, tokens, or account addresses are stored in the repository.

## S-3 — authenticated reads on `/mcp/v1`, measured 2026-12-10

Verified authenticated `tools/call` across four live `/mcp/v1` endpoints:

| Endpoint | Live tools | Tool called | HTTP | Result |
| --- | --- | --- | --- | --- |
| `gmailmcp.googleapis.com/mcp/v1` | 30 | `list_labels` | 200 | ok |
| `calendarmcp.googleapis.com/mcp/v1` | 9 | `list_calendars` | 200 | ok |
| `drivemcp.googleapis.com/mcp/v1` | 18 | `search_files` | 200 | ok |
| `people.googleapis.com/mcp/v1` | 3 | `search_contacts` | 200 | ok |

Notes:

- `drivemcp` grew from 15 tools (2026-11-27) to 18 tools (2026-12-10),
  confirming surface drift and reinforcing rule K-7 (enumerate live, never
  snapshot tool counts into code).
- Calling an unenabled MCP API (`tasksmcp.googleapis.com/mcp/v1`) returned HTTP
  403 with Google's standard disabled-API message instructing the project owner
  to enable `tasksmcp.googleapis.com` in GCP.
- Transport notes: endpoints answer as `StatelessServer` / `ESF`, return
  `content-type: application/json`, and send **no `Mcp-Session-Id`**. Every
  request is stateless.

## S-4 — `/mcp/v1self` compared, measured 2026-12-10

Verified `/mcp/v1self` on Gmail, Calendar, and Drive:

- `gmailmcp.googleapis.com/mcp/v1self`: **25 tools** (drops 5 approval-gated
  tools), `list_labels` HTTP 200 ok.
- `calendarmcp.googleapis.com/mcp/v1self`: **8 tools** (drops `delete_event`),
  `list_calendars` HTTP 200 ok.
- `drivemcp.googleapis.com/mcp/v1self`: `search_files` HTTP 200 ok.
- `people.googleapis.com/mcp/v1self`: 404 (no `v1self` endpoint, measured S-0).

`/mcp/v1` and `/mcp/v1self` accept the same bearer token; on 2026-12-10 the
difference was the omitted approval-gated tools (and the absence of
`people/v1self`). Measured live on 2026-12-12: `create_filter` asks for
confirmation and is still served on `v1self`, so variant omission and approval
are separate rules.

## S-6 — cross-endpoint token reuse, measured 2026-12-10

Tested both token shapes:

1. **Single-scope OpenCode token (Gmail scopes only, with `resource=`):**
   Calling `calendarmcp.googleapis.com/mcp/v1` (`list_calendars`) returned
   `Request had insufficient authentication scopes.` — expected because the
   token carried Gmail scopes only.
2. **Existing multi-scope `google-services-mcp` token (no `resource=`):**
   Refreshing a standard multi-scope access token via `authManager.getClient()`
   for the same agent-flagged Desktop client — with **no RFC 8707 `resource=`
   parameter** — succeeded (HTTP 200, `isError: false`) across **all four**
   enabled endpoints (`gmailmcp`, `calendarmcp`, `drivemcp`, `people`), on both
   `/mcp/v1` and `/mcp/v1self`, and across consumer `@gmail.com` and Workspace
   accounts.

Conclusion: **one shared multi-scope token spans every Google MCP endpoint**
once the user enables each MCP API in GCP and ticks the AI-agent checkbox on
their Desktop OAuth client. Per-endpoint OAuth consent and RFC 8707
resource-bound token storage are **not** required for the local bridge.

## S-5 — Claude Code, not measured

`claude` is not installed on this machine, so the `claude mcp add` test did not
run. Not a Phase 3 gate blocker because OpenCode (`S-2`) passed without hacks.

## S-7 — approval rendering, protocol-level only

Direct calls to approval-gated Gmail tools with invalid arguments return plain
validation errors (`Invalid id value`, `At least one recipient ...`) before any
approval step. `initialize` reports `serverInfo: StatelessServer / ESF`,
`capabilities: { tools: { listChanged: false } }`, and no `Mcp-Session-Id`.

A true host-rendering test requires a valid approval-gated call (a real side
effect such as sending mail or trashing a thread), which was not run without
explicit write-test approval. The read-only bridge (`Track C`) does not call
approval-gated tools; `/mcp/v1self` is explicitly accepted as the default
variant.

**S-7 addendum, measured 2026-12-12.** `/mcp/v1` does not send
`elicitation/create` as a server-request. It returns an `InputRequiredResult`
whose `inputRequests` carry Google's wrapped `elicitRequest` enum schema. The
request needs per-request `_meta` capabilities plus `MCP-Protocol-Version:
2026-07-28`, `Mcp-Method` and `Mcp-Name` headers; without them a gated call
fails with `-32021 MissingRequiredClientCapability`. The client retries with
`requestState` and `inputResponses`. A disposable `delete_task` on
`/mcp/v1` rendered the form, accepted `ALLOW_ONCE`, deleted the task, and the
deletion was verified. `/mcp/v1self` omits `delete_task` but can still ask for
approval on reads or other tools, so it is a fallback, not a guarantee.

## Decision gate

**Verdict: GO** (recorded 2026-12-10, Phase 3 / `STORY-04`).

Binding architecture parameters for Track C (`STORY-08`, `STORY-09`) and
Track D (`STORY-15`):

- `TOKEN_MODEL`: `"shared"`
- `DEFAULT_MCP_VARIANT`: `"v1self"`

Gate criteria evaluation (all four pass):

1. **OAuth works in >= 1 host without hacks — PASS.** `S-2b`: OpenCode +
   Desktop client loopback `8801` connected on consumer `@gmail.com`;
   multi-account verified across consumer and Workspace accounts.
2. **Token model viable for a local proxy — PASS.** `S-6`: A single
   multi-scope `AuthManager` token (no `resource=`) returned HTTP 200 on
   `gmailmcp`, `calendarmcp`, `drivemcp`, and `people`. No `store.ts` schema
   change needed (`TOKEN_MODEL = "shared"`).
3. **Approvals render, or `/mcp/v1self` accepted — PASS.** `S-4` / `S-7`:
   `/mcp/v1self` verified on Gmail, Calendar, and Drive and explicitly
   accepted as `DEFAULT_MCP_VARIANT = "v1self"`; `/mcp/v1` elicitation
   (`STORY-15`) deferred to Track D.
4. **Read coverage >= 25 clean mappings — PASS.** `S-0` / `B-3`: 39+ live
   read-only tools across endpoints; 28 read tools + 5 local `account_*` tools
   mapped cleanly in `docs/research/tool-mapping.md`.

Track C (`STORY-05` through `STORY-14`) is **UNBLOCKED**.

### Deferred items (Track D / follow-up)

- `S-5`: Test `claude mcp add` once Claude Code is installed.
- `S-7`: Run one live approval-gated `/mcp/v1` call in a host before starting
  `STORY-15` (elicitation relay for write tools).

## Output keys, measured 2026-12-11

Called each list tool with the `personal` account and read the top-level keys.
This is what the adapters rely on:

- `drivemcp` `search_files`: `files`, `nextPageToken`.
- `drivemcp` `get_file_metadata`: `id`, `title`, `mimeType`, `fileSize`,
  `parentId`, `viewUrl`, timestamps.
- `drivemcp` `download_file_content`: `id`, `title`, `mimeType`, `content`.
- `gmailmcp` `get_thread`: `id`, `messages`, `messageCount`, `viewUrl`.
  Message keys include `sender`, `toRecipients`, `plaintextBody`, `htmlBody`.
- `sheetsmcp` `get_values`: `range`, `values`.
- `sheetsmcp` `get_spreadsheet`: `content`.
- `docsmcp` `read_doc`: `content`.
- `slidesmcp` `read_presentation`: `content`.
