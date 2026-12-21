# Gmail Spam refusal from Google MCP (2026-12-21)

Observed while emptying a Gmail Spam folder through the bridged tools in
`auto` mode. Calling `google_gmail_trash` on a message that carried the `SPAM`
label returned this MCP tool error:

```text
isError: true
I can't use spam messages.
```

`google_gmail_get` on a Spam message returned the same refusal. The local Gmail
REST handler (`users.messages.trash`) can act on the same message. The bridge
therefore treats this exact refusal on a Gmail adapter as a capability limit
and, in `auto` mode only, replays the call through the tool's REST handler. Every
other Google MCP failure still returns its error without a REST retry, and
strict `google-mcp` mode keeps the refusal.
