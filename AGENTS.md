# AGENTS.md

Guide for AI agents working in this repository.

## Project

TypeScript MCP server connecting to Google services (Gmail, Calendar, Meet,
Drive, Contacts, Tasks, Sheets, Docs, Slides, Chat, YouTube, Forms, and
Universal Search) with multi-account OAuth. Package name `google-services-mcp`,
executable `google-services-mcp`. ESM (`"type": "module"`), Node16 module
resolution, target ES2022.

## Architecture

```text
src/
  main.ts                 # bin entry: stdio serve OR cli dispatch
  server.ts               # createServer(): McpServer + registerTools
  cli.ts                  # dispatchCommand() pure command dispatch (testable)
  auth/
    config.ts             # env/file config resolution
    store.ts              # token/config persistence in data dir
    oauth.ts              # OAuth loopback flow, browser launch, CSRF state
    manager.ts            # AuthManager facade: accounts, clients, status
  services/
    gmail.ts              # send/draft/reply/labels/attachments/trash
    calendar.ts           # events CRUD + Meet links
    drive.ts              # files list/get/upload/update/delete/share
    contacts-tasks.ts     # contacts + tasks
    sheets.ts             # spreadsheets: get/read/write/append/create/batch
    docs.ts               # documents: get/read/create/insert/replace/batch
    slides.ts             # presentations: get/create/replace/add/delete/batch
    youtube.ts            # search/videos/playlists/playlistItems/subscriptions
    youtube-public.ts     # no-account player response fetch and video ID parsing
    youtube-transcript.ts # public captions: track select, timedtext, parsers
    youtube-frames.ts     # public thumbnails and storyboard sheets
    forms.ts              # forms: get/responses/create/add-question/batch
  bridge/
    adapter.ts            # bridged tool adapter contract + execution
    adapters/             # REST-overlap adapters (one module per domain)
    google-only.ts        # raw proxy factory + JSON-schema to Zod converter
    google-only-tools.ts  # generated manifest of 48 Google-only MCP tools
    endpoints.ts          # Google MCP hosts, variants, URL overrides
    registry.ts           # local tool name -> adapter map
  rest/
    catalog.ts            # discovery-backed REST catalog, caching, method search
    call.ts               # validate params, build URL, uploads, invoke method
    services.ts           # 12 supported REST services and discovery URLs
    types.ts              # discovery method/catalog types
    discovery-snapshot.ts # generated offline fallback catalog
  tools/
    index.ts              # registerTools(server): REST + Google MCP tool surface
  util/
    result.ts             # ok/text/err/noAccountsHint
    send-confirmation.ts  # per-send elicitation gate for the Gmail send tools
test/                     # vitest suites, mirrored layout
```

Data flow: MCP tool → `withClient(account, fn)` resolves a client via
`authManager.getClient()` → service module calls googleapis → `ok`/`err` result
→ tool returns `{ content: [{ type: "text", text: JSON.stringify(result) }] }`.
When an adapter serves the tool (`--mode auto` or `--mode google-mcp`),
`executeBridgedTool` resolves the account token and calls the Google MCP
endpoint instead; `backendFor` decides between REST, Google MCP, and absent.
Default mode is `auto`: it exposes the union of REST-backed tools and
Google-only MCP proxies and routes every tool with an adapter to Google MCP.
With `GOOGLE_MCP_GMAIL_REST_WRITES=on`, the three recoverable Gmail writes
(`google_gmail_trash`, `google_gmail_untrash`, `google_gmail_modify`) marked
`restInAuto` run their local REST handler instead and return only
`{id, labelIds}`. The switch is off by default; an unknown value fails
startup. Reads, Google-only tools, and other writes stay on Google MCP (the
Gmail endpoint refuses Spam messages) or REST when they lack an adapter.
`google-mcp` exposes only adapter-backed tools plus local `google_account_*`;
`rest` is the 134 named REST tools, the public YouTube transcript and frames
tools, and the 2 discovery-backed generic tools (`google_rest_methods`,
`google_rest_call`, 138 total). The generic tools also
register in `auto` but not strict `google-mcp`, and `--services rest` selects
them alone. Default MCP variant is `v1`.
Every Gmail send (`google_gmail_send`, `google_gmail_reply`,
`google_gmail_drafts_send`, and the `google_gmail_forward` proxy) confirms with
the user through MCP form elicitation before it runs, on every backend
(`src/util/send-confirmation.ts`, wired in `src/tools/index.ts`). The prompt
shows the full message; recipients with control characters are refused;
forward `includeSignature` is refused; reply, draft, and forward previews read
the source over the Gmail REST API in every mode and are re-checked after
acceptance, and the approved attachment digests ride on the handler arguments
under `APPROVED_SEND` so the send path re-checks the bytes it sends and refuses
a missing or mismatched digest.
`google_rest_call` refuses the two Gmail send methods.
`GOOGLE_MCP_SEND_CONFIRMATION=off` disables the prompt; unset or on keeps it,
and an unknown value fails startup.

