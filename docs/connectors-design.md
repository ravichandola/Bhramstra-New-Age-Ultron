# Connectors: Jira and MCP

**Status:** phases 1 to 3 are built. Not yet tried against a real Atlassian site or a deployed MCP endpoint.

**Atlassian app:** an admin enters its Client ID and Secret on the Connectors page (stored encrypted in `private.jira_apps`, never sent back). The server secrets `ATLASSIAN_CLIENT_ID` and `ATLASSIAN_CLIENT_SECRET` are optional: one shared app for workspaces that enter none. Where the sections below say customers never create an app, that holds only with the shared app.

**Not built yet:** phase 4 (write tools, OAuth for MCP), the retry button for a failed attachment, the "needs reconnect" banner outside the Connectors page, and an MCP call summary for admins.
**Date:** 2026-12-15

## Contents

1. [Goal and scope](#1-goal-and-scope)
2. [What each person sees](#2-what-each-person-sees)
3. [Architecture](#3-architecture)
4. [Jira connector](#4-jira-connector)
5. [MCP connector](#5-mcp-connector)
6. [Admin Console](#6-admin-console)
7. [Data model](#7-data-model)
8. [Server API](#8-server-api)
9. [Security and privacy](#9-security-and-privacy)
10. [Failure handling](#10-failure-handling)
11. [Code layout](#11-code-layout)
12. [Testing](#12-testing)
13. [Setup and deployment](#13-setup-and-deployment)
14. [Delivery phases](#14-delivery-phases)
15. [Open decisions](#15-open-decisions)
16. [Facts to verify while building](#16-facts-to-verify-while-building)

## 1. Goal and scope

- **Jira connector:** a tester turns a failure into a Jira issue with one button, without setting anything up.
- **MCP connector:** AI tools (Claude, Cursor) can read the workspace's test cases, runs, failures and scans.
- **Admin control:** owners and admins switch both on, limit them and audit them from the Admin Console.

Not in this design: two-way Jira status sync, Jira Server or Data Center, the extension acting as an MCP client, AI tools approving test cases.

## 2. What each person sees

| Person | Setup | Daily use |
|---|---|---|
| Owner or admin | Press **Connect Jira**, sign in to Atlassian, pick a project and issue type. Turn MCP on if wanted. | Reviews activity, revokes tokens, disconnects. |
| Tester or reviewer (Jira) | None. | Presses **Create Jira issue**, checks the preview, sends. |
| Tester or reviewer (MCP) | Creates a personal token, pastes one snippet into Claude or Cursor. | Asks questions such as "why did last night's suite fail?" |

## 3. Architecture

Both connectors run on the server. The extension and the browser never hold a Jira token.

```mermaid
flowchart LR
  subgraph Clients
    EXT["Chrome extension"]
    ADM["Admin Console"]
    AI["Claude / Cursor"]
  end
  subgraph Supabase
    FJ["Edge Function: jira"]
    FC["Edge Function: jira-callback"]
    FM["Edge Function: mcp"]
    DB[("Postgres with RLS")]
    ST[("Storage: workspace bucket")]
  end
  ATL["Atlassian: auth and Jira Cloud"]

  EXT -- "user session" --> FJ
  ADM -- "user session" --> FJ
  ADM -- "RPC: settings, tokens" --> DB
  AI -- "personal MCP token" --> FM
  ATL -- "OAuth redirect" --> FC
  FJ --> DB
  FJ --> ST
  FJ -- "REST v3" --> ATL
  FC --> DB
  FC --> ATL
  FM --> DB
```

| Choice | Reason |
|---|---|
| Edge Functions, not the extension, call Jira | The Atlassian client secret is required for token exchange, so it must stay on a server. No new extension host permission is needed. |
| One Atlassian app owned by Bhramastra | Customers never create an app or copy an API key. |
| One Jira connection per workspace | Testers need no Jira setup. |
| Our MCP server exposes Bhramastra data only | It does not proxy Jira. Teams that want Jira inside their AI tool can add a Jira MCP server beside ours. |

## 4. Jira connector

### 4.1 Connecting

```mermaid
sequenceDiagram
  actor A as Admin
  participant C as Admin Console
  participant J as jira function
  participant T as Atlassian
  participant B as jira-callback
  participant D as Database

  A->>C: Connect Jira
  C->>J: action connect_start
  J->>D: check owner or admin, store hashed state (10 min, single use)
  J-->>C: authorization URL
  C->>T: browser goes to Atlassian
  A->>T: signs in and allows access
  T->>B: redirect with code and state
  B-->>C: redirect to Connectors page with code and state
  C->>J: action connect_finish (admin's session)
  J->>D: consume state, check the same admin started it
  J->>T: exchange code (client id and secret)
  T-->>J: access token and refresh token
  J->>T: list accessible resources
  J->>D: save encrypted tokens and site
  C->>J: action metadata (projects, issue types, fields)
  A->>C: choose project and issue type, save
```

- **Authorization URL:** `https://auth.atlassian.com/authorize` with `audience=api.atlassian.com`, `response_type=code`, `prompt=consent`, `state`, `redirect_uri`.
- **Scopes:** `read:jira-work write:jira-work read:jira-user offline_access`.
- **More than one Jira site:** the connection stays `pending` until the admin picks a site on the Connectors page.
- **Return address:** taken from a server secret (`ADMIN_CONSOLE_URL`), never from the request.
- **Who finishes the connection:** only the signed-in admin who started it. Otherwise a person could start a connection for their own workspace, send the Atlassian link to someone else, and receive access to that person's Jira.
- **Who Jira shows as reporter:** the connecting account. A dedicated Jira account for this is cleaner but uses a licence seat. The tester's name is written in the description.

### 4.2 Token lifecycle

Atlassian replaces the refresh token on every refresh. A refresh token expires after 90 days without use.

```mermaid
stateDiagram-v2
  [*] --> NotConnected
  NotConnected --> Pending: authorized, more than one site
  NotConnected --> Connected: authorized, one site
  Pending --> Connected: site chosen
  Connected --> Connected: access token refreshed
  Connected --> NeedsReconnect: refresh rejected
  NeedsReconnect --> Connected: admin reconnects
  Connected --> NotConnected: disconnect
  NeedsReconnect --> NotConnected: disconnect
```

Two requests may refresh at the same moment. Tokens are saved with a version check: the save succeeds only if the version is unchanged, and the request that loses reads the newer tokens and continues.

### 4.3 Where the button appears

| Place | Source of the issue text | Screenshot |
|---|---|---|
| Export tab, bug report (checkpoint or replay failure) | The existing `BugReport` from `src/bugreport/report.ts` | None in the first version |
| Regression tab, a failed test in a run | The run result: title, failed step, error, executed steps | The failure screenshot, if uploaded |
| Admin Console, Regression runs | Same as above | Same as above |

States of the button:

| State | What shows |
|---|---|
| Connected and the role is allowed | **Create Jira issue** |
| Already filed for this failure | **PROJ-12** link and **Add comment** |
| Not connected, tester | "Ask your admin to connect Jira" |
| Not connected, admin | Link to the Connectors page |
| Signed out or local workspace | Only the existing copy action |

### 4.4 Creating an issue

```mermaid
sequenceDiagram
  actor U as Tester
  participant E as Extension
  participant J as jira function
  participant D as Database
  participant R as Jira

  U->>E: Create Jira issue
  E->>J: action preview (fingerprint)
  J->>D: caller role, settings, existing link
  J-->>E: project, issue type, existing issue if any
  E-->>U: editable preview
  U->>E: Send
  E->>J: action create (request id, report, screenshot path)
  J->>D: reserve request id
  J->>R: POST /rest/api/3/issue
  R-->>J: issue key
  J->>R: POST attachment
  J->>D: save link, write activity log
  J-->>E: key and URL
  E-->>U: PROJ-41 created
```

**Field mapping**

| Jira field | Value |
|---|---|
| Summary | Report title, cut to 255 characters. |
| Description (Atlassian Document Format) | Expected, Actual, numbered Steps, Environment table, Error block, Test case link, "Reported by *name* via Bhramastra". |
| Project, issue type | From workspace settings. The tester cannot send another project. |
| Priority | Workspace default. Editable in the preview if the project has the field. |
| Labels | `bhramastra` |
| Other required fields | The admin sets a fixed value on the Connectors page. An issue type with a required field we cannot fill is not selectable, and the page says which field. |
| Attachment | `POST /rest/api/3/issue/{key}/attachments`, form field `file`, header `X-Atlassian-Token: no-check`. |

The client sends the report as structured data. The server builds the Jira document, so there is one renderer, and the client cannot send arbitrary Jira markup.

The screenshot is sent as a storage path, not as bytes. The server accepts only paths under `<workspace id>/runs/` and reads them with the caller's own permissions.

### 4.5 Duplicates

Each failure gets a fingerprint, a SHA-256 of:

- test case runs: test case id, failed step, normalised error;
- recorded sessions: page origin and path, checkpoint expectation or failed step, normalised error.

Normalising removes numbers, ids and timestamps from the first line of the error.

```mermaid
flowchart TD
  A["Failure"] --> B{"Fingerprint already linked?"}
  B -- "no" --> C["Create issue"]
  B -- "yes" --> D{"Issue status in Jira"}
  D -- "open" --> E["Show key, offer comment"]
  D -- "done" --> F["Show key, offer new issue linked in text"]
  D -- "deleted or no access" --> C
```

This needs only a read of one known issue, so no Jira search is used. Comments can be added only to issues that Bhramastra created for the same workspace.

## 5. MCP connector

### 5.1 Protocol

- Endpoint: `https://<project>.supabase.co/functions/v1/mcp`, Streamable HTTP, `POST` only. `GET` and `DELETE` answer 405.
- The current specification revision is **2026-07-28**: stateless, no `initialize` handshake, `server/discover` required, and `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name` headers.
- AI tools may still speak **2025-11-25**, so the server must serve both: it also answers `initialize`. A modern-only server would reject those clients.
- Replies are plain JSON. No streaming and no server-initiated requests, which suits short-lived Edge Functions.
- A request with an `Origin` header that is not allowed gets 403.

Whether to use the official TypeScript SDK or a small hand-written handler is decided by a short trial at the start of Phase 3. The test is: does the SDK run in the Edge runtime and serve both revisions.

### 5.2 Signing in

| Version | Method | Works with |
|---|---|---|
| First | Personal token in the `Authorization: Bearer` header | Claude Code, Cursor, and other tools that let you set a header |
| Later | OAuth 2.1 with protected resource metadata (RFC 9728) | Tools that only support sign-in, such as hosted chat apps |

Authorization is optional in the MCP specification, so a token header is allowed. It is not the specification's OAuth flow, and the settings page says so.

Token rules:

- Format `bhmcp_` plus random characters. Shown once. Only a hash is stored.
- Belongs to one person and one workspace. The role is checked on **every** call, so a removed member loses access at once.
- Expires after 90 days by default. The admin can set 1 to 365.
- The owner sees and can revoke every token. An admin can revoke any token. A member can revoke their own.

### 5.3 A tool call

```mermaid
sequenceDiagram
  actor U as User
  participant A as AI tool
  participant M as mcp function
  participant D as Database

  U->>A: Why did the checkout suite fail?
  A->>M: tools/call list_runs (token)
  M->>D: check token, membership, MCP on, tool allowed, rate limit
  D-->>M: workspace and role
  M->>D: read runs of that workspace only
  M-->>A: runs
  A->>M: tools/call get_failure
  M->>D: same checks, then read
  M-->>A: failed step, error, expected and actual
  A-->>U: explanation
```

### 5.4 Tools, first version (all read-only)

| Tool | Input | Returns |
|---|---|---|
| `list_test_cases` | status, text, cursor | id, title, status, updated |
| `get_test_case` | id | objective, preconditions, steps, approved version |
| `list_suites` | cursor | name, test case ids |
| `list_runs` | suite, since, cursor | time, outcome, passed and failed counts, who ran it |
| `get_run` | run id | each test's status, duration, attempts |
| `get_failure` | run id, test case id | failed step, error, executed steps, healed locators |
| `list_scans` | origin, cursor | mode, status, issue count |
| `get_scan` | scan id | summary and issues |
| `list_jira_issues` | cursor | issue keys linked to failures |

Not exposed: recordings, stored sign-ins, member emails, other workspaces. Screenshots are a separate tool, off by default, returning a link that works for five minutes.

Every result is paged and capped in size. Text that came from a tested web page is marked as untrusted data, because a page could contain text written to steer the AI.

### 5.5 Later: write tools

Behind a separate switch, off by default:

- `create_jira_issue` from an existing failure, with the same duplicate check.
- `create_draft_test_case`, always as a draft that goes through normal review.

No tool can approve, delete, or change members or settings.

## 6. Admin Console

A new **Connectors** page: one entry in `web/src/app/pages.ts`. It is visible to all members, because testers create their own MCP tokens there. Admin sections are hidden from others, and the server enforces the same rule.

```text
Connectors
├── Jira                                                    [owner, admin]
│   ├── Status: Connected to acme.atlassian.net by Priya, 12 Dec
│   ├── [Reconnect] [Disconnect] [Test connection]
│   ├── Project [ WEB ▾ ]   Issue type [ Bug ▾ ]   Priority [ Medium ▾ ]
│   ├── Required fields: Team [ QA ▾ ]
│   ├── Who can create issues: ☑ Admin ☑ Reviewer ☑ Tester
│   ├── ☐ Attach failure screenshots
│   └── Recent issues: WEB-41 Checkout button missing, by Amit
└── AI tools (MCP)
    ├── ☐ Allow AI tools to read this workspace                [owner, admin]
    ├── Allowed tools: ☑ Test cases ☑ Runs ☑ Scans ☐ Screenshots
    ├── Token lifetime [ 90 ] days
    ├── My tokens: [Create token]                              [everyone]
    │   └── Laptop Cursor · bhmcp_a1b2… · used 2 h ago [Revoke]
    ├── All tokens (name, person, last used) [Revoke]          [owner, admin]
    └── Setup: copy snippet for Claude Code / Cursor
```

Setup snippets:

```bash
claude mcp add --transport http bhramastra https://<project>.supabase.co/functions/v1/mcp \
  --header "Authorization: Bearer bhmcp_..."
```

```json
{ "mcpServers": { "bhramastra": {
  "url": "https://<project>.supabase.co/functions/v1/mcp",
  "headers": { "Authorization": "Bearer bhmcp_..." }
} } }
```

### Permissions

| Action | Owner | Admin | Reviewer | Tester |
|---|---|---|---|---|
| Connect or disconnect Jira | yes | yes | no | no |
| Change connector settings | yes | yes | no | no |
| Create a Jira issue | yes | yes | if allowed | if allowed |
| Create own MCP token | yes | yes | yes | yes |
| Revoke anyone's token | yes | yes | no | no |

## 7. Data model

```mermaid
erDiagram
  workspaces ||--o| connector_settings : has
  workspaces ||--o| jira_connections : has
  workspaces ||--o{ jira_oauth_states : starts
  workspaces ||--o{ jira_issue_links : files
  workspaces ||--o{ mcp_tokens : issues
  mcp_tokens ||--o{ mcp_calls : records
```

| Table | Schema | Main columns | Who reads it |
|---|---|---|---|
| `connector_settings` | public | jira project, issue type, priority, field defaults, roles, attach flag, MCP on, allowed tools, token days, updated by and at | members (RLS) |
| `jira_connections` | private | cloud id, site URL, account name, encrypted access and refresh tokens, expiry, version, status | server only |
| `jira_oauth_states` | private | state hash, workspace, user, expiry | server only |
| `jira_issue_links` | public | request id (unique), fingerprint, issue key and URL, source, state (creating, created, unknown), created by and at | members (RLS) |
| `mcp_tokens` | private | workspace, user, name, hash, hint, created, last used, expires, revoked | through list functions |
| `mcp_calls` | private | token, tool, time, ok | through a summary function |

- Every table has `workspace_id` with `on delete cascade`. Removing a member revokes their tokens.
- Jira tokens are encrypted with AES-GCM using a key kept in function secrets, so a database copy alone does not reveal them.
- `activity_log` gets a new kind, `connectors`: connect, disconnect, settings changes, token create and revoke, issue created. Tool calls go to `mcp_calls` so they do not flood the log.
- `mcp_calls` and old links follow the workspace's log retention setting.

## 8. Server API

**`jira` function** (requires a signed-in user)

| Action | Role | Does |
|---|---|---|
| `status` | member | Connected or not, project name, existing link for a fingerprint |
| `connect_start` | owner, admin | Returns the authorization URL |
| `connect_finish` | the admin who started | Exchanges the code and saves the connection |
| `choose_site` | owner, admin | Finishes a pending connection |
| `metadata` | owner, admin | Projects, issue types, required fields |
| `disconnect` | owner, admin | Deletes stored tokens. Issue links stay. |
| `preview` | allowed roles | What would be sent, and any duplicate |
| `create` | allowed roles | Creates the issue and attaches the screenshot |
| `comment` | allowed roles | Comments on a linked issue |

**Database functions**

- For signed-in users: `get_connector_settings`, `save_connector_settings`, `create_mcp_token`, `list_mcp_tokens`, `revoke_mcp_token`.
- For the server only: `jira_get_connection`, `jira_save_tokens` (with version), `jira_consume_state`, `jira_reserve_request`, `jira_save_link`, `mcp_authorize` (token hash to workspace and role), and one read function per MCP tool.

**Error shape** for both functions: `{ status, code, message }`, where `message` says what the person should do.

## 9. Security and privacy

| Risk | Protection |
|---|---|
| Jira token leaks | Never sent to a client, encrypted at rest, never logged |
| Forged OAuth callback | Random single-use state, tied to workspace and user, 10 minutes |
| Tester abuses the admin's Jira access | Fixed operations only, fixed project, comments only on linked issues |
| Data crosses workspaces | Every server read is filtered by the workspace from the verified session or token, with tests for each tool |
| Stolen MCP token | Hashed, expiring, revocable, read-only, rate limited to 60 calls a minute |
| Sensitive data in an issue | Existing report sanitising, plus a preview before sending |
| Sensitive data in a screenshot | Password, code, email, phone and card fields are already masked. **Other text on the page is not**, so attaching is off by default and the preview shows the image. |
| Prompt injection from page text | Read-only tools, untrusted marking, size caps |
| Data goes to an AI provider | MCP is off until an admin turns it on, and the switch explains this |

Documents to update before release: `privacy-policy.md`, `store/listing.md`, `store/permissions.md`, `admin-console.md`, `supabase-backend.md`, `test-cases.md`.

## 10. Failure handling

| Case | Behaviour |
|---|---|
| Server secrets missing | "Jira is not set up on this server" |
| Refresh rejected | Connection marked `needs_reconnect`, admins see a banner |
| Project or permission removed in Jira | Message names it, admin re-picks on the Connectors page |
| Jira rate limit (429) | Wait for `Retry-After` once, then ask the user to retry |
| Timeout after sending a create | Link stays `unknown`, the user is asked to check Jira before retrying, so no silent duplicate |
| Attachment fails | Issue is kept, message says the screenshot was not attached, retry button |
| Double click or retry | Same request id returns the first result |
| Screenshot removed by retention | Issue is created without it, and says so |
| Offline | Button disabled with the reason. Nothing is queued. |

Each user can create at most 30 issues an hour. Atlassian's points-based quota applies to OAuth apps as a whole, so it is shared by all customers of the Bhramastra app.

## 11. Code layout

```text
supabase/
  functions/
    jira/index.ts             wiring only
    jira-callback/index.ts
    mcp/index.ts
    _shared/jira/             oauth, tokenStore, client, adf, issueService
    _shared/mcp/              protocol, auth, tools/<one file per tool>
  migrations/<date>_connectors.sql
src/
  backend/issueTracker.ts     calls the jira function
  bugreport/fingerprint.ts
  features/issues/            button and preview, used by export and regression
web/src/
  domain/connectors.ts
  application/ports.ts        ConnectorRepository
  infrastructure/             Supabase implementation
  features/connectors/
```

| SOLID principle | How it applies |
|---|---|
| Single responsibility | OAuth, token storage, Jira calls, document rendering and issue rules are separate modules |
| Open/closed | A new MCP tool is a new file and one registry entry. A new tracker adds an implementation. |
| Liskov substitution | A fake tracker replaces the Jira one in tests with the same behaviour |
| Interface segregation | The extension sees only preview, create and comment. Admin operations are a separate interface. |
| Dependency inversion | Handlers receive their dependencies, as `_shared/ciSuites.ts` does, so Vitest runs them without Deno |

## 12. Testing

| Level | Covers |
|---|---|
| Unit | Document rendering, fingerprint, token refresh race, every role and state, both MCP revisions |
| Database | RLS and server functions: wrong workspace, wrong role, revoked and expired tokens |
| End to end | Extension to function to a fake Jira server, including 401, 429 and timeout |
| Manual | A real Atlassian test site. MCP Inspector, Claude Code and Cursor against the deployed endpoint. |

## 13. Setup and deployment

Done once by the Bhramastra owner. Customers do none of it.

1. Create an OAuth 2.0 (3LO) app in the Atlassian developer console. Add the `jira-callback` URL and the scopes.
2. Turn on **Distribution**. Apps are private by default, and until then only the owner can connect. Users see an "unreviewed app" warning until Atlassian approves it.
3. Host the Admin Console (see `admin-console.md`), because Atlassian must return the admin to a real address.
4. Set function secrets: `ATLASSIAN_CLIENT_ID`, `ATLASSIAN_CLIENT_SECRET`, `CONNECTOR_TOKEN_KEY`, `ADMIN_CONSOLE_URL`.
5. Run the migration in the Supabase SQL Editor.
6. Deploy `jira`, then `jira-callback` and `mcp` with `--no-verify-jwt`.

A browser-based AI app needs its address in `MCP_ALLOWED_ORIGINS` (comma separated). Claude Code and Cursor send no `Origin` header and need nothing.

## 14. Delivery phases

| Phase | Content | Done when |
|---|---|---|
| 1 | Migration, Connectors page, Jira connect and settings | An admin connects a real site and saves a project |
| 2 | Create issue, preview, duplicates, screenshot | A tester files a failure from all three places |
| 3 | MCP server, tokens, read tools | Claude Code and Cursor answer "what failed?" |
| 4 | Write tools, OAuth for MCP | A sign-in-only client connects, and drafts arrive for review |

Each phase is its own pull request with documentation and tests.

## 15. Open decisions

| Question | Recommendation |
|---|---|
| Jira reporter: one workspace connection, or each tester connects | One connection. Zero tester setup. Per-person connection can be added later. |
| Does "MCP connector" mean AI tools reading Bhramastra | Yes, as designed here. |
| Jira Cloud only, or also Server and Data Center | Cloud only first. |
| Attach screenshots by default | No. |

## 16. Facts to verify while building

- The current Cloud paths for create-issue metadata (`/issue/createmeta/{project}/issuetypes`). The older combined endpoint is deprecated.
- Whether the attachment upload also needs the granular `write:attachment:jira` scope.
- Which AI apps accept a custom header today, especially hosted chat apps.
- Whether Supabase Auth can act as the OAuth server for Phase 4.

## Sources

- [Atlassian OAuth 2.0 (3LO) apps](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/)
- [Jira attachments API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/)
- [Jira rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting)
- [MCP transports, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)
- [MCP authorization, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [Claude custom connectors](https://claude.com/docs/connectors/custom/remote-mcp)
