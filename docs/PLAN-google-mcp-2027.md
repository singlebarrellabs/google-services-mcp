# Plan: Google Workspace API tiers and the MCP requirement (2026–2027)

Status: active plan. Phases 0–7 done; Phase 3 gate = **GO** (2026-12-10).
Bridge released as `v0.1.129` (2026-12-19); dynamic REST tools added in
`v0.1.130` (2026-12-20).
Owner: maintainer. Covers: `google-services-mcp`, `google-workspace-admin-mcp`.
Created: 2026-11-27. Reviewed 2026-12-18
(`docs/research/google-mcp-recheck-2026-12-18.md`); next review due in January
2027 before 2027-01-15.
Execution stories: `docs/STORIES-google-mcp-2027.md`.

## Why this exists

Google's 2026-11-24 notice and the Workspace AI Tools Addendum change what an
AI agent may do with these packages' underlying REST APIs:

| Date | Change |
| --- | --- |
| 2026-11-24 | Standard and Scaled tiers live; users' projects rate-limited by default |
| 2027-02-01 | MCP requirement enforced; agent use over REST is non-compliant |
| 2027-04-01 | Scaled billing starts; not reachable for REST agent use |

Two facts drive every decision below.

1. **The user owns the project.** Both packages ship BYO OAuth client, so the
   tier, the quota, and the compliance exposure land on the person running it.
   The maintainer's obligation is disclosure, not procurement.
2. **Google's tool tables are not stable.** An early read of the Gmail MCP
   reference listed ten tools; the same page later listed 30, matching the live
   endpoint. `tools/list` is the authority, and it is open without
   credentials, so enumeration is cheap. Never plan from a static page.

Scope surfaces (133 tools): Gmail 28, Drive 15, Calendar 12, Sheets 13, Slides
11, Forms 10, Tasks 9, Docs 9, Contacts 6, account 5, YouTube 15.

## Decisions already taken

- **D1.** Documentation first. It is the only certainly-needed work.
- **D2.** No bridge until a hands-on spike proves the OAuth path works.
- **D3.** If built, the bridge starts **read-only** (39 live read-only tools),
  then adds writes in a second pass. Not a 134-tool rewrite in one go.
- **D4.** Tools with no Google MCP equivalent keep their REST implementation
  and are documented as non-compliant for agent use: Gmail attachments, send-as,
  vacation, filter update/delete, label delete; Drive share, permission delete,
  export, untrash, permanent delete; Calendar create/update/delete calendar;
  Contacts create/update/delete; creating a document, spreadsheet or
  presentation; Forms; YouTube. They are never silently "bridged", and a bridge
  error never falls back to REST.
- **D5.** YouTube is out of scope: not a Workspace API, outside the Addendum.
- **D6.** Admin plane gets documentation only. No code while no Google MCP
  covers those surfaces.
- **D7.** No pricing, packaging, or customer analysis. MIT, no revenue.
- **D8.** The end state is one mode. Every tool backed by a Google MCP adapter
  or raw proxy routes to Google MCP when the selected variant serves it; tools
  with no Google MCP equivalent stay on REST. Parity labels (`exact`,
  `additive`, `partial`) document differences and refusals and do not gate
  routing; every adapter still passes a live value-level audit (item sets,
  order, ids, values), never a key-name check. Confirmation prompts relay
  through MCP form elicitation, and a client that cannot render a prompt gets
  an error naming `--mode rest` instead of a silent fallback. `--mode auto`
  ships as an opt-in flag (`STORY-22`); `rest` stays the default until the
  routed set is agreed, because a partial set does not deliver the single mode
  it is meant to become.
- **D9.** Google's surface wins conflicts. When a new Google MCP tool covers a
  function we serve only over REST, it becomes the preferred backend: add an
  adapter, run the value-level audit, and route it in `auto`. REST remains only
  for arguments or data the MCP tool cannot reproduce. A conflicting Google
  tool replaces our backend, never our tool name, so the client surface stays
  stable.

## Phase 0 — Baseline (done 2026-12-10)

- **P0-1.** Done 2026-12-09: `opencode-mcp-498623` 14-day usage recorded in
  `docs/research/google-api-baseline.md` (Drive 5,783 / ~413/day, Gmail 277 /
  ~20/day, all other enabled APIs 0; `double-backup-438` deleted 2026-11-28).
