# Google Workspace API changes (2026–2027)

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
  account tools) and routes every Google MCP-backed tool to Google MCP. With
  the explicit `GOOGLE_MCP_GMAIL_REST_WRITES=on` opt-in, the three recoverable
  Gmail writes (`google_gmail_trash`, `google_gmail_untrash`,
  `google_gmail_modify`) run their local REST handlers instead. `--mode
  google-mcp` is the strict Google MCP path: 122 tools covering all 102 Google
  MCP tools plus the 5 local account tools on the default `v1` variant (127
  total; 105 on `v1self`).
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
  [research/google-mcp-recheck-2026-12-18.md](research/google-mcp-recheck-2026-12-18.md).
- **What stays on REST:** Gmail permanent delete, attachments, send-as,
  vacation, filter delete and label delete; Drive restore, permission delete,
  permanent delete and multi-parent moves; Calendar create, update and delete
  calendar, Meet link creation and free/busy; Contacts list, get, create,
  update and delete; creating a document, spreadsheet or presentation; Forms;
  and YouTube. Some have a Google tool that does less or differs; see
  [TOOLS.md](TOOLS.md) for every tool's bridge status and parity notes.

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
