# Auto-mode live validation, 2026-12-20

Live validation of `--mode auto` before it becomes the default serve mode
(PR #282). Every call ran against the branch build with `serve --mode auto`,
a standard input/output MCP client, and the stored OAuth accounts; writes used
throwaway objects and were cleaned up afterwards.

## Surface

`auto` registered 184 tools on the default `v1` variant: 136 REST-backed tools
(134 named, including the 5 local `google_account_*` tools, plus
`google_rest_methods` and `google_rest_call`) and 48 Google-only proxies.
`v1self` registered 169. The default scope list is 27 scopes.

## Result

- All 184 tools were invoked at least once against live Google services; 183
  returned at least one successful live call. `google_workspace_search_corpus`
  is the only tool without a successful call because the Cloud project is not
  enrolled in Google Workspace Developer Preview.
- Read sweep: all bridged reads, REST-only reads, local account reads, and
  Google-only read proxies passed, except the paths listed under "Blocked".
- Write audit: Sheets, Docs, Slides, Drive, Contacts, Calendar, Forms, Tasks
  (default list), Gmail (labels, filters, drafts, proxies), YouTube playlists,
  Drive sharing and access requests, and shared-drive metadata/list passed.
  Cleanup left zero test Drive items, drafts, Chat spaces, shared drives, or
  uploaded videos, and the original labels, filters, calendars, playlists, and
  default task list intact.
- Gmail live pass: send to self, reply, forward, send a draft, label and filter
  proxies, spam/unspam, trash/untrash, and permanent delete. The two test
  threads were permanently deleted. `google_gmail_delete` needs the broader
  `https://mail.google.com/` scope, which is not in the default list; the
  consumer validation token carried it, and the same call on a Workspace account
  with the default scopes returned "insufficient authentication scopes". After
  validation, the owner set the rule that test email must not be permanently
  deleted; leave test messages in Trash for the monthly cleanup.
- Chat live pass: conversation search, message search, create conversation,
  list/search messages, notification settings, read/unread state, membership
  add/update/remove, reaction add, and notification/read-state updates through
  an elicitation-capable client. `google_chat_send_message` passed on a
  Workspace internal space; the temporary space was deleted afterwards. On the
  consumer account the same tool returned "This tool can't send messages in
  external spaces", a Google-side restriction for external spaces.
- Chat conversation search did not return a newly created Workspace space
  immediately; the same query returned it after about 15 seconds. The temporary
  space was deleted and no validation-named spaces remain on any account.
- Shared drives: created a shared drive on a Workspace account, verified
  `google_drive_get_shared_drive_metadata` and `google_drive_list_shared_drives`,
  then deleted it.
- YouTube comments: uploaded a temporary video, inserted a comment, set
  moderation to held, published, and rejected, marked the comment as spam, then
  deleted the video.
- Local account tools: `google_account_set_default` to the same value passed;
  `google_account_add` added a temporary account, which `google_account_remove`
  then removed; a duplicate name was refused and a missing name reported as not
  found.
- Workspace accounts: all three stored accounts were re-authorized with the
  27-scope default. Directory search passed on both Workspace accounts (one
  returned the signed-in profile, the other an empty result); Chat MCP reads
  passed on both.
- Upgrade path: a temporary `config.json` holding the 13-scope legacy default
  loaded as the 27 current scopes; a custom two-scope subset stayed unchanged;
  a non-array `scopes` value failed with
  `config.json scopes must be an array of strings.` Existing account tokens keep
  their old scopes until re-authorized, as the README notes.

## Elicitation

Six confirmation-gated Chat tools observed during validation fail closed without
form elicitation:
`google_chat_update_notification_settings`, `google_chat_mark_as_read`,
`google_chat_mark_as_unread`, `google_chat_add_membership`,
`google_chat_update_membership`, and `google_chat_remove_membership`. The error
tells the caller to run with `--mode rest` or connect an elicitation-capable
client.

With an MCP SDK client that advertises `elicitation.form`, the prompts appeared
and the same calls succeeded. OpenCode's `opencode-lazy-mcp` plugin 0.1.23
connects downstream servers with `capabilities: {}` and does not relay
elicitation requests, so these tools fail closed in the current OpenCode setup
even though OpenCode itself supports form elicitation. This is an open blocker
for making `auto` the default for OpenCode users unless the plugin relays
elicitation, the server is connected without the lazy proxy, or the failure is
accepted with `--mode rest` for those tools.

A temporary project config connecting the server directly, without lazy-mcp,
was run under `opencode run --standalone`. OpenCode received the confirmation
request and cancelled it because a non-interactive run cannot answer:
`Cancelled a request for input this run cannot answer: google-direct is
requesting input`. The notification setting was unchanged. This confirms that
OpenCode declares form elicitation and reaches the prompt when connected
directly; interactive TUI rendering was not driven.

## Blocked live paths

- `google_workspace_search_corpus`: HTTP 403; the Cloud project must be enrolled
  in Google Workspace Developer Preview.
- `google_contacts_search_directory_people`: the consumer account returns "Must
  be a G Suite domain user". Workspace accounts pass after re-authorization.
- `google_chat_send_message` on the consumer account: Google rejects messages in
  external spaces. It passes on a Workspace internal space. Cleanup of the
  temporary Workspace space needed a one-off `chat.delete` grant because that
  scope is not in the default list; the space was deleted and the account's
  space list returned to its prior state.
- `google_gmail_delete`: needs `https://mail.google.com/`, which is not in the
  default scope list; a Workspace account with the default scopes returned
  "insufficient authentication scopes".

## Defects fixed during validation

Commit `10c5c75` on PR #282:

- Legacy default scope sets upgrade to the current defaults; custom subsets are
  preserved; malformed `scopes` fails with a named error.
- Google-only Tasks proxies convert local and raw task/list ids both ways, flag
  unrecognized ids, and unwrap the nested task envelope.
- `google_sheets_update_formulas` accepts string-or-null cells.
- `google_drive_delete_permission` returns `{deleted: true}`.
- `google_youtube_insert_comment` uses `commentThreads.insert` and throws when
  no comment id is returned.
- Google-only proxy elicitation errors now point at `google_rest_call` under
  `--mode rest` instead of a named REST tool that rest mode does not register.

Checks after the fixes: `npm run typecheck` passed, `npx vitest run` passed 53
files and 994 tests, and `npm run lint` passed with the two pre-existing Biome
informational notes.