- **P0-2.** Done 2026-12-09: confirmed Standard tier (not Scaled) — `gmailmcp`,
  `calendarmcp`, and `drivemcp` all show `5,000` Requests per day quota.
- **P0-3.** Done 2026-12-09: verified 134 tools across 11 domains in
  `src/tools/index.ts` and 13 scopes in `src/auth/config.ts` (zero drift).
- **P0-4.** Done 2026-12-10: confirmed consumer `@gmail.com` and Workspace
  accounts both succeed at runtime against `gmailmcp.googleapis.com/mcp/v1`.

Exit: a one-page baseline in `docs/research/google-api-baseline.md`. No further
action if every project is under 5,000 requests/day/product.

## Phase 1 — Disclosure patch (0.5 day, both repos)

README is a published file (`files: [dist, README.md, LICENSE]`), so this phase
**ships a version**. Batch it with Phase 4 to avoid burning a release.

### `google-services-mcp`

- **R-1.** Add a section "Google Workspace API changes (2026–2027)" after
  Requirements. Cover dates, tiers, 5,000/day/project/product, and link
  Google's quota page and the Workspace AI Tools Addendum.
- **R-2.** State the agent/REST position plainly: agent use over REST is
  non-compliant from 2027-02-01. One short paragraph, no hedging.
- **R-3.** State the accurate coverage picture from `tools/list`: 91 tools
  across 10 surfaces, 39 read-only, Gmail send included. Note that Sheets, Docs
  and Slides edits are `batchUpdate` passthroughs. Name the tools with no
  equivalent.
- **R-4.** Per-service coverage note: which services have a Google MCP and
  which do not. Name YouTube and Forms as having none.
- **R-5.** Correct the multi-account claim: clients can register the same
  endpoint twice with separate logins, so `account` is convenience, not a
  unique capability.
- **R-6.** Add "Last reviewed against Google Workspace API policy: 2026-11-27"
  under the title. Update on each policy review.

### `google-workspace-admin-mcp`

- **A-1.** Add a "Compliance posture" section: Admin SDK is a Workspace API and
  the Addendum applies; no Google MCP covers admin surfaces; admin APIs are not
  tiered yet; enforcement has no path today.
- **A-2.** State the risk without over-claiming: behavior may change when
  Google extends tiering or ships an admin MCP.
- **A-3.** Add the same review-date line.

Copy rules: markdownlint is the authority; keep lines at 100 characters or
fewer. Do not let Biome format Markdown. Verify with `npm run lint` per repo.

Exit: `npm run lint` green in both repos; diffs are documentation only.

## Phase 2 — Spike, Google MCP from real hosts (done 2026-12-10)

Goal: answer five questions. This is not an implementation task.

- **S-0.** Done 2026-11-27: `tools/list` enumerated on all ten endpoints
  without auth; tool calls return 401 with per-tool protected-resource
  metadata. 91 tools, 39 read-only. `accounts.google.com` authorization-server
  metadata has **no `registration_endpoint`**, so dynamic client registration
  is unavailable and a pre-registered client is required. Recorded in
  `docs/research/google-mcp-spike.md`.
- **S-1.** Done 2026-11-29: agent flag ticked on the existing Desktop client in
  `opencode-mcp-498623`. Fixed loopback port 8801 (held by the running
  `opencode serve --service`, which receives the callback). Client ID lives in
  the host config; the secret stays in an environment variable.
- **S-2.** Done 2026-12-10: OpenCode V2 `mcp.servers.<name>` connected to
  `gmailmcp` via `opencode mcp auth gmail-mcp --standalone` on loopback port
  `8801` using the Desktop client and a consumer `@gmail.com` account.
- **S-3.** Done 2026-12-10: authenticated reads succeeded (HTTP 200) on
  `gmailmcp` (30 tools, `list_labels`), `calendarmcp` (9 tools,
  `list_calendars`), `drivemcp` (18 tools, `search_files`), and `people`
  (3 tools, `search_contacts`).
- **S-4.** Done 2026-12-10: `/mcp/v1self` verified on Gmail (25 tools),
  Calendar (8 tools), and Drive with the same bearer token; `people/v1self`
  returns 404.
- **S-5.** Skipped 2026-12-10: `claude` CLI is not installed on this machine;
  not a gate blocker because OpenCode (`S-2`) passed.
