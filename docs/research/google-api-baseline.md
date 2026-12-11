# Baseline: Google Workspace API usage and surface (Phase 0)

Measured: 2026-12-09.
Scope: `opencode-mcp-498623` only (`double-backup-438` was deleted by the
owner on 2026-11-28 and is out of scope).

## P0-1 — Daily usage per product (`opencode-mcp-498623`)

Observed in Google Cloud Console (APIs & Services dashboard, 14-day window
ending 2026-12-09):

| Product | 14-day requests | Avg/day | Errors | Median latency |
| --- | --- | --- | --- | --- |
| Google Drive API | 5,783 | ~413 | 0% | 101 ms |
| Gmail API | 277 | ~20 | 0% | 105 ms |
| Google Calendar API | 0 | 0 | — | — |
| Google Docs API | 0 | 0 | — | — |
| Google Forms API | 0 | 0 | — | — |
| Google Sheets API | 0 | 0 | — | — |
| Google Slides API | 0 | 0 | — | — |
| Google Tasks API | 0 | 0 | — | — |
| People API | 0 | 0 | — | — |
| YouTube Data API v3 | 0 | 0 | — | — |
| Gmail MCP API | 0 | 0 | — | — |
| Calendar MCP API | 0 | 0 | — | — |
| Drive MCP API | 0 | 0 | — | — |

Every Workspace product is well below the 5,000 requests/day/project Standard
tier ceiling.

## P0-2 — Tier confirmation

Confirmed **Standard tier** (not Scaled) on `opencode-mcp-498623`, even though
a billing account is linked to the project. Verified from live quota tables:

- `gmailmcp.googleapis.com`: Requests per day = `5,000` (0% used), Units per
  minute = `1,200,000`, Units per minute per user = `15,000`.
- `calendarmcp.googleapis.com`: Requests per day = `5,000` (0% used), Queries
  per minute = `10,000`, Queries per minute per user = `600`.
- `drivemcp.googleapis.com`: Requests per day = `5,000` (0% used), List Read
  = `10,000`, Point Read = `10,000`, Download = `4,000`, Write = `4,000`.
- `drive.googleapis.com`: Units per minute = `1,000,000` (peak 400 = 0.04%).
- `gmail.googleapis.com`: Units per minute = `1,200,000` (0% used).

## P0-3 — Tool counts and OAuth scopes snapshot

Verified against `src/tools/index.ts` and `src/auth/config.ts` on 2026-12-09.
Every count matches `docs/PLAN-google-mcp-2027.md` with zero drift:

| Domain | Count | Domain | Count |
| --- | --- | --- | --- |
| `gmail` | 29 | `tasks` | 9 |
| `drive` | 15 | `docs` | 9 |
| `youtube` | 15 | `contacts` | 6 |
| `sheets` | 13 | `account` | 5 |
| `calendar` | 12 | **total** | **134** |
| `slides` | 11 | `forms` | 10 |

Default OAuth scopes (`DEFAULT_SCOPES` in `src/auth/config.ts`, 13 scopes):

- `https://www.googleapis.com/auth/gmail.modify`
- `https://www.googleapis.com/auth/gmail.settings.basic`
- `https://www.googleapis.com/auth/calendar`
- `https://www.googleapis.com/auth/drive`
- `https://www.googleapis.com/auth/contacts`
- `https://www.googleapis.com/auth/tasks`
- `https://www.googleapis.com/auth/spreadsheets`
- `https://www.googleapis.com/auth/documents`
- `https://www.googleapis.com/auth/presentations`
- `https://www.googleapis.com/auth/youtube`
- `https://www.googleapis.com/auth/youtube.force-ssl`
- `https://www.googleapis.com/auth/forms`
- `https://www.googleapis.com/auth/userinfo.email`

## P0-4 — Consumer `@gmail.com` eligibility

Confirmed 2026-12-10 (STORY-03): a consumer `@gmail.com` account completed
Desktop-client OAuth consent against `gmailmcp.googleapis.com/mcp/v1` and made
an authenticated `list_labels` call. API enablement and runtime eligibility
both pass. See `docs/research/google-mcp-spike.md`, section S-2b.
