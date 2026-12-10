# Spike: Google Workspace MCP endpoints

Started 2026-11-27, validated the same day. Status: partial. `tools/list` and
auth metadata done; host tests pending (need an agent-flagged OAuth client).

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

### What `/mcp/v1self` drops

Exactly the approval-gated tools:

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

## Still unknown (blocked on S-1)

- Whether a Desktop-app client is accepted for these endpoints, or only a Web
  client with a registered HTTPS redirect.
- Whether one token spans endpoints, or each product endpoint needs its own
  consent.
- Whether `/mcp/v1` approvals render in OpenCode and Claude Code.
- Whether consumer `@gmail.com` accounts are eligible.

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

## S-2b — live consent, measured 2026-12-10

`opencode mcp auth gmail-mcp --standalone` against a project-local config in
`/tmp/gmcp-spike` (literal `client_id` from the local config, client secret via
env, loopback port `8801`). One human click on a consumer `@gmail.com` account
completed the flow: the CLI printed **Connected to gmail-mcp** and exited 0.

Answers the two open questions S-1 unblocked:

- A **Desktop-app OAuth client is accepted** for Google's MCP endpoints, with a
  plain `http://127.0.0.1:8801/callback` loopback redirect. No web client or
  HTTPS redirect is required.
- **Consumer `@gmail.com` accounts are eligible** at runtime, not just at API
  enablement (closes P0-4).

OpenCode stored the credential in its local database, keyed `gmail-mcp`; the
value is never printed here. No secret or token entered the repository.

## S-3 — authenticated read on `/mcp/v1`, measured 2026-12-10

With the stored bearer token, a direct `tools/list` on
`https://gmailmcp.googleapis.com/mcp/v1` returned **30 tools**, matching S-0.
`tools/call` of `list_labels` returned live label data for the account, so the
token is accepted for reads.

Transport notes: the endpoint answers as `StatelessServer` / `ESF`, returns
`content-type: application/json`, and sends **no `Mcp-Session-Id`**. Every
request is independent; there is no server-initiated request channel.

## S-4 — `/mcp/v1self` compared, measured 2026-12-10 (Gmail leg)

The same Gmail token used against `https://gmailmcp.googleapis.com/mcp/v1self`
returned **25 tools** (S-0 predicted 25) and `list_labels` succeeded. So the two
Gmail paths share one audience and one token; the difference is exactly the
five approval-gated Gmail tools that `v1self` omits.

Calendar leg not yet measured: `calendarmcp` needs its own consent because the
Gmail token carries Gmail scopes only (see S-6). Attempted 2026-12-10; the
browser consent was not completed.

## S-6 — cross-endpoint token reuse, measured 2026-12-10

The Gmail token against `https://calendarmcp.googleapis.com/mcp/v1`:

- `tools/list` returns **9 tools** — but that endpoint serves `tools/list`
  without credentials, so this proves nothing about the token.
- `tools/call` of `list_calendars` returns
  `Request had insufficient authentication scopes.`

So a Gmail token cannot call Calendar. That failure is scope-based, and this
test alone cannot separate scope from RFC 8707 resource binding. The practical
answer for the bridge is the same either way: **one consent per product
endpoint**; there is no cross-product token.

## S-5 — Claude Code, not measured

`claude` is not installed on this machine, so the `claude mcp add` test did not
run. It stays open as a host-compatibility question, not a blocker: OpenCode is
the host the bridge targets first.

## S-7 — approval rendering, protocol-level only

Direct calls to approval-gated Gmail tools with invalid arguments return plain
validation errors (`Invalid id value`, `At least one recipient ...`), before any
approval step. The server advertises no elicitation capability and, on this
stateless transport, cannot issue a server-to-client `elicitation/create`.

A true rendering test needs a **valid** gated call, which is a real side effect
(send mail, trash a thread); that was not performed without owner approval. The
read-only bridge does not depend on it. `/mcp/v1self` remains the explicit
no-approval variant (25 vs 30 Gmail tools).

## Still open

- Calendar consent and the Calendar leg of S-4 (one click).
- S-5 (install Claude Code first).
- S-7 host rendering with a real gated call, before any write tools ship.