- **S-6.** Done 2026-12-10: a single multi-scope OAuth token from
  `google-services-mcp`'s `AuthManager` (no RFC 8707 `resource=` parameter)
  succeeded (HTTP 200) across Gmail, Calendar, Drive, and People on both
  `/mcp/v1` and `/mcp/v1self`, and across consumer and Workspace accounts.
- **S-7.** Protocol check 2026-12-10: endpoints run `StatelessServer` / `ESF`
  with no `Mcp-Session-Id`; live write-approval rendering deferred to Track D
  (`STORY-15`). `/mcp/v1self` accepted as the default variant.
- **S-8.** Done 2026-12-10: recorded in `docs/research/google-mcp-spike.md`.

Stop conditions. Record and stop; do not work around:

- Neither host accepts a pre-registered client without dynamic registration.
- Google rejects a Desktop-app client for MCP and requires a Web client whose
  redirect URI cannot be registered on a loopback port.
- One token cannot span endpoints and per-endpoint auth makes a local proxy
  unusable.

Effort: one focused day. Anything longer means the answer is "not now".

Exit: spike note exists with a clear pass or fail on each question.

## Phase 3 — Decision gate (GO, 2026-12-10)

Pass requires all four:

- OAuth works in at least one host without hacks (`S-2` connected) — **PASS**.
- The token story is usable by a local proxy (`S-6`: shared multi-scope token
  works across endpoints without `resource=`) — **PASS**.
- Approvals render, or `/mcp/v1self` is acceptable (`S-4` / `S-7`: `/mcp/v1self`
  accepted as default; `/mcp/v1` elicitation deferred to Track D) — **PASS**.
- Read coverage justifies the work (39+ live read-only tools, 28 read tools +
  5 local `account_*` tools mapped) — **PASS**.

**Outcome (2026-12-10): GO.** Phase 5 (Track C, `STORY-05`..`STORY-14`) is
unblocked with binding parameters:

- `TOKEN_MODEL`: `"shared"` (reuse `AuthManager` multi-scope tokens; no
  `store.ts` schema change)
- `DEFAULT_MCP_VARIANT`: `"v1self"` (omits the tools Google serves only on
  `v1`; `--mcp-variant v1` remains opt-in)

Full evidence and criteria scoring live in `docs/research/google-mcp-spike.md`
under `## Decision gate`. Do not re-litigate without new evidence.

## Phase 4 — Service subsets (done 2026-11-27, TDD)

- **F-1.** Done. `test/tool-filter.test.ts` covers parsing, filtering and the
  registrar gate; suite is 513 tests.
- **F-2.** Done. `src/tool-filter.ts` holds `VALID_SERVICES`, `parseServices`,
  `isToolEnabled`. Unknown name errors and lists the valid ones.
- **F-3.** Decided: no persistence. Flag only. A config key would silently
  change what a client sees when the flag is absent.
- **F-4.** Done. README "Trimming the tool surface", with an opencode example.
- **F-5.** Done. `docs/TOOLS.md` lists the domain prefixes.

Verified over stdio: 134 tools with no flag, 41 with `--services
gmail,calendar`, exit code 1 with a typo. Default behavior unchanged.

## Phase 5 — Bridge, read-only first (done 2026-12-11)

Built as `STORY-05`..`STORY-14` on one branch: a Streamable HTTP client, an
8-domain endpoint registry, adapters for the 23 read-only tools, and a dispatch
gate that registers nothing without an adapter. `--mode rest` is unchanged.

Live surface at build time: 27 tools on the default `v1self` variant (22 forwarded reads
plus 5 local `account_*`), 28 on `v1` (Contacts is v1 only). `docs/TOOLS.md` carries
the per-tool status table.

Implementation corrected the mapping in seven places. Tasks `list_task_lists`
has no page token, and `list_tasks` nests `taskListId` under `filter` with no
deadline filter. Contacts `get`/`list` cannot be emulated by `search_contacts`.
Drive export is served by `download_file_content` with `exportMimeType`, not by
`read_file_content`. Four tools were removed from the bridge after review
because the only upstream tool answers a different question: `google_gmail_list`
(threads, not messages), `google_calendar_list_events` (no recurring-event
expansion), `google_calendar_free_busy` (free slots, not busy intervals), and
`google_contacts_get` (no resource-name lookup). Gmail single-message reads are
normalized back to the local field names.

