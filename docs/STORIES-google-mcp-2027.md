# Execution Stories: Google Workspace MCP Migration (2026–2027)

Status: active backlog (Tracks A–E done; Track D shipped in `v0.1.129` and
`v0.1.130`; 2027-01-15 policy re-check due). Updated: 2026-12-20.
Parent plan: `docs/PLAN-google-mcp-2027.md`.
Evidence docs: `docs/research/google-mcp-spike.md`, `docs/research/tool-mapping.md`,
`docs/research/google-api-baseline.md`.

This backlog turns the remaining phases of `docs/PLAN-google-mcp-2027.md` into
self-contained stories sized for smaller or cheaper coding models. Each story
names exact files, interfaces, constraints, and verification commands so a
worker does not need prior chat history.

## Handoff prompt for a cheaper model

```text
Read AGENTS.md and docs/STORIES-google-mcp-2027.md. Execute STORY-XX strictly
following every worker guardrail and acceptance criterion. Do not start if
Blocked by is unmet. Run `npm run check` when done and report results without
pushing or merging.
```

## Current state (2026-12-11)

Track C complete: `--mode google-mcp` serves 27 tools on `v1self` and 28 on
`v1`, all offline-tested including a separate-process stdio smoke test. The
mapping table was corrected during implementation, and five reads were dropped
from the bridge where Google's tool answers a different question;
`docs/TOOLS.md` carries the per-tool status.

### Previously (2026-12-10)

Already completed and merged to `main`:

- **Track A (`STORY-01`) done (2026-12-10):** PR #235 (`06fe050`, published
  `v0.1.104`) and `google-workspace-admin-mcp` PR #43 (`d480ca5`, published
  `v0.1.6`) shipped Phase 1 disclosure, Phase 4 `--services` subset flag (513
  tests passing), Phase 5 B-3 tool mapping (`docs/research/tool-mapping.md`),
  and Phase 6 admin compliance posture.
- **Track B (`STORY-02`, `STORY-03`, `STORY-04`) done (2026-12-10):**
  - Phase 0 baseline (`P0-1`..`P0-4`) complete in
    `docs/research/google-api-baseline.md` (Standard tier 5,000 req/day, 14-day
    Drive ~413/day, Gmail ~20/day, 134 tools / 12 scopes, consumer `@gmail.com`
    and Workspace runtime eligibility confirmed).
  - Phase 2 spike (`S-0`..`S-8`) complete in
    `docs/research/google-mcp-spike.md`: Desktop OAuth client accepted on
    loopback `8801`; authenticated reads verified on `gmailmcp`, `calendarmcp`,
    `drivemcp`, and `people`; `/mcp/v1self` verified; **shared multi-scope
    `AuthManager` token works across all four endpoints without RFC 8707
    `resource=`**.
  - Phase 3 gate (`STORY-04`) recorded **GO** with binding parameters:
    - `TOKEN_MODEL`: `"shared"`
    - `DEFAULT_MCP_VARIANT`: `"v1self"`

Track status:

| Track | Stories | Status | Model tier |
| --- | --- | --- | --- |
| A. Ship disclosure + `--services` | STORY-01 | **Done** (`v0.1.104`, `v0.1.6`) | Cheap + human |
| B. Baseline, spike & gate | STORY-02..04 | **Done** (**GO**, 2026-12-10) | Flagship + human |
| C. Read-only bridge MVP | STORY-05..14 | **Done** (2026-12-11) | Cheap / standard |
| D. Elicitation, writes, ship | STORY-15..17, 22 | **Done** (`v0.1.129`+) | Standard / flagship |
| E. Open GitHub issues | STORY-18..21 | **Done** (`v0.1.106`..`v0.1.110`) | Cheap / standard |

Track D shipped with deviations from the story text: PR #279 made `--mode auto`
route every adapter (parity labels are documentation, confirmation prompts
relay through form elicitation and fail closed), added the 48 Google-only
proxies, and made `v1` the default MCP variant. PR #280 added the two dynamic
REST tools. `auto` is the default serve mode; `rest` remains available. Current
counts are in `docs/TOOLS.md`.

## Worker guardrails (read before every story)

Every model executing a story in `google-services-mcp` MUST follow these rules:

1. **Check the gate first.** Do not start STORY-05 or later unless STORY-04
   recorded **GO** in `docs/research/google-mcp-spike.md`.
2. **TDD order.** Write failing tests first, run `npx vitest run <file>`, watch
   them fail, implement the minimal code to pass, then run full `npm run check`.
3. **ESM and Node16 imports.** Always use `.js` extensions on relative imports
   (e.g. `../src/bridge/client.js`). Top-level tests in `test/*.test.ts` import
   from `../src/...`; nested tests in `test/bridge/*.test.ts` import from
   `../../src/...`.
4. **Installed stack.** Node >= 24, `@modelcontextprotocol/sdk` `^1.32.2`
   (already ships `client/index.js` and `client/streamableHttp.js` — add zero
   new runtime dependencies unless a story explicitly asks), `zod` `^4.6.7`,
   Vitest 5, Biome 2.6, markdownlint-cli2.
5. **Tool result helpers.** Reuse `ok()`, `text()`, and `err()` from
   `src/util/result.ts`. Do not hand-roll MCP response objects.
6. **Secret scrubber safety.** Never write raw token-shaped object literal keys
   like `access_token:`, `refresh_token:`, or `client_secret:` in source or test
   files; use computed keys (`const K = { access: "access_token" }; { [K.access]:
   "..." }`) or dot-assignment. Never print real tokens or secrets to logs.
7. **Linting.** Run `npm run check` (`tsc --noEmit`, Biome, markdownlint-cli2,
   and Vitest). Markdown lines must be <= 100 characters, headings must be
   unique, and tables must use spaces around pipes. Never run `rtk lint`.
8. **No silent publishing or pushing.** Do not push to GitHub, flip PRs out of
   draft, merge, or run `npm publish` without explicit user approval.
9. **Never assume Google's tool schemas.** Before writing any adapter in Track
   C or D, query live `tools/list` (no auth required) on the target endpoint to
   verify exact parameter names and required fields.

## Track A — Ship disclosure and `--services` (unblocked)

### STORY-01: Release disclosure and `--services` (PR #235 and PR #43)

- **Status:** Done (2026-12-10: merged and published `v0.1.104` / `v0.1.6`)
- **Tier:** Cheap model + human merge approval
- **Blocked by:** None (both PRs are green on CI as of 2026-12-09)
- **Repos:** `singlebarrellabs/google-services-mcp` (PR #235, branch
  `mcp-2027-plan`), `singlebarrellabs/google-workspace-admin-mcp` (PR #43,
  branch `policy-2027`)

Goal: Ship the 2026–2027 Workspace API disclosure and `--services` filter now so
users receive the compliance notice ahead of 2027-02-01 without waiting on the
bridge.

Steps:

1. In `google-services-mcp-mcp-2027`, run `npm run check && npm run build`.
2. In `google-workspace-admin-mcp-policy-2027`, run `npm run lint`.
3. Ask the user for approval to mark PR #235 and PR #43 ready for review.
4. Once PR #235 is marked ready, wait for the CI `prerelease` job to publish
   the `beta` dist-tag, then smoke-test:
   - `npx -y google-services-mcp@beta --version`
   - Stdio `initialize` + `tools/list` with `serve --services gmail,calendar`
     confirming 41 tools.
5. Ask the user for approval to merge PR #235 and PR #43.
6. After merge, verify GitHub Actions `publish` succeeded and the GitHub
   release notes mention the 2027-02-01 compliance date.

