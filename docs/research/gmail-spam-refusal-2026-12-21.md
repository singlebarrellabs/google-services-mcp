# Gmail Spam refusal and REST routing (2026-12-21)

Observed while emptying a Gmail Spam folder through the bridged tools in
`auto` mode. Calling `google_gmail_trash` on a message that carried the `SPAM`
label returned this MCP tool error:

```text
isError: true
I can't use spam messages.
```

`google_gmail_get` on a Spam message returned the same refusal. The local Gmail
REST handler (`users.messages.trash`) can act on the same message.

Google's Gmail MCP reference lists `SPAM` as an `OmissionReason` ("Filtered
because the thread or message is classified as spam") and says omitted Spam,
confidential, encrypted, and suspicious mail cannot be retrieved by retrying,
broadening the query, or fetching individual threads or messages:
<https://developers.google.com/workspace/gmail/api/reference/mcp/tools_list/search_threads>
(checked 2026-12-21). The reference does not document the exact error text.

## Per-call trash approval (2026-12-21)

During the same session, Google MCP's `trash_message` returned an approval
form offering `ALLOW_ONCE` / `DENY_ONCE`; the form showed no saved `Always
allow` option. Google's 2026-12-17 release notes say shared or external writes
and trashing actions still require confirmation
(<https://developers.google.com/workspace/release-notes>). The routing below is
an explicit opt-in; default `auto` keeps these three writes on Google MCP.

## Bridge behaviour

With `GOOGLE_MCP_GMAIL_REST_WRITES=on`, three recoverable Gmail message writes
— `google_gmail_trash`, `google_gmail_untrash`, and `google_gmail_modify` — are
marked `restInAuto` and run their local REST handler in `auto` instead of
calling Google MCP. This avoids the per-call `trash_message` approval observed
above and the Spam refusal. The local handlers return only `{id, labelIds}` in
`auto` and `rest`, so no Spam content reaches the model.

The switch is off by default, keeping the three writes on Google MCP.
`on`/`true`/`1`/`yes` enables the REST routing, `off`/`false`/`0`/`no` keeps
them on Google MCP, and other values fail startup. The former
`GOOGLE_MCP_SPAM_REST_FALLBACK` name is honored when the new name is unset or
empty. Strict `google-mcp` mode always routes all three to Google MCP.

Read adapters such as `google_gmail_get`, Google-only tools, and every other
Gmail write keep the Google MCP refusal. In `auto` with the opt-in,
`google_gmail_modify` runs its REST handler, so its bridge-time `TRASH`/`SPAM`
label guard does not apply; the local REST handler passes label changes to
the Gmail API, including unmarking or moving Spam, with no `--mode rest`
switch needed. Other Google MCP failures still return their error without a
REST retry.

Residual: `auto` mode already serves REST-only tools locally, so
`google_gmail_list`, `google_gmail_get_attachment`, and `google_rest_call` can
return Spam snippets or bodies regardless of this routing. `--mode rest`
returns full Spam content through every tool. On `v1self` with the opt-in,
each of the three writes still runs its local REST handler in `auto` even when
its Google MCP upstream exists only on `v1`.
