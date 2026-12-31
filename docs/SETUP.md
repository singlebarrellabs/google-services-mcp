# Google Cloud setup

Each installation uses its own OAuth 2.0 client. Credentials are per-user and
never shared.

## 1. Create a project

Open the [Google Cloud Console](https://console.cloud.google.com/), choose
**Select a project → New Project**, and name it (for example
`google-services-mcp`).

## 2. Configure the OAuth consent screen

**APIs & Services → OAuth consent screen**:

1. User type: **External** (required for regular Google accounts).
2. App name: any name (for example `Google Service MCP`); support email: yours.
3. Under **Audience → Test users**, click **Add users** and enter **every Google
   account that will use this server**. While the app is in Testing mode,
   accounts not on this list get `access blocked` on the consent screen.
4. Testing mode also expires refresh tokens after 7 days, so consent is asked
   again weekly. Publishing the app, or using an Internal app in a Workspace
   organization, removes that limit.

## 3. Enable the required APIs

**APIs & Services → Library**, search and **Enable** each:

`Gmail API` · `Google Calendar API` · `Google Drive API` · `People API` ·
`Google Tasks API` · `Google Sheets API` · `Google Docs API` ·
`Google Slides API` · `Google Chat API` · `YouTube Data API v3` ·
`Google Forms API`

`--mode auto` and `--mode google-mcp` also use the product Model Context
Protocol (MCP) services:
`Gmail MCP API` · `Calendar MCP API` · `Drive MCP API` · `Docs MCP API` ·
`Sheets MCP API` · `Slides MCP API` · `Tasks MCP API` · `Chat MCP API`
(`gmailmcp.googleapis.com` and so on; People uses the existing People API).
Universal Search (`workspacemcp.googleapis.com`) requires membership in the
Google Workspace Developer Preview Program
([Universal Search MCP][universal-search]). Chat write operations also require
a Chat app configured at **Google Cloud Console → Google Chat API →
Configuration** (interactive features off; see
[Google's MCP setup guide][configure-mcp]). Then tick **Use this client for an
AI-powered agent** on the OAuth client at **Credentials → your client → Edit**.

With the `gcloud` command-line tool installed and authenticated
(`gcloud auth login`),
enable all 11 REST APIs at once. The script is idempotent and safe to re-run:

```bash
bash scripts/enable-apis.sh --project your-project-id
```

## 4. Create OAuth client credentials

**APIs & Services → Credentials → Create Credentials → OAuth client ID**:

1. Application type: **Desktop app**.
2. Authorized redirect URIs: `http://localhost:8787`.
3. Copy the **Client ID** and **Client Secret**.

## 5. Provide the credentials

Set these environment variables, or put them in your MCP client config:

```text
GOOGLE_MCP_CLIENT_ID=<your-oauth-client-id>
GOOGLE_MCP_CLIENT_SECRET=<your-oauth-client-secret>
```

Optional variables and their defaults are in [CONFIGURATION.md](CONFIGURATION.md).

## 6. Connect your first account

```bash
npx -y google-services-mcp add personal
```

A browser opens to the Google consent screen. After you approve, the account is
stored in `~/.google-services-mcp/accounts/` and ready to use. Repeat with a
different name (for example `work`) to connect more accounts.

Re-run `add <name>` for an account you already have when a release adds a scope:
the consent screen grants only what the new build asks for, and the stored token
keeps its old scopes until you re-authorize. For example, accounts authorized
before the Gmail settings scope was added must be re-added before
`google_gmail_filters_create` or `google_gmail_filters_delete` will work.
Accounts authorized before Chat, People directory/profile and Universal Search
support must be re-added before the Chat tools, the directory/profile tools or
`google_workspace_search_corpus` will work. A stored `scopes` list in
`config.json` that exactly matches an older default set is upgraded to the
current default list on load, so `add <name>` asks for the new scopes; any
other list, including a custom subset of the defaults, is kept as an override.

## Rotating the OAuth client secret

1. In **APIs & Services → Credentials**, reset the client's secret and copy the
   new value.
2. Update `GOOGLE_MCP_CLIENT_SECRET`, or `clientSecret` in
   `~/.google-services-mcp/config.json`.
3. Restart the MCP client.

If an account fails to refresh afterwards, `npx -y google-services-mcp add
<name>` re-authorizes it.

[universal-search]: https://developers.google.com/workspace/guides/universal-search-mcp
[configure-mcp]: https://developers.google.com/workspace/guides/configure-mcp-servers
