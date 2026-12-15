# Gmail write audit, 2026-12-15

Method: each tool ran twice on separate throwaway objects, once through the
REST service and once through the strict `google-mcp` server (`--mcp-variant
v1`), with identical arguments. Label create and update were then rerun on
the default `--mcp-variant v1self` with the same cases. Outgoing test messages
went only to the signed-in account. Effects were read back over REST and
results compared key by key. Drafts, labels and filters were deleted. 16 test
messages remain in Trash; the account grant lacks the permanent-delete scope
for `messages.delete`, so they could not be removed permanently. The account
is a personal Google account; ids and the address are not compared by value.

## Results

- `google_gmail_drafts_create`: effect matched (recipients, subject, body,
  draft labels) and result keys and values matched. Stays `partial` because
  local attachments, Drive file ids, `from` and `replyTo` are refused.
- `google_gmail_drafts_update`: effect and result matched for supported
  arguments. Stays `partial` for the same refusals plus `threadId`.
- `google_gmail_send`: effect matched (thread, subject, body, recipients,
  delivery labels) and `id`/`threadId` matched. Result omits REST's
  `labelIds`. Stays `partial` for that key and the attachment/header refusals.
- `google_gmail_reply`: effect matched (reply subject, same thread, body,
  delivery labels). Result omits `labelIds`. Stays `partial`.
- `google_gmail_drafts_send`: effect matched (draft sent and gone); result
  omits `labelIds`. Stays `partial`.
- `google_gmail_labels_create`: effect and persisted label matched; result
  keys matched and values matched after mapping upstream `SHOW`/`HIDE`/
  `LABEL_*` spellings back to the REST camelCase forms. Now `exact`, routes in
  `auto` (checked on `v1` and default `v1self`).
- `google_gmail_labels_update`: same outcome as create; now `exact`, routes in
  `auto` (checked on `v1` and default `v1self`).
- `google_gmail_filters_create`: result keys and values matched, but the
  upstream-created filter persisted `criteria.excludeChats: true` where the
  REST-created one omitted it. The upstream tool has no `criteria.negatedQuery`,
  `criteria.excludeChats` or `action.forward` field, so those now fail closed
  with `--mode rest`. Stays `partial`.
- `google_gmail_trash`: effect matched (TRASH added, message out of inbox).
  Result omits `threadId` and `labelIds`. Stays `partial`.
- `google_gmail_untrash`: effect matched (TRASH removed, labels restored).
  Result omits `threadId` and `labelIds`. Stays `partial`.
- `google_gmail_modify`: effect matched (added and removed labels). Result
  omits `threadId`. Stays `partial`.

Label create and update were rechecked on both `v1` and default `v1self`:

| case | result keys and values | REST readback |
| --- | --- | --- |
| create minimal | matched REST | `show`, `labelShow` |
| create hide, `labelShowIfUnread` | matched REST | `hide`, `labelShowIfUnread` |
| update name only | matched REST | `show`, `labelShow` |
| update hide, `labelHide` | matched REST | `hide`, `labelHide` |

No elicitation prompt was shown for the label calls on either variant. The
readback summary for both variants is
`docs/research/write-audit-gmail-labels-2026-12-15.json`. `exact` covers the
upstream visibility spellings in that scheme; an unrecognized spelling is
omitted from the result rather than passed through. The filter refusals throw
in `mapArgs`, which `executeBridgedTool` runs before the upstream call; the
adapter tests cover each refusal.

## Consequence

`google_gmail_labels_create` and `google_gmail_labels_update` route in `auto`.
The other nine Gmail writes stay on REST in `auto` with the gaps above
recorded. `google_gmail_delete` remains rest-only.