Acceptance criteria:

- Both PRs merged cleanly on user approval; `latest` on npm includes
  `--services` and the updated `README.md`.
- Only one patch release published per repo (Phase 1 and Phase 4 batched).

## Track B — Baseline, spike completion, and decision gate

### STORY-02: Complete Phase 0 baseline (`docs/research/google-api-baseline.md`)

- **Status:** Done (2026-12-10: P0-1..P0-4 all verified and recorded)
- **Tier:** Cheap model (update P0-4 line once STORY-03 finishes)
- **Blocked by:** STORY-03 (for P0-4 only)
- **Files to touch:**
  - Update `docs/research/google-api-baseline.md` (P0-4 section)
  - Update Phase 0 P0-4 in `docs/PLAN-google-mcp-2027.md`

Goal: Record verified baseline tool counts, scopes, daily API usage, and tier
status for `opencode-mcp-498623`.

Steps:

1. **P0-3 (local, deterministic):** Count registered tools per domain in
   `src/tools/index.ts` and list `DEFAULT_SCOPES` in `src/auth/config.ts`.
   Verify totals match `PLAN-google-mcp-2027.md` (134 total: Gmail 29, Drive
   15, Calendar 12, Sheets 13, Slides 11, Forms 10, Tasks 9, Docs 9, Contacts
   6, account 5, YouTube 15). Note any drift.
2. **P0-1 & P0-2 (GCP Console, `personal` Chrome profile):** Open the APIs &
   Services dashboard and Workspace API quotas for `opencode-mcp-498623`.
   Record 7-day / daily request counts per enabled Workspace product and
   confirm Standard tier (not Scaled). Confirm `double-backup-438` remains out
   of scope (deleted 2026-11-28).
3. **P0-4:** Record whether consumer `@gmail.com` works with Google MCP
   (linked to STORY-03 result on a consumer `@gmail.com` account).
4. Write a concise one-page summary to `docs/research/google-api-baseline.md`.

Acceptance criteria:

- `docs/research/google-api-baseline.md` exists, passes `markdownlint-cli2`,
  contains no secrets, and records verified numbers for P0-1 through P0-4.
- `docs/PLAN-google-mcp-2027.md` Phase 0 items updated with measured dates.

### STORY-03: Finish Google MCP OAuth, host, and elicitation spike (S-2 to S-8)

- **Status:** Done (2026-12-10: S-2b, S-3, S-4, S-6, S-8 verified; S-5 skipped
  and live S-7 write approval deferred to Track D)