- **B-1.** Done. `src/bridge/client.ts`.
- **B-2.** Done. `authManager.getAccessToken`, `TOKEN_MODEL = "shared"`.
- **B-3.** Done 2026-11-27; corrected during implementation (see above).
- **B-4.** Done 2026-12-11. `v1self` was the default at build time; PR #279
  made `v1` the default, and explicit `v1self` omits the tools Google serves
  only on `v1`. Approval is per call and does not decide registration.
- **B-5.** Done. `src/bridge/errors.ts` maps 401/403/429/timeout/JSON-RPC and
  redacts bearer tokens.
- **B-6.** Done. `--mode google-mcp`, default `rest`.
- **B-7.** Done. 723 tests, all offline, including a separate-process stdio
  smoke test.
- **B-8.** Documented in the README: per-product project quota, 5,000/day.
- **B-9.** Documented: writes, attachments, sharing, permanent delete, Forms,
  YouTube, admin.
- **B-10.** Done. `docs/TOOLS.md` per-tool status table.

## Phase 6 — Admin package (documentation only, done 2026-12-10)

Covered by A-1 to A-3. Revisit only if Google ships an admin MCP or extends
tiering to admin APIs. Trigger: check the Workspace release notes monthly.

## Phase 7 — Release (done 2026-12-20, 0.5 day)

Trusted publishing only. Never publish from a local shell.

- **P-1.** Branch, draft PR, CI green: lint, test, typecheck, build.
- **P-2.** Install the beta and smoke-test: `npx -y google-services-mcp@beta
  --version`, then one read tool.
- **P-3.** Flip the PR to ready, merge, let CI publish `latest` with tag and
  release.
- **P-4.** Verify the release notes carry the compliance dates.

If Phases 1 and 4 ship together, that is one publish, not two.

## Risks

- **K-1. Google's MCP pages mix "Developer Preview" wording with the GA
  announcement.** Spike confirms the real state; revisit before 2027-02-01.
- **K-2. Google changes the MCP tool surface and breaks a bridge.** Read-only
  pass keeps the blast radius small; no caching; mapping table reviewed per
  release.
- **K-7. Google's tool tables changed during this work.** An early read listed
  ten Gmail tools, the same page later listed 30. Enumerate with `tools/list`
  before every planning pass; never snapshot counts into code.
- **K-3. Hosts may lack form elicitation.** The default variant is `v1`. The
  bridge relays form elicitation when the host advertises it, and a host that
  does not gets an error naming `--mode rest` instead of a silent REST fallback.
- **K-4. Docs drift as Google extends tiers to more APIs.** Monthly release
  notes check; the review-date line makes staleness visible.
- **K-5. Splitting README and `--services` into two releases burns a version.**
  Batch them in Phase 7.
- **K-6. Consumer Gmail accounts turn out to be ineligible for Google MCP.**
  P0-4 answers this before Phase 5 starts.

## Out of scope

- Any pricing, packaging, support, or customer analysis.
- Hosting a shared OAuth client or running a hosted endpoint.
- OAuth verification or marketplace work; each user brings a client.
- Rewriting YouTube or Forms.
- Any index, cache, or memory layer over Workspace data (Addendum 2b–2d).
- Chasing parity with Google's tool count. Fewer tools is the point.

## Open questions

- **Q-1.** Can one token span multiple Google MCP endpoints? **Yes** (`S-6`,
  2026-12-10: shared multi-scope token works across Gmail, Calendar, Drive, and
  People without `resource=`).
- **Q-2.** Do OpenCode and Claude Code render Google's approval prompts?
  OpenCode 2.5.1 declares form and URL elicitation and carries the schemas.
  The bridge relay landed 2026-12-12 and a form-capable host rendered a live
  `delete_task` approval, accepted it, and completed the delete. Driving
  OpenCode's interactive UI is still pending. The default variant is `v1`;
  explicit `--mcp-variant v1self` remains available.
- **Q-3.** Are consumer `@gmail.com` accounts eligible? **Yes** (`P0-4` /
  `S-2b`, 2026-12-10: consumer and Workspace accounts both work).
- **Q-4.** Will Forms or admin surfaces get a Google MCP in 2027? Monthly
  check; nothing depends on it.

## Definition of done

- Both READMEs carry the dates, the agent/REST position, and the Gmail gap.
- The spike is written down, including a clear pass or fail.
- Either a gated bridge exists with a published mapping table, or the decision
  to skip it is recorded with reasons.
- `--services` works and does not change default behavior.
- One release, not two.