## Conventions

- **TDD**: write the test first, run it (see it fail), implement, run again
  until green. Keep suites fast.
- **Import style**: always `.js` extensions in relative imports (Node16). The
  vitest resolution maps `.js` → `.ts`.
- **Import depth**: top-level `test/*.test.ts` uses `../src/...`; nested
  `test/auth/*.test.ts` uses `../../src/...`. Wrong depth yields a confusing
  "Cannot find module".
- **Tools**: register with
  `registerTool(name, { title, description, inputSchema }, cb)` from
  `@modelcontextprotocol/sdk/server/mcp.js`. Zod 3.25 for schemas.
  `server.tool()` is deprecated.
- **Tool naming**: `google_<domain>_<action>`, snake_case — avoids collision
  with client-native tools.
- **Upstream response conventions**: a fixture test locks the convention the
  code encodes, not the upstream one. Before a PR adds or changes a URL
  template or field parsing read from an undocumented upstream response (such
  as the player response, timedtext or storyboard sheets), run one read-only
  live check against the host the URL template targets (for example i.ytimg.com
  for storyboard sheets) and record what came back in the code comment (video
  ID, date, status, sizes or dimensions). When the check cannot run, report
  that and quote the error instead of asserting the convention.
- **Errors**: return `err(error)`: one text block `Error: <message>`. `err()`
  sets no `isError` flag; a bridged tool may relay an upstream
  `isError: true`.
- **Local file I/O**: `path` reads a local file; `saveToPath` writes bytes to
  one and returns `{ savedTo }` instead of the inline payload. New byte-returning
  tools follow this pair. Dynamic REST `upload.path` is confined to
  `GOOGLE_MCP_UPLOAD_ROOT` (default save root) with the same symlink checks;
  relative upload and save paths resolve against their root. Bridged Drive and
  Gmail writes read a local `path` and send base64 content upstream.
- **Vitest**: import `{ describe, expect, it, vi, beforeEach }` explicitly.
  Mock `googleapis` at module level with `vi.mock` factory and `vi.hoisted()`
  mocks.
- **Unhandled rejections in tests**: attach the `expect(promise).rejects...`
  assertion BEFORE the triggering `await fetch(...)` call, then `await` the
  assertion.
- **Confirmation bypasses are opt-in**: a path that skips a Google MCP
  confirmation prompt or refusal in `auto` must default off, require an
  explicit environment opt-in, and leave strict `google-mcp` unchanged.
- **Gmail untrash live checks**: `google_gmail_untrash` removes `TRASH` but
  does not re-add `INBOX`; after a live trash test, restore any prior `INBOX`
  label with `google_gmail_modify` and confirm the labels match.

## Secret scrubber (IMPORTANT)

The environment can rewrite token-shaped object-literal keys in
written/edited files (`access_token:`, `refresh_token:`, `client_secret:` — and
sometimes `accessToken:`/`refreshToken:` inside mock factories) into broken
`__VG_CREDENTIAL_...__` literals. Safe patterns:

- Computed keys from a const map: `const TK = { access: "accessToken" };` → `{ [TK.access]: "..." }`
- Function-argument strings, dot-assignment after creation
- `const client = {} as never;` for fake API clients in tests

After any write or edit containing token-adjacent text, verify the file on
disk. Never print or log real credentials.

## Test isolation

- Don't call `vi.unstubAllEnvs()` mid-test; restore/delete the specific env vars.
- Remove `config.json` in the tmp data dir before asserting "no credentials"
  cases (a `beforeEach` default-account call persists creds to the tmp config
  file).
- `authManager` has no config cache — `getConfig()` reads env/file per call,
  so env changes take effect immediately.

## Commands

**DO NOT run `rtk lint`** — `rtk`'s `lint` subcommand wraps ESLint, and this
repo has no ESLint config; it lints with Biome. Use the npm scripts instead:

```bash
npm run lint         # biome check . && markdownlint-cli2 (CI enforces this)
npm run lint:fix     # biome check --write . && markdownlint-cli2 --fix
npx biome check .    # quick single-tool check
npx biome check --write <file>   # apply fixes to one file
```

Compact-output alternative (works — verified): `rtk npm run lint` / `rtk npx biome check .`

Biome's markdown formatter is disabled in `biome.json`. Version 2.6 aligns
table columns, which produces lines over markdownlint's 100-character MD013
limit, so the two tools cannot both be satisfied. Markdownlint stays the
markdown authority; Biome covers code.