- **Tier:** Flagship agent + 1 human browser consent click
- **Blocked by:** None (agent flag already ticked on `opencode-mcp` on
  2026-11-29, so Google's propagation window has passed)
- **Files to touch:**
  - Update `docs/research/google-mcp-spike.md`
  - Update Phase 2 items in `docs/PLAN-google-mcp-2027.md`

Goal: Finish all open spike questions (S-2 through S-8) so STORY-04 can make an
evidence-based GO/NO-GO call.

Steps:

1. **Fresh S-2 consent:** Prepare `/tmp/gmcp-spike/opencode.jsonc` with literal
   `client_id` from `~/.google-services-mcp/config.json`, `client_secret` via
   env var `GMCP_CLIENT_SECRET`, and a free loopback `callback_port` (avoid
   8801 if `opencode serve --service` already holds it, or use the running
   service cleanly). Start `opencode mcp auth gmail-mcp`, open the authorize
   URL in the `personal` Chrome profile, and hand off to the user to complete
   consent for a consumer `@gmail.com` account. Confirm Desktop client
   acceptance and consumer `@gmail.com` eligibility (closes P0-4).
2. **S-3 (`/mcp/v1` read call):** In OpenCode, list tools on `gmail-mcp`
   (`/mcp/v1`) and execute one read-only tool (e.g. `list_labels` or
   `search_threads` with `maxResults: 1`). Record redacted request/response.
3. **S-4 (`/mcp/v1self` comparison):** Connect `gmailmcp` and `calendarmcp` on
   `/mcp/v1self`. Run one read tool on each. Confirm live tool counts and
   behavior differences vs `/mcp/v1`.
4. **S-5 (Claude Code):** Test `claude mcp add --transport http --client-id
   <id> --callback-port <port> gmail-mcp https://gmailmcp.googleapis.com/mcp/v1`
   and authenticate. Record pass/fail and any quirks.
5. **S-6 (Cross-endpoint token reuse):** Using the access token minted for
   `gmailmcp`, call `calendarmcp` (`list_calendars`) directly with
   `Authorization: Bearer <token>`. Record HTTP status and error/result to
   settle whether one token spans endpoints or RFC 8707 resource binding
   requires per-endpoint tokens.
6. **S-7 (Elicitation check):** Call one approval-gated tool on `/mcp/v1`
   (e.g. Gmail `send_message` to self, or Calendar `delete_event` on a test
   event created for the test) in OpenCode and (if S-5 passed) Claude Code.
   Record whether the approval form renders, accepts/declines cleanly, or fails.
7. **S-8 (Write up):** Record every command, redacted output, and pass/fail
   verdict in `docs/research/google-mcp-spike.md`. Clean up `/tmp/gmcp-spike`
   scratch tokens when done.

Stop conditions (record failure and stop; do not invent workarounds):

- Neither host accepts a pre-registered client without DCR.
- Google rejects Desktop-app clients for MCP and requires a non-loopback Web
  redirect.
- Per-endpoint auth makes a local bridge unusable.

Acceptance criteria:

- Every item S-2 through S-8 has a recorded pass/fail and evidence in
  `docs/research/google-mcp-spike.md`.
- Zero tokens, client secrets, or personal mail content appear in the repo.
- `markdownlint-cli2` passes with 0 issues.

### STORY-04: Record Phase 3 decision gate and freeze bridge architecture

- **Status:** Done (2026-12-10: **GO**; `TOKEN_MODEL = "shared"`,
  `DEFAULT_MCP_VARIANT = "v1self"`)
- **Tier:** Flagship agent + human confirmation
- **Blocked by:** STORY-03
- **Files to touch:**
  - Update `docs/research/google-mcp-spike.md` (add `## Decision gate` section)
  - Update `docs/PLAN-google-mcp-2027.md` (Phase 3 outcome)

Goal: Evaluate the four gate criteria from `docs/PLAN-google-mcp-2027.md` and
lock the two design decisions required by Track C stories.

Steps:

1. Score all four gate criteria from `docs/PLAN-google-mcp-2027.md`:
   - OAuth works in >= 1 host without hacks (S-2 or S-5).
   - Token model is viable for a local proxy (S-6).
   - Approvals render, or `/mcp/v1self` is explicitly accepted (S-7).
   - Read coverage >= 25 clean mappings (already 39 live read-only tools).
2. Write an explicit **GO** or **NO-GO** verdict with reasons in
   `docs/research/google-mcp-spike.md`.
3. If **GO**, record two binding architecture parameters at the top of the
   decision section so STORY-08, STORY-09, and STORY-15 can execute without
   guessing:
   - `TOKEN_MODEL`: `"shared"` or `"per-endpoint-resource"` (from S-6).
   - `DEFAULT_MCP_VARIANT`: `"v1"` or `"v1self"` (from S-7).
4. If **NO-GO**, close Track C and Track D in `docs/PLAN-google-mcp-2027.md`
   and stop.

Acceptance criteria:

- Clear **GO** or **NO-GO** recorded with evidence and date.
- User has confirmed the decision before any Track C code is written.

## Track C — Read-only bridge MVP (GATED on STORY-04 = GO)

Every story in Track C is designed to be implemented independently by a cheaper
model using TDD, without live Google credentials.

### STORY-05: Local mock Google MCP server test harness

- **Tier:** Cheap model
- **Blocked by:** STORY-04 = GO
- **Files to touch:**
  - Create `test/helpers/mock-google-mcp.ts`
  - Create `test/bridge/mock-google-mcp.test.ts`

Goal: Provide a fast, in-process Streamable HTTP MCP test server that mimics
Google's MCP endpoints so all bridge tests run offline in CI.

Design spec:

- Export `startMockGoogleMcp(options)` listening on `http://127.0.0.1:0` (OS
  ephemeral port) returning `{ url, calls, close }`.
- Use `@modelcontextprotocol/sdk/server/mcp.js` and
  `@modelcontextprotocol/sdk/server/streamableHttp.js` in **stateless mode**
  (`sessionIdGenerator: undefined`, matching Google's live `StatelessServer` /
  `ESF` which emits no `Mcp-Session-Id`) so `StreamableHTTPClientTransport`
  talks to it over real loopback HTTP.
- Options to support:
  - `expectedToken?: string` — if set and `Authorization: Bearer <token>` does
    not match, return HTTP `401` with `www-authenticate: Bearer
    resource_metadata="<url>/.well-known/oauth-protected-resource"`.
  - `tools: Array<{ name, description?, inputSchema?, handler }>` — registered
    tools; every call is pushed to `calls` with `{ name, args, authHeader }`.
  - `forceHttpStatus?: number` — simulate `403`, `429`, `500`, `503`.
  - `delayMs?: number` — simulate slow responses for timeout tests.
- Always call `close()` in `afterEach` so Vitest exits cleanly without open
  handles.

Acceptance criteria:

- Self-test in `test/bridge/mock-google-mcp.test.ts` proves: valid bearer token
  succeeds on `tools/list` and `tools/call`; wrong token returns `401` with
  `www-authenticate`; `close()` leaves no hanging sockets.
- `npm run check` passes.

### STORY-06: Google MCP endpoint registry and error normalizer

- **Tier:** Cheap model
- **Blocked by:** STORY-04 = GO
- **Files to touch:**
  - Create `src/bridge/endpoints.ts`
  - Create `src/bridge/errors.ts`
  - Create `test/bridge/endpoints.test.ts`
  - Create `test/bridge/errors.test.ts`

Goal: Centralize Google MCP endpoint URLs and map upstream MCP/HTTP failures
into clear, actionable errors matching `src/util/result.ts`.

Design spec:

- `src/bridge/endpoints.ts`:
  - `export type McpVariant = "v1" | "v1self";`
  - `export type BridgeDomain = "gmail" | "drive" | "calendar" | "sheets" |
    "slides" | "docs" | "tasks" | "contacts";`
  - Map each `BridgeDomain` to its Google host:
    `gmail` -> `gmailmcp.googleapis.com`,
    `drive` -> `drivemcp.googleapis.com`,
    `calendar` -> `calendarmcp.googleapis.com`,
    `sheets` -> `sheetsmcp.googleapis.com`,
    `slides` -> `slidesmcp.googleapis.com`,
    `docs` -> `docsmcp.googleapis.com`,
    `tasks` -> `tasksmcp.googleapis.com`,
    `contacts` -> `people.googleapis.com`.
  - `getEndpointUrl(domain: BridgeDomain, variant: McpVariant): string`:
    returns `https://<host>/mcp/<variant>`. Throw a clear error if
    `domain === "contacts" && variant === "v1self"` (measured 404 in S-0).
  - Support an optional test override map (`endpointOverrides?: Partial<Record<
    BridgeDomain, string>>`) and read `GOOGLE_MCP_ENDPOINT_OVERRIDES` (JSON
    object mapping `BridgeDomain` to URL) when present, so unit tests and
    STORY-14's stdio smoke test share one override mechanism.
- `src/bridge/errors.ts`:
  - `formatBridgeError(domain: BridgeDomain, error: unknown): string`:
    normalize HTTP `401` (expired/invalid token or missing AI-agent client
    flag), HTTP `403` (API not enabled or admin policy blocked), HTTP `429`
    (Google MCP daily/minute quota exceeded — mention per-product project
    quota), timeout errors, and MCP JSON-RPC / `isError: true` payloads into a
    single concise message without leaking bearer tokens.
  - `toToolError(domain: BridgeDomain, error: unknown)` delegates to `err()` in
    `src/util/result.ts`.

Acceptance criteria:

- Unit tests cover all 8 domains, `v1` vs `v1self` (including `contacts` +
  `v1self` throwing), override URLs, and all error categories (401, 403, 429,
  timeout, JSON-RPC error, token redaction).
- `npm run check` passes.

### STORY-07: Streamable HTTP Google MCP client and session pool

- **Tier:** Cheap model
- **Blocked by:** STORY-05, STORY-06
- **Files to touch:**
  - Create `src/bridge/client.ts`
  - Create `test/bridge/client.test.ts`

Goal: Build a thin, reusable Streamable HTTP MCP client wrapper around the
already installed `@modelcontextprotocol/sdk` client classes.

Design spec:

- Imports: `Client` from `@modelcontextprotocol/sdk/client/index.js`,
  `StreamableHTTPClientTransport` from
  `@modelcontextprotocol/sdk/client/streamableHttp.js`.
- `GoogleMcpClient`:
  - Constructed with `{ url, accessToken, timeoutMs? }`.
  - Connects via `StreamableHTTPClientTransport(new URL(url), { requestInit: {
    headers: { Authorization: "Bearer " + accessToken } } })`.
  - Methods: `connect()`, `listTools()`, `callTool(name, args)`, `close()`.
  - If an upstream tool returns `{ isError: true, content }`, throw a typed
    `BridgeToolError` containing the upstream text so callers normalize it via
    STORY-06.
- `BridgeClientPool`:
  - Caches connected clients keyed by `${accountName}::${endpointUrl}` and
    recreates the client if the bearer token changes (e.g. after refresh) or if
    a call throws an auth/transport error (single retry on 401 after forcing
    token refresh).
  - Exposes `closeAll(): Promise<void>` for process shutdown.

Acceptance criteria:

- All tests run against `startMockGoogleMcp()` from STORY-05 (zero live
  network).
- Tests verify: `listTools()`, `callTool()`, bearer header sent, 401 triggers
  one refresh+retry, timeout rejects cleanly, `closeAll()` closes pooled
  connections.
- `npm run check` passes.

### STORY-08: Bridge auth integration (`getAccessToken` and token storage)

- **Tier:** Standard model (touches `src/auth/*`; follow secret scrubber rules)
- **Blocked by:** STORY-04 = GO (reads `TOKEN_MODEL` from decision gate)
- **Files to touch:**
  - Edit `src/auth/manager.ts` (`TOKEN_MODEL === "shared"` from STORY-04;
    `src/auth/oauth.ts` and `src/auth/store.ts` need no changes)
  - Edit/add tests in `test/auth/manager.test.ts`

Goal: Expose `authManager.getAccessToken(accountName?, resourceUrl?)` for the
bridge without breaking any existing REST `getClient()` behavior or existing
account files in `~/.google-services-mcp/accounts/*.json`.

Design spec:

- If `TOKEN_MODEL === "shared"` (from STORY-04):
  - Add `async getAccessToken(name?: string, options?: { forceRefresh?: boolean
    }): Promise<string>` on `AuthManager` that resolves the account, validates
    `account.clientId`, refreshes via `refreshAccessToken()` if within 60s of
    expiry or `forceRefresh` is true, persists updated account, and returns
    `account.accessToken`.
  - Refactor `getClient()` internally to avoid duplicating refresh logic.
- If `TOKEN_MODEL === "per-endpoint-resource"` (from STORY-04):
  - Extend `StoredAccount` in `src/auth/store.ts` with an optional
    `endpointTokens?: Record<string, { accessToken: string; refreshToken?:
    string; expiryDate?: number }>`. Keep `isStoredAccount()` backward
    compatible with existing files that omit `endpointTokens`.
  - Support optional `resource?: string` in `buildAuthUrl`, `exchangeCode`, and
    `refreshAccessToken` in `src/auth/oauth.ts`.
  - Add `getAccessToken(name?: string, resourceUrl?: string, options?: {
    forceRefresh?: boolean })` on `AuthManager` that refreshes or reports a
    clear re-auth hint when an endpoint token is missing.
- Never log tokens. Use computed keys in test fixtures per `AGENTS.md`.

Acceptance criteria:

- Existing auth tests pass unmodified.
- New tests cover: fresh token returned without network, near-expiry triggers
  refresh and persists, `forceRefresh: true` refreshes even if unexpired,
  mismatched `clientId` throws, missing refresh token throws, and backward
  compatibility with legacy account JSON files.
- `npm run check` passes.

### STORY-09: CLI and server mode plumbing (`--mode` and `--mcp-variant`)

- **Tier:** Cheap model
- **Blocked by:** STORY-04 = GO, STORY-06
- **Files to touch:**
  - Create `src/mode.ts`
  - Edit `src/main.ts`, `src/server.ts`, `src/cli.ts`
  - Create `test/mode.test.ts`, update `test/cli.test.ts`

Goal: Add `--mode rest|google-mcp` (default `rest`) and `--mcp-variant
v1|v1self` (default from STORY-04) to `serve`, composing cleanly with
`--services`.

Design spec:

- `src/mode.ts`:
  - `export const VALID_MODES = ["rest", "google-mcp"] as const;`
  - `export type ServerMode = (typeof VALID_MODES)[number];`
  - `export const VALID_MCP_VARIANTS = ["v1", "v1self"] as const;`
  - `parseMode(raw: string): ServerMode` and `parseMcpVariant(raw: string):
    McpVariant` — case-insensitive, trim whitespace, throw descriptive error
    listing valid values on unknown input (mirrors `src/tool-filter.ts`).
  - Reject `--mcp-variant` with a clear error when `--mode` is `rest` so users
    never assume `v1self` changed REST behavior.
- `src/main.ts`:
  - Extract a pure `parseServeArgs(args: string[])` helper (unit-testable)
    handling `--services`, `--mode`, and `--mcp-variant` in any order, exiting
    1 on unknown flags or missing values.
  - Pass `{ services, mode, mcpVariant }` to `createServer(...)`.
  - On `SIGINT` / `SIGTERM`, call cleanup if a bridge pool was created.
- `src/cli.ts`: update `HELP` text with `--mode` and `--mcp-variant`.
- No persistence in `config.json` (same rationale as F-3 for `--services`).

Acceptance criteria:

- Omitting `--mode` behaves identically to `rest` (all 134 tools registered).
- Unknown `--mode` or `--mcp-variant` exits 1 and lists valid choices.
- `--mode google-mcp --services gmail,calendar` parses both flags cleanly.
- `npm run check` passes.

### STORY-10: Read-only bridge adapter framework and dispatch gate

- **Tier:** Standard model
- **Blocked by:** STORY-07, STORY-08, STORY-09
- **Files to touch:**
  - Create `src/bridge/adapter.ts`
  - Create `src/bridge/registry.ts`
  - Edit `src/tools/index.ts`, `src/server.ts`
  - Create `test/bridge/registry.test.ts`

Goal: Wire `registerTools()` so `--mode google-mcp` routes registered read-only
tools through bridge adapters instead of REST, while keeping `--mode rest` 100%
untouched.

Design spec:

- `src/bridge/adapter.ts` defines `BridgedToolAdapter`:

```ts
export interface BridgedToolAdapter {
  localName: string;
  domain: BridgeDomain;
  googleTool: string | ((args: Record<string, unknown>) => string);
  readOnly: true;
  mapArgs: (args: Record<string, unknown>) => Record<string, unknown>;
  mapResult?: (
    raw: unknown,
    args: Record<string, unknown>,
  ) => unknown | Promise<unknown>;
}
```

- Helper `executeBridgedTool(adapter, args, deps)` resolves `account` from
  `args`, fetches a token via `getAccessToken`, calls the upstream tool via
  `BridgeClientPool`, normalizes upstream text/JSON content via `mapResult`
  (default: parse JSON if valid else return text), wraps in `ok()`, and maps
  any error via `toToolError(adapter.domain, error)`.
- `src/bridge/registry.ts` holds `Map<string, BridgedToolAdapter>` populated by
  per-domain registration modules (STORY-11, STORY-12, STORY-13) and exports
  `getBridgedAdapter(localName)` and `listBridgedToolNames()`.
- `src/tools/index.ts`:
  - Update signature to `registerTools(server, options?: { services?:
    ReadonlySet<ServiceName>; mode?: ServerMode; mcpVariant?: McpVariant;
    bridgePool?: BridgeClientPool })` while preserving backward compatibility
    with existing tests that pass `(server, servicesSet)` or `(server)`.
  - Behavior when `mode === "google-mcp"`:
    - `google_account_*` tools always register and run locally (never proxied).
    - Skip all unbridged non-account tools by default in `google-mcp` mode so
      an agent running `--mode google-mcp` cannot accidentally hit REST
      Workspace APIs.
    - Any tool present in `bridgeRegistry` (and allowed by `services` and
      supported by `mcpVariant`) registers with its existing Zod `inputSchema`,
      and its handler delegates to `executeBridgedTool(...)` instead of
      `withClient(...)`.
    - Any tool NOT in `bridgeRegistry` (writes, REST-only gaps, Forms, YouTube)
      is NOT registered in `google-mcp` mode. Never silently fall back to REST.

Acceptance criteria:

- Existing 513 tests (all `mode === "rest"`) continue to pass with zero
  changes.
- In `google-mcp` mode: `account_*` tools register locally; a registered mock
  adapter routes to `startMockGoogleMcp()`; unbridged tools do not register;
  `--services` further narrows the bridged set.
- `npm run check` passes.

### STORY-11: Bridge read-only adapters — Gmail and Calendar

- **Tier:** Cheap model
- **Blocked by:** STORY-10
- **Files to touch:**
  - Create `src/bridge/adapters/gmail-read.ts`
  - Create `src/bridge/adapters/calendar-read.ts`
  - Edit `src/bridge/registry.ts` (register both modules)
  - Create `test/bridge/gmail-read.test.ts`
  - Create `test/bridge/calendar-read.test.ts`

Goal: Implement and test all read-only Gmail and Calendar adapters mapped in
`docs/research/tool-mapping.md`.

Pre-step (mandatory): Before coding, run live `tools/list` (no auth needed)
against `https://gmailmcp.googleapis.com/mcp/v1` and
`https://calendarmcp.googleapis.com/mcp/v1` and verify exact upstream tool
names and input property names.

Tools to implement (12 tools):

- Gmail (8):
  - `google_gmail_list` -> `search_threads`
  - `google_gmail_get` -> `get_message`
  - `google_gmail_threads_list` -> `search_threads`
  - `google_gmail_threads_get` -> `get_thread`
  - `google_gmail_drafts_list` -> `list_drafts`
  - `google_gmail_drafts_get` -> `get_draft`
  - `google_gmail_labels_list` -> `list_labels`
  - `google_gmail_filters_list` -> `list_filters`
- Calendar (4):
  - `google_calendar_list_calendars` -> `list_calendars`
  - `google_calendar_list_events` -> `list_events`
  - `google_calendar_get_event` -> `get_event`
  - `google_calendar_free_busy` -> `suggest_time` (composite — document any
    parameter mismatch clearly in comments and tests)

Acceptance criteria:

- Each of the 12 tools has unit tests for `mapArgs` / `mapResult` plus at least
  one end-to-end call through `createServer({ mode: "google-mcp" })` against
  `startMockGoogleMcp()`.
- Non-read Gmail/Calendar tools (`send`, `reply`, `delete_event`, attachments,
  vacation, send-as, calendar CRUD) remain unregistered in `google-mcp` mode.
- `npm run check` passes.

### STORY-12: Bridge read-only adapters — Drive, Docs, Sheets, and Slides

- **Tier:** Cheap model
- **Blocked by:** STORY-10
- **Files to touch:**
  - Create `src/bridge/adapters/drive-read.ts`
  - Create `src/bridge/adapters/docs-read.ts`
  - Create `src/bridge/adapters/sheets-read.ts`
  - Create `src/bridge/adapters/slides-read.ts`
  - Edit `src/bridge/registry.ts`
  - Create `test/bridge/workspace-docs-read.test.ts` (or one test file per
    domain)

Goal: Implement and test all read-only Drive, Docs, Sheets, and Slides adapters
mapped in `docs/research/tool-mapping.md`.

Pre-step (mandatory): Run unauthenticated `tools/list` on `drivemcp`, `docsmcp`,
`sheetsmcp`, and `slidesmcp` to confirm exact upstream parameter names before
coding.

Tools to implement (11 tools):

- Drive (5):
  - `google_drive_list` -> `search_files` (or `list_recent_files` when no query
    is passed)
  - `google_drive_get` -> `get_file_metadata`
  - `google_drive_download` -> `download_file_content` (preserve `saveToPath`
    file-writing convention from `AGENTS.md` when `saveToPath` is supplied)
  - `google_drive_list_permissions` -> `get_file_permissions`
  - `google_drive_export` -> `read_file_content` (composite; honor `saveToPath`)
- Docs (2):
  - `google_docs_read` -> `read_doc`
  - `google_docs_get` -> `read_doc`
- Sheets (2):
  - `google_sheets_get` -> `get_spreadsheet`
  - `google_sheets_read` -> `get_values`
- Slides (2):
  - `google_slides_get` -> `read_presentation`
  - `google_slides_get_page` -> `read_slide_page`

Acceptance criteria:

- All 11 tools tested for argument mapping, result shape, error propagation,
  and `saveToPath` (written into a temp dir, cleaned up in `afterEach`).
- Drive write/gap tools (`share`, `delete_permission`, `restore`, `delete`) are
  not registered in `google-mcp` mode.
- `npm run check` passes.

### STORY-13: Bridge read-only adapters — Tasks and Contacts

- **Tier:** Cheap model
- **Blocked by:** STORY-10
- **Files to touch:**
  - Create `src/bridge/adapters/tasks-read.ts`
  - Create `src/bridge/adapters/contacts-read.ts`
  - Edit `src/bridge/registry.ts`
  - Create `test/bridge/tasks-contacts-read.test.ts`

Goal: Complete the read-only bridge pass with Tasks and Contacts adapters.

Pre-step (mandatory): Run unauthenticated `tools/list` on `tasksmcp` and
`people.googleapis.com/mcp/v1` to verify exact parameter names.

Tools to implement (5 tools):

- Tasks (2):
  - `google_tasks_list_lists` -> `list_task_lists`
  - `google_tasks_list` -> `list_tasks`
- Contacts (3):
  - `google_contacts_search` -> `search_contacts`
  - `google_contacts_get` -> `search_contacts` (composite)
  - `google_contacts_list` -> `search_contacts` (composite)

Contacts + `/mcp/v1self` rule: In S-0, `people.googleapis.com/mcp/v1self`
returned `404`. When `--mcp-variant v1self` is active, omit Contacts tools (do
not fail server startup) and note this in the bridge docs (STORY-14).

Acceptance criteria:

- All 5 tools tested against `startMockGoogleMcp()`.
- Test explicitly confirms Contacts tools register under `v1` and are omitted
  under `v1self` without crashing startup.
- Total read-only bridged Workspace tools = 28 local tools across 8 domains:
  - Under default `--mode google-mcp` (`DEFAULT_MCP_VARIANT = "v1self"`): 25
    bridged tools (Contacts omitted) + 5 local `account_*` tools = **30 tools**.
  - Under `--mode google-mcp --mcp-variant v1`: 28 bridged tools + 5 local
    `account_*` tools = **33 tools**.
- `npm run check` passes.

### STORY-14: Bridge docs, user-facing mapping table, and stdio smoke test

- **Tier:** Cheap model
- **Blocked by:** STORY-11, STORY-12, STORY-13
- **Files to touch:**
  - Edit `README.md`
  - Edit `docs/TOOLS.md` (or create `docs/GOOGLE-MCP-BRIDGE.md` and link it
    from `README.md`)
  - Create `test/bridge/stdio-smoke.test.ts`
  - Update `docs/PLAN-google-mcp-2027.md` Phase 5 items B-1 through B-10

Goal: Document `--mode google-mcp` honestly for end users and prove end-to-end
stdio operation before releasing the read-only bridge.

Steps:

1. Update `README.md`:
   - Add `--mode google-mcp` usage (CLI and OpenCode/Claude Desktop examples).
   - Document required GCP Console step: tick *Use this client for an
     AI-powered agent* on the OAuth client and enable each product's MCP API.
   - Add warning about 7-day refresh-token expiry for External apps in Testing
     status.
   - Add quota note (B-8): bridge calls bill against the user's GCP project per
     product (e.g. 5,000 requests/day/project observed on Gmail MCP).
   - Explicitly list what the read-only bridge does NOT include (B-9): writes
     and send, attachments, sharing, permanent delete, Forms, YouTube, admin.
2. Publish the tool-by-tool status table (B-10) in `docs/TOOLS.md` showing
   every tool's status: `bridged-read`, `planned-write`, `rest-only`, `local`.
3. Add `test/bridge/stdio-smoke.test.ts` spawning the built `dist/main.js`
   (or `tsx`) over stdio with `--mode google-mcp` pointing at
   `startMockGoogleMcp()` via `GOOGLE_MCP_ENDPOINT_OVERRIDES` (from STORY-06),
   verifying `initialize`, `tools/list` count (30 for `v1self`, 33 for `v1`),
   and one `tools/call`.

Acceptance criteria:

- `npm run check && npm run build` green (zero Biome, TypeScript, Vitest, or
  markdownlint issues).
- Manual live smoke test (human or flagship) passes one read call against
  `gmailmcp` and `calendarmcp` using the user's real `personal` account.

## Track D — Elicitation relay, write pass, routing, and final release (second pass)

Do not start Track D until Track C has been reviewed and merged (D3: read-only
ships first).

### STORY-15: Elicitation relay for `/mcp/v1` approval-gated tools

- **Tier:** Flagship / standard model
- **Blocked by:** STORY-14 merged. A host that advertises elicitation is now
  available: opencode 2.5.1 carries the `elicitation/create` schemas. The live
  call below still has to confirm it end to end.
- **Files to touch:**
  - Edit `src/bridge/client.ts`
  - Edit `src/server.ts` / `src/bridge/adapter.ts`
  - Edit `test/helpers/mock-google-mcp.ts`
  - Create `test/bridge/elicitation.test.ts`

Goal: Relay upstream `elicitation/create` requests (`ElicitRequestSchema` from
`@modelcontextprotocol/sdk/types.js`) from Google's MCP server to the downstream
host (`server.server.elicitInput(...)`) and return the user's decision upstream.

Design spec:

- Google's stateless endpoint does not send `elicitation/create` as a
  server-request. It returns an `InputRequiredResult` in the tool result
  (`resultType: input_required`; the legacy endpoint wraps the same payload in
  `content[0].text`). Every request carries `_meta` with the protocol version
  and client capabilities, plus `MCP-Protocol-Version`, `Mcp-Method` and
  `Mcp-Name` headers. The retry sends `requestState` and `inputResponses` as
  top-level `params` fields.
- Normalize Google's wrapped `elicitRequest` enum schema into the flat schema
  the host understands, call `server.server.elicitInput(...)`, and echo the
  decision. Keep an `ElicitRequestSchema` handler for a server that sends the
  legacy server-request form.
- Check downstream client capabilities first: if the downstream host does not
  advertise `elicitation`, fail immediately with an actionable error telling
  the user to pass `--mode rest` (never hang waiting for a prompt the host
  cannot show). `--mcp-variant v1self` is not the answer: docs, sheets and
  slides reads exist there and can still ask for confirmation.
- Forward accept, decline, and cancel responses verbatim upstream.

Acceptance criteria:

- Mock server test triggers `elicitation/create` mid-tool-call; tests verify
  accept, decline, cancel, and unsupported-host fast-fail.
- Live: one approval-gated read through opencode shows the prompt and returns
  the decision the user made.
- `npm run check` passes.

Implementation: the relay and its seven mock tests landed 2026-12-12. The
stateful-mock case covers the legacy server-request form; the three newer tests
cover Google's stateless `InputRequiredResult` retry. Live reads probed so far
(Docs read, Drive export, Drive `read_file_content`, Sheets read) did not ask
for elicitation, and a `delete_task` with a nonexistent id returned a not-found
tool error before any confirmation step.

The live prompt was then proved with a disposable task: create through the
bridged `create_task`, delete through `google_tasks_delete`, accept the form in
a host that advertises form elicitation, and verify through `list_tasks`. The
prompt rendered, the retry deleted the task, and cleanup was verified. OpenCode
itself was not driven interactively; the host used the same form-elicitation
protocol.

### STORY-16: Bridge write adapters (direct and `batchUpdate` composites)

- **Tier:** Cheap model (split into one PR/commit per domain batch)
- **Blocked by:** STORY-14 merged (and STORY-15 for approval-gated tools)
- **Files to touch:**
  - Create `src/bridge/adapters/gmail-write.ts`
  - Create `src/bridge/adapters/calendar-write.ts`
  - Create `src/bridge/adapters/drive-write.ts`
  - Create `src/bridge/adapters/tasks-write.ts`
  - Create `src/bridge/adapters/workspace-batch-write.ts` (Sheets, Docs, Slides)
  - Update `src/bridge/adapter.ts` (`readOnly: boolean`, `v1Only?: boolean`)
    and `src/bridge/registry.ts`
  - Corresponding tests under `test/bridge/*-write.test.ts`

Goal: Bridge the remaining mapped write tools from
`docs/research/tool-mapping.md` (up to 80 total bridged tools across read and
write).

Safety rules:

- Approval is per call, not an adapter property. Any bridged tool can return
  an `InputRequiredResult`; the relay handles it. Do not preflight-refuse a
  call because a tool "usually" prompts: Google's policy can allow it, and an
  unmarked read can still ask.
- Use `v1Only: true` only for tools Google omits from `/mcp/v1self` (Tasks
  delete and the three Gmail send tools). Gmail filter creation prompts on both
  variants and is not `v1Only`.
- Never silently downgrade permanent-delete tools (`google_gmail_delete`,
  `google_drive_delete`) to `trash_*` unless explicitly opted in; leave them
  out of `google-mcp` mode (D4).
- Declare `parity` for every write adapter and do not route it until the audit
  passes. A write that changes the answer silently is worse than a read.
- Re-run unauthenticated `tools/list` on every target endpoint before coding
  each batch.

Acceptance criteria:

- Each batch passes unit + mock-server tests.
- `v1` registers v1-only writes; `v1self` omits them explicitly. Tools that
  may prompt on both variants stay registered there.
- `npm run check` passes.

Implementation: the shared write path and the Tasks batch landed 2026-12-12.
The registry accepts write adapters; `v1Only` omits a tool on `v1self`;
`parity: partial` keeps every write on REST in `auto`. Four Tasks writes are
bridged (`create`, `update`, `complete`, `delete`), all partial because
upstream finds a task by id alone and splits the local `due` timestamp.
`google_tasks_delete` is the first v1-only write, and its live approval retry
is proved: create a disposable task, delete it, accept the form, verify it is
gone.

The Gmail batch landed next: drafts create/update, send/reply/draft-send (v1
only), labels create/update, filter create (prompts on both variants),
trash/untrash, and label modify. Permanent delete stays REST. The batch added
`v1Only` as the static variant rule because filter creation prompts on
`v1self` too, so approval cannot decide registration. Calendar reads and writes
landed on 2026-12-13; create_meet stays on REST because the create result
carries no Meet link. A first value-level audit ran on 2026-12-13 for the
workspace writers: `google_sheets_batch_update` passed and routes in `auto`;
the Docs and Slides batch tools matched their effects but not their full result
keys, so they stay `partial` (record:
`docs/research/write-audit-2026-12-13.md`). A Tasks audit ran on 2026-12-14:
the bridge now converts between REST and MCP task and list ids, and
`complete_task` was found to hide the task from `google_tasks_list`, so all
four Tasks writes stay `partial` (record:
`docs/research/write-audit-tasks-2026-12-14.md`). A Gmail audit ran on
2026-12-15: label create and update matched REST after visibility casing was
normalized and now route in `auto`; the other nine Gmail writes stay `partial`
for missing result keys, refused arguments, or the filter `excludeChats`
difference (record: `docs/research/write-audit-gmail-2026-12-15.md`). A
Calendar audit ran on 2026-12-16: all four Calendar writes stay `partial`.
Delete matched result and effect but notification delivery was not measured;
create and update omit default reminders from results and differ on some
attendee cases; respond differs in result values and on secondary calendars
(record: `docs/research/write-audit-calendar-2026-12-16.md`). Drive writes were
audited on 2026-12-17: `google_drive_create_folder` matched REST and routes in
`auto`; the other four stay `partial`. The adapters strip the `ouid` account id
from view links without re-encoding the rest of the query, and empty
non-native uploads and empty content replacements are refused; the error names
`--mode rest` (record: `docs/research/write-audit-drive-2026-12-17.md`). The
Docs and Slides batch tools remain partial.

A reads audit ran on 2026-12-17 on both variants (record:
`docs/research/read-audit-2026-12-17.md`). Docs get/read, Sheets read (ROWS and
COLUMNS), Slides get/get-page and Drive export matched REST key for key and
value for value and are now `exact`. They stay held from `auto` as a
precaution for the documented form-elicitation gate (no prompt appeared in the
audit), so the routed set was 3 of 23 reads and 4 of 29 writes at that point. Docs get/read lift the
first tab's body, styles and named styles from the upstream tabs envelope,
Sheets read transposes rows locally for COLUMNS, and Drive export strips the
UTF-8 byte-order mark Google prepends to text/plain exports. Gmail thread and
draft list items, thread and draft detail historyId, thread-list items and
label casing now match REST; Gmail reads stay partial for the body difference
on the audited inbox message, sender, recipient and date header formatting,
the metadata shape, the missing YELLOW_STAR label, filter field differences,
and the 50-per-page cap refusing maxResults above 50. Calendar get_event
matched an override-reminder event after mapping UTC times to the stored
offset, the link host and reminders; it
still omits default reminders and carries upstream attendee fields, and
list_calendars omits isPrimary and accessRole. Drive list requests the REST
sort order and default page size 25, matches on a query apart from extra
parents/trashed fields, and differs in item set without a query. Tasks list
ids still differ (`~default` and a flagged legacy id), and the Contacts REST
baseline returned an insufficient-scope error. Cleanup removed every throwaway
file, draft, filter, calendar, and task list; 17 cleanup actions succeeded and
no tagged Drive item remained.

The remaining bridged writes landed on 2026-12-18: the 18 granular Docs, Sheets
and Slides writers, the two Tasks list writes (`create_task_list` and
`update_task_list`, now served on both variants) and the `v1`-only Drive share
tool. The value-level audit on both variants recorded 20 exact or additive
adapters and one partial (`google_drive_share`, refused arguments); 18 of the
20 route in `auto`, while `google_sheets_delete_sheet` and
`google_sheets_delete_rows` carry `holdFromAuto` because they prompt for
approval on both variants. The routed set is 25 of 73 bridged tools: 3 of 23
reads and 22 of 50 writes. The audit also measured new upstream shapes: Docs
`update_doc` wraps replies in an `api_replies` envelope (the adapters flatten
it back and `google_docs_batch_update` stays partial for its two missing keys),
Sheets `update_spreadsheet` adds `status`, the Slides move reply is empty on
both backends (both now read the deck before and after and report the
confirmed post-move `position`, and the REST service was fixed), and
`share_file` returns no permission id (link sharing maps to the fixed
`anyoneWithLink` id; user and group shares read the permission id back with
`get_file_permissions`, returning `{id: null, warning}` when no permission
matches). The REST Drive share service now sends
`sendNotificationEmail` only for user and group permissions. No upstream tool
deletes a whole task list, so `google_tasks_delete_list` is rest-only. Record:
`docs/research/write-audit-workspace-2026-12-18.md`.

### STORY-22: Opt-in routed mode behind a parity gate

**Shipped differently (PR #279):** `auto` registers every adapter and Google-only
proxy and routes every adapter to Google MCP; parity labels are documentation
and confirmation prompts relay through form elicitation. `auto` is the default
serve mode; `rest` remains available. See `docs/PLAN-google-mcp-2027.md` D8
and `docs/TOOLS.md`.

- **Tier:** Flagship / standard model
- **Blocked by:** STORY-14 merged. The routed set grows as STORY-15 and the
  parity audit land; it does not wait for them to ship.
- **Files to touch:**
  - Edit `src/mode.ts`, `src/backend.ts`, `src/tools/index.ts`
  - Edit `src/bridge/adapters/*-read.ts` (the `parity` field)
  - Create `test/backend.test.ts`
  - Update `README.md` and `docs/TOOLS.md` with the routed set and reasons

Goal: one surface, opt-in at first. `--mode auto` registers all 134 tools and
sends a call to Google MCP only when its adapter is proved to return the same
answer as the REST tool. `rest` stays the default and `google-mcp` stays the
strict surface.

Design spec:

- Auto is a flag, not a default. The default flips only when the routed set is
  agreed; a partial set does not deliver the single mode it is meant to become.
- An adapter declares `parity`: `exact` (same keys and values), `additive`
  (same plus extra keys), or `partial` (missing or renamed key, different ids,
  a different item set or order, or a confirmation gate). Auto routes exact and
  additive only.
- Parity is established by a local audit, not by inspecting key names. The
  audit compares real REST and MCP responses for the same call: item sets,
  order, ids and values. CI cannot run it (live credentials), so it is a script
  run before an adapter's parity changes.
- No fallback: an MCP failure returns that error and never retries on REST.
- Conflicts resolve toward Google: when a new Google MCP tool covers a
  REST-only tool, it is adopted as the backend once the audit passes (D9).
- `docs/TOOLS.md` and README name the routed set and every partial reason.

Acceptance criteria:

- 134 tools in auto, same names and count as `rest`; the default stays `rest`.
- A test pins the routed list, so a parity change is a deliberate edit that
  also updates the docs.
- A test proves a partial adapter takes REST, an exact or additive one takes the
  bridge, and a bridge failure never reaches a REST handler.
- `npm run check` passes.
- Live: one routed read and one REST-served read both return data in one
  session.

### STORY-17: Pre-2027-02-01 policy re-check and bridge release

- **Tier:** Flagship agent + human approval
- **Blocked by:** Track C (for read-only release) or Track D (for full release)
- **Deadline:** Before 2027-01-15 (two weeks ahead of 2027-02-01 enforcement)

Goal: Verify nothing drifted on Google's endpoints or policy before cutting the
bridge release.

Steps:

1. Re-run unauthenticated `tools/list` on all 10 Google MCP endpoints and diff
   against `docs/research/google-mcp-spike.md` and `src/bridge/adapters/*`
   (mitigates risk K-7). Any new tool that overlaps a REST-only tool gets an
   adapter and a value-level audit before this release (D9).
2. Check Google Workspace release notes for: (a) any new MCP endpoints (Forms,
   Admin SDK), (b) tier changes, (c) changes to the 2027-02-01 deadline. Update
   "Last reviewed against Google Workspace API policy" date in both repos.
3. Open PR, verify CI green, smoke-test `@beta` via `npx -y
   google-services-mcp@beta serve --mode google-mcp`, obtain user merge
   approval, merge, and verify trusted-publishing release notes.
4. Name the routed tools and the REST-served ones, with their reasons, in both
   the release notes and `docs/TOOLS.md`.

Acceptance criteria:

- Zero unverified schema drift between live `tools/list` and shipped adapters.
- Both READMEs carry a January 2027 policy review date.
- Release live on npm `latest` before 2027-02-01.

## Track E — GitHub issues (done, independent of Track C)

Status 2026-12-11: all four shipped. `STORY-18` in `0.1.106`, `STORY-19` in
`0.1.107`, `STORY-20` in `0.1.108`, `STORY-21` in `0.1.110`; the repository has
no open issues. The stories below stay as written, so a re-run of one has the
original spec.

Every open issue in `singlebarrellabs/google-services-mcp` as of 2026-12-10
(`singlebarrellabs/google-workspace-admin-mcp` has 0 open issues). Each story
can run independently on its own branch without blocking Track C. Any story
that adds or removes a tool must update the total tool count in
`test/server.test.ts`, `test/tool-filter.test.ts`, `README.md`, `docs/TOOLS.md`,
and `docs/research/tool-mapping.md`.

### STORY-18: Add `gmail.settings.basic` to `DEFAULT_SCOPES` (Issue #242)

- **Tier:** Cheap model
- **Blocked by:** None
- **Files to touch:**
  - Edit `src/auth/config.ts`
  - Edit `test/auth/config.test.ts`
  - Edit `README.md` (note that existing accounts must re-authorize to gain
    filter create/delete)
  - Edit `docs/research/google-api-baseline.md` (update default scope count
    from 12 to 13)

Goal: Fix `google_gmail_filters_create` and `google_gmail_filters_delete`
failing with 403 on freshly authorized accounts because `DEFAULT_SCOPES` omits
`https://www.googleapis.com/auth/gmail.settings.basic`. Also ensures shared
tokens cover `gmailmcp` filter creation in Track D (`STORY-16`).

Steps:

1. Add `"https://www.googleapis.com/auth/gmail.settings.basic"` to
   `DEFAULT_SCOPES` in `src/auth/config.ts` (keep `gmail.modify`).
2. Add a test in `test/auth/config.test.ts` asserting `gmail.settings.basic` is
   in `DEFAULT_SCOPES`.
3. Add a brief re-auth note in `README.md` (existing accounts need
   `google-services-mcp add <name>` to grant the new scope) and note in PR
   description that `gmail.settings.basic` is a restricted Gmail scope (same
   verification tier as `gmail.modify`, no new verification class for BYO
   clients).

Acceptance criteria:

- `DEFAULT_SCOPES` includes `gmail.settings.basic` alongside `gmail.modify`.
- `npm run check` passes. PR references `Closes #242`.

### STORY-19: Remove dead `google_gmail_sendAs_create` tool (Issue #241)

- **Tier:** Cheap model (confirm Option 1 vs Option 3 with user before merging)
- **Blocked by:** None
- **Files to touch:**
  - Edit `src/tools/index.ts`, `src/services/gmail.ts`
  - Edit `test/services/gmail.test.ts`, `test/server.test.ts`,
    `test/tool-filter.test.ts`
  - Edit `README.md`, `docs/TOOLS.md`, `docs/research/tool-mapping.md`,
    `docs/research/google-api-baseline.md`

Goal: Resolve `google_gmail_sendAs_create`, which requires a service account
with domain-wide delegation (`gmail.settings.sharing`) and cannot succeed under
this server's user-OAuth flow.

Design spec:

- Default choice (Issue #241 Option 1): remove `google_gmail_sendAs_create`
  from `src/tools/index.ts` and `createSendAs` from `src/services/gmail.ts`
  (keep `google_gmail_sendAs_list`, which works with `gmail.modify`).
- Update tool counts in `test/server.test.ts` and `test/tool-filter.test.ts`
  (e.g. `134` -> `133` unless `STORY-21` has already landed) and update
  `README.md`, `docs/TOOLS.md`, and `docs/research/tool-mapping.md`.
- Add a regression test in `test/server.test.ts` confirming
  `google_gmail_sendAs_create` is not registered.

Acceptance criteria:

- `google_gmail_sendAs_create` is no longer advertised; `sendAs_list` still
  works and passes tests.
- `npm run check` passes. PR references `Closes #241`.

### STORY-20: Default outbound Gmail bodies to HTML (Issue #236)

- **Tier:** Cheap model
- **Blocked by:** None
- **Files to touch:**
  - Edit `src/services/gmail.ts`
  - Edit `src/tools/index.ts` (tool descriptions / `bodyType` schema)
  - Edit `test/services/gmail.test.ts`

Goal: Preserve Google Workspace HTML **Append footer** images on outbound
messages by defaulting `bodyType` to `"html"` on `google_gmail_send`,
`google_gmail_reply`, `google_gmail_drafts_create`, and
`google_gmail_drafts_update`.

Design spec:

- Add a pure helper `plainTextToHtml(body: string): string` that escapes `&`,
  `<`, `>`, `"`, `'`, converts blank lines to paragraph breaks and single
  newlines to `<br>`, and wraps in a `<div style="white-space:pre-wrap">`
  container.
- When `bodyType` is omitted: convert plain text via `plainTextToHtml()` and
  emit `Content-Type: text/html; charset="UTF-8"` (if caller passes explicit
  `bodyType: "html"`, pass HTML through unchanged as today).
- Keep explicit `bodyType: "text"` emitting `text/plain` unchanged.
- Optionally support `bodyType: "both"` emitting `multipart/alternative` with
  plain-text + HTML parts.
- Update tool parameter descriptions in `src/tools/index.ts` to document the
  new default and `bodyType: "text"` opt-out.
- Track D note: `STORY-16` Gmail write adapters must mirror this default.

Acceptance criteria:

- Tests cover: omitted `bodyType` produces escaped `text/html` preserving
  paragraphs/newlines, `<`/`>`/`&` are escaped, explicit `bodyType: "html"`
  passes HTML through, explicit `bodyType: "text"` emits `text/plain`, and
  `bodyType: "both"` (if implemented) emits valid `multipart/alternative`.
- `npm run check` passes. PR references `Closes #236`.

### STORY-21: Add `google_gmail_message_to_pdf` tool (Issue #247)

- **Tier:** Standard model (explicitly permitted to add `pdfkit` runtime dep)
- **Blocked by:** None (optional bridge follow-up after `STORY-11` so it also
  runs in `--mode google-mcp` on top of bridged `get_message`)
- **Files to touch:**
  - Edit `package.json`, `package-lock.json` (add `pdfkit` and
    `@types/pdfkit`)
  - Create `src/services/gmail-pdf.ts` (or add helper beside `gmail.ts`)
  - Edit `src/tools/index.ts` (register `google_gmail_message_to_pdf`)
  - Create `test/services/gmail-pdf.test.ts`
  - Edit `test/server.test.ts`, `test/tool-filter.test.ts`, `README.md`,
    `docs/TOOLS.md`, `docs/research/tool-mapping.md`

Goal: Render a Gmail message body to a local US Letter PDF using pure-JS
`pdfkit` (zero browser automation, zero remote fetches) for body-only receipts.

Design spec (exact contract from Issue #247):

- Tool name: `google_gmail_message_to_pdf`.
- Inputs: `id` (required message ID), `saveToPath` (required absolute path),
  `account` (optional), `overwrite` (optional boolean, default `false`),
  `force` (optional boolean, default `false`).
- Fetch message with `format: "full"`.
- If the message already has a PDF attachment and `!force`, return an `err()`
  pointing the caller to `google_gmail_get_attachment`.
- Body extraction: prefer `text/plain`; fallback to `text/html` after stripping
  `<script>`, `<style>`, `<iframe>`, `<object>`, and tags, decoding HTML
  entities, and preserving paragraph breaks. Never fetch remote resources.
- Render with `pdfkit` (US Letter, 1-inch margins):
  - Header block: From, To, Subject, Date, Message ID.
  - Verbatim extracted body text.
  - Footer: generated from Gmail message `<id>` on `<date>`; derivative text
    rendition, not the vendor's original document.
- Atomic write: write to temp file in same directory, then rename. Refuse if
  target exists and `!overwrite`. Return `{ savedTo, bytes }` (never inline
  base64).
- State in the tool description that built-in PDF fonts do not cover every
  script or emoji.

Acceptance criteria:

- Tests cover: `text/plain` message, HTML-only message (with script/style
  stripping and entity decoding), message with PDF attachment (refused by
  default, allowed with `force: true`), existing target without `overwrite`,
  atomic write result `{ savedTo, bytes }`, and valid PDF header (`%PDF-`) /
  extractable text.
- Tool count tests and `README.md` / `docs/TOOLS.md` updated.
- `npm run check && npm run build` passes. PR references `Closes #247`.
