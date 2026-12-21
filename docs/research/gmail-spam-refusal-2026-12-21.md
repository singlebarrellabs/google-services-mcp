# Gmail Spam refusal from Google MCP (2026-12-21)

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

## Bridge behaviour

In `auto` mode, three allowlisted Gmail message writes —
`google_gmail_trash`, `google_gmail_untrash`, and `google_gmail_modify` — replay
a primary Google MCP call's refusal on the tool's local REST handler. The
result is reduced to `{id, labelIds}` so no Spam content reaches the model.
Eligibility also requires `auto` mode, the Gmail domain, a non-read, non-Google-only
adapter, and `spamRestFallbackEnabled` (the parsed
`GOOGLE_MCP_SPAM_REST_FALLBACK` value; unset or empty is enabled,
`on`/`true`/`1`/`yes` enable it, `off`/`false`/`0`/`no` disable it, other values
fail startup).

Read adapters such as `google_gmail_get`, Google-only tools, and every other
Gmail write keep the refusal. `google_gmail_modify` still refuses the `SPAM`
label in `addLabels` or `removeLabels` before any call, so removing `SPAM`
requires `--mode rest`. Every other Google MCP failure still returns its error
without a REST retry, and strict `google-mcp` mode keeps the refusal.

Residual: `auto` mode already serves REST-only tools locally, so
`google_gmail_list`, `google_gmail_get_attachment`, and `google_rest_call` can
return Spam snippets or bodies regardless of this fallback. `--mode rest`
returns full Spam content through every tool.