```bash
npm test             # full suite (vitest run)
npm run test:watch
npm run typecheck    # tsc --noEmit
npm run build        # tsc → dist/
npm run dev          # tsx src/main.ts
node dist/main.js --help
```

## CLI commands

`serve` (default), `add <name>`, `list`, `remove <name>`,
`set-default <name>`, `status`, `--help`, `--version`. `dispatchCommand()` is
pure and unit-tested; `main.ts` owns process I/O.

## Releases (CI/CD only)

All publishing happens from GitHub Actions via npm **trusted publishing**
(OIDC provenance) — no local npm login/token.

- `.github/workflows/ci.yml` — the single workflow file (npm allows ONE
  trusted publisher per package; workflow filename must match):
  - `test` job: typecheck/test/build on `main` + PRs (Node 24)
  - push to `main` that changed shipping files → `publish` job auto-publishes
    next patch to `latest` + creates `vX.Y.Z` tag + GitHub release (version
    derived from last published `latest`; intentional minor/major bumps in
    package.json are honored). The first step of that job diffs `before..sha`;
    pushes that only touch `.github/*`, `package-lock.json`, `test/*`, `docs/*`,
    `AGENTS.md`, the version field or an inert devDependency publish nothing —
    those paths are not in the published package (`files`: `dist/`,
    `README.md`, `LICENSE`), so releasing on them would only burn a version.
  - tag `v*-beta*` → `publish` job publishes `beta` + prerelease GitHub release
  - every PR push → `prerelease` job publishes `<version>-beta.<run_number>`
    to the `beta` dist-tag (`npm i google-services-mcp@beta`), so every PR is
    instantly installable (same-repo, non-draft, non-dependabot PRs; re-runs
    deduped). `pull_request` also runs on `ready_for_review`, because a PR
    opened as a draft skips the job and would otherwise never publish the
    commit that gets merged.
  - `beta` is a preview channel, not a snapshot of `main`: the tag follows the
    last build, so it can hold unmerged branch code. Stable installs use
    `latest`.
  - manual dispatch → bump to next `-beta.X` prerelease (no git change),
    publish `beta` (staging build from `main`)

After a release, move the personal account's npm publish emails out of the
inbox (`in:inbox from:npmjs.com`) with `google_gmail_trash` (recoverable, not
permanent delete) and keep the npm inbox at 0.

### Validate the published package after every release

A green `publish` job does not show the package works once installed. After
the version lands on npm, install it in a `mktemp -d` scratch directory, never
in the repo: `npm i google-services-mcp@<version> @modelcontextprotocol/sdk@^1`.
Connect a stdio MCP client to `npx google-services-mcp serve --services
<changed service>` in that directory (the local install, no `-y`); the service
names are listed in `src/tool-filter.ts`.

- Check `tools/list` contains the new or changed tool names and schemas.
- Run one live call per changed read-only tool and check the returned content
  blocks and values, not only that the call resolved. Never call a write tool
  (send, trash, create, upload, update) against a real account as a release
  check; the beta prerelease and the offline tests cover writes. The public
  YouTube tools (`google_youtube_transcript`, `google_youtube_frames`) need no
  configured account; Google API tools need an account already added
  (`google-services-mcp add <name>`).
- Run one error path on a read-only tool (for example
  `google_youtube_transcript` with `videoId: "not a video"`) and check the text
  block starts with `Error:`.

A release is done when this passes.

### Force pushes never publish

A push with `github.event.forced == true` skips the `publish` job entirely — no
npm release, no tag, no GitHub release — and the run records a `::notice::`
explaining why.

The reasoning, which applies to any repo using this workflow:

- `before` is unreachable after a rewrite, so `before..sha` cannot say what
  changed. The guard would either fail the run or, worse, be trusted with a
  diff that does not describe what was already released.
- The registry already holds versions for commits that no longer exist. A
  forced push can therefore publish a tree that was meant to be superseded, or
  reuse a version number that belongs to history nobody can inspect.
- Publishing is recoverable only by deprecating or unpublishing, so the safe
  default is to wait.

Nothing is lost: the next ordinary push to `main` diffs against a reachable
`before` and publishes everything accumulated since the last release. If a
rewrite must ship a specific build, publish it from a normal merge, or by hand
after review.

When copying this policy into another repo, keep the two pieces together: the
`forced` check **before** the `before..sha` diff (so a rewrite is never diffed),
and the `::notice::` line (so a skipped release is visible in the run summary
rather than looking like a silent success).

Never publish from a local shell. Stable versions are auto-derived from the
npm registry on merge to `main`; manual version edits are not needed for patch
releases.
