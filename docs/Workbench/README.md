# API Workbench

A Postman-class API client in the Bhramastra Admin Console. Import, edit, sign in, send, debug, share and automate
API requests, and link a recorded browser step to an API test.

**Status:** R0 foundation started. The first slice adds
[shared request and execution schemas](../../packages/api-contracts/src/index.ts) and the
[workspace access migration](../../supabase/migrations/20261226090000_api_workbench.sql).
The migration defaults every workspace to disabled. An owner or admin can change
`workspace_settings.api_workbench` through the existing settings permissions. Future Workbench RPCs must
call `private.require_api_workbench` with the roles allowed by the operation.

The schemas cover saved HTTP requests, API key, bearer and Basic auth with secret references, runner capabilities,
stream events and execution outcomes. The [request compiler](../../packages/api-core/src/compile.ts) resolves
variables, validates the resolved HTTP URL and headers, and preserves duplicate query and header order. The
[runtime auth helper](../../packages/api-core/src/auth.ts) uses an injected resolver to prepare API-key, Bearer and
Basic credentials, and OAuth 2.0 tokens from an injected provider, in runner memory. The [single-request runner](../../packages/api-core/src/runner.ts) adds
destination approval, cancellation, a total deadline and bounded, redacted response events. A
[loopback fixture server](./06-test-strategy-stlc.md#3-fixtures) serves synthetic responses for runner tests.
An extension-local [browser runner](../../src/apiWorkbench/browserRunner.ts) uses Fetch for a single request
to an approved origin.

Owners and admins can enable API Workbench in **Features → Workspace features**. Once enabled, workspace
members can open **Testing → API Workbench** to validate a draft with a method, URL, ordered query and header
rows, draft variables, and an optional raw text body. The preview shows the resolved origin and request summary.
Drafts live in the page. The **Extension** pill in the header (or the **More actions** menu below 1280 px, along with **History** and **Save as…**) checks that a configured extension is reachable, uses the
same account, and can access Workbench in the selected workspace; it carries only the account and workspace IDs.
**Profiles** are named sets of variables (for example Development and Staging) kept in this browser for the workspace,
not saved with a request. Profile names cannot be blank, and deleting a profile asks for confirmation. A draft variable with a value wins over the profile's; an empty one (a saved request keeps
credential-named variables empty) lets the profile fill it. A profile never keeps a value for a credential-named variable
such as `token`: use Authentication and a secret for that.
**Send** runs the draft in the extension's browser runner and shows the status, headers and a text preview of the
body. The **Recent** list records the request snapshot that was sent (not whatever is open when the response arrives) and reopens all of its fields as an unsaved draft. The first send to a new address opens a window of the extension that asks the person to allow it; the choice is
kept for that account until it is removed under **Approved API destinations** in the extension's account menu.
Requests go without the browser's cookies, with text, form, multipart or binary bodies; redirects are not followed. Companion and
cloud transports are pending.

**Multipart and binary request bodies.** Under **Body**, choose **Multipart form** (ordered text and file parts, repeated names
allowed) or **Binary file** (one file). Text parts accept `{{var}}` and follow the same credential-name rule as headers and
query parameters. Picked files stay in the current browser tab only (up to 25 MB total) and are sent through the extension bridge
without ever being saved to Supabase, history or logs; Fetch generates the multipart boundary on Send, and the response pane's
**Request** tab shows part names, types and sizes without file bytes. Saved requests keep only part names, file name hints and
content types, so a teammate who opens a request with file parts sees **Choose file…** and picks their own file before sending.
Apply `20261230090000_api_saved_request_bodies.sql` before saving multipart or binary requests.

**Redirects and cookie jar.** Under **Settings**, you can configure **Follow redirects**, **Max redirects** (0–20) and
**Allow HTTPS → HTTP redirect downgrade**. The shared engine ([redirects.ts](../../packages/api-core/src/redirects.ts))
applies RFC 9110 method transitions (301/302 POST → GET, 303 → GET, 307/308 preserved), drops `Authorization`, `Cookie`
and credential-named headers on cross-origin hops, and checks destination approval on every hop. The **Redirects** tab
in the response pane lists every hop and dropped header. The **Cookies** drawer manages session-only cookies per
profile (masked until revealed, never saved to Supabase). Browser Fetch hides redirect and `Set-Cookie` headers and
drops custom `Cookie` headers today, so live redirect following and cookie-jar support are deferred to the Companion
and Cloud runners under [Spike S3](./spikes/s3-cookies.md) (Option B: no extra Chrome permission added).

The response's **Timing** tab shows the browser runner's wait for visible headers and the Console's separate elapsed
time. Phases the runner cannot measure, such as DNS, TCP, TLS, time to first byte and body transfer, show **Unavailable**.

**Hosted settings (admins).** Owners and admins see **Manage → Workbench hosted** with four tabs. **Secrets** stores values for
cloud and scheduled runs in Supabase Vault, per environment: you can set, replace and delete a secret, but the value is
write-only and nobody, including admins, can read it back; the list only says "Set on <date>". **Usage** shows requests sent,
run minutes and stored size per day, and notes that nothing is billed yet. **Retention** sets how long kept response bodies stay
(0 to 90 days; 0, the default, keeps none) and every change is in the activity log. **Domains** gives a DNS TXT record
(`_bhramastra-verify.<host>`) or a well-known file to prove you control a host, which will raise its rate limit for cloud runs;
proof lasts 30 days. What an admin can do: set, replace, delete secrets, change retention, start and remove proofs. What nobody
can do: read a stored value. Local runs keep using the secrets on each person's computer. To rotate the Vault key, use Supabase's
Vault key rotation for the project; values are re-encrypted by Supabase and need no change here. The cloud gateway and worker
that use these settings come with plans 09 and 12. Apply `20270102090000_api_hosted_secrets_usage.sql` first.

**Cloud runner (code only, not turned on).** A [cloud gateway](../../server/api/gateway/server.ts) streams a request's
events to the Console after checking the person's sign-in and workspace. A
[destination guard](../../packages/api-core/src/destinationGuard.ts) refuses private, loopback, link-local, metadata and
other internal addresses, resolves a name once and connects to the address it checked, and checks every redirect. A
workspace is limited to 5 requests per second to one host. The gateway's network connection and sign-in check are not
wired yet, so it refuses every request, and the egress firewall has not been verified. See
[Deployment and operations, section 10](./08-deployment-and-operations.md#10-cloud-gateway-r1-code-state).

**OAuth 2.0.** Choose **OAuth 2.0** under **Authentication**, then a grant: **Client credentials** (the extension gets a
token with the client ID and secret) or **Authorization code (with PKCE)** (you sign in once in a window the extension
opens). Enter the token URL (and the authorization URL for authorization code), the client ID, optional scopes, and the
*name* of the client secret; set its value with **Set secret…** (it is set for the token URL's address, which this also
allows). For authorization code, add the redirect URI shown under **Access token** to your OAuth client (**Copy**), then
**Get token**. Send uses the token as `Authorization: Bearer`, renews it before it expires, and if the API answers 401
it gets a new token and sends once more, saying so. **Clear token** forgets it. Tokens are kept in the extension's memory
only: they are never written to disk and are gone when you close the browser, so after a restart you sign in again
(authorization code) or the next Send gets a new token (client credentials). **Tokens on this computer** in the
extension lists them without values, with Remove. The password grant (discouraged by RFC 9700) is a third grant: **Get token** opens an extension window that asks for the user name and password once, sends them only to the token address, never saves them (only the token is kept, in memory), and warns you. Token addresses must be
`https:`. Apply `20261229090000_api_saved_request_oauth.sql` before saving OAuth 2.0 requests, and `20270105090000_api_oauth_password_grant.sql` before saving a password-grant request.

**Tests and kept values.** Under **Tests** a request can hold checks on the response (status, header, JSON value, JSON
Schema, response time, body text) and values to keep for later requests (for example a token from a login). They are saved
with the request. After **Send**, the response's **Tests** tab shows each check as Passed, Failed or **Not checked**; a check
that cannot run (the body was cut off, it is not JSON, a variable is not set, the pattern could be slow) is never counted as
passed, and the summary then says some checks could not run. Kept values are used as `{{name}}` in the next Send, below what
you typed. They live in the page's memory only: they are gone when you reload, sign out or switch workspace, and a credential
(a name or source such as `token`, `Set-Cookie`) is shown masked and masked if the API echoes it. The extension hides
credential headers, so take a token from the body, not from a header. A check cannot hold a pasted credential or compare a
credential header's value; use a `{{variable}}`. JSON Schema supports the common keywords, not `$ref`. Apply
`20261231120000_api_saved_request_assertions.sql` before saving a request with checks. See the
[plan](../plans/workbench/10-assertions-and-extraction.md).

**Authentication and secrets.** A request can use Bearer, API key (header or query) or Basic authentication. Under
**Authentication** you choose the type and the *name* of the secret (for example `token`); the value is never typed in
the Console. **Set secret…** opens a window of the extension where you type the value once. It is kept in the extension
on your computer, for that account, workspace and address only, and is sent only to that address with requests you send
from the Workbench. Setting it also allows the address. Each person sets their own value: a teammate who opens a shared
request sees "Not set" and sets theirs. Send stops and names a secret that is not set. Under **Approved API
destinations** in the extension, **Secrets on this computer** lists them (names and addresses, never values) with
Remove. Values are stored in the Chrome profile without encryption, like the sign-in session. Saved requests keep only
the secret's name, and the database refuses anything else. Needs an extension build with this feature: an older one
says "Update the Bhramastra extension". Apply `20261228090000_api_saved_request_auth.sql` before saving requests with
authentication. See the [design](../plans/2026-12-21-workbench-secrets-auth.md).
See the [Console Send design](../plans/2026-12-21-workbench-console-send.md).

**Importing requests.** Choose **Import…** (header or **More actions** menu below 1280 px, or Command Palette) to import
a **Swagger 2.0 / OpenAPI 3.0 / 3.1** JSON or YAML spec (file upload, paste, or URL fetch), a **Postman Collection v2.1**
JSON file (upload or paste), or a **cURL** command. Specs are parsed strictly in the browser (never uploaded to
Bhramastra servers), capped at 2 MB and 200 endpoints, and never follow external `$ref`s or run scripts. Server URLs
become `{{baseUrl}}`. Relative servers resolve against the document URL for **Fetch URL**. File and pasted specs with
relative servers need an absolute `baseUrl` before sending. New OpenAPI requests use names like `POST /pet`; tags and
Postman folders become folders (up to 5 nested levels under the target collection). Bearer, API key, and Basic schemes
map to secret names only. OAuth 2.0 client credentials and authorization code schemes import as OAuth 2.0 with their token and sign-in URLs and the scopes the operation needs; fill in the `client_id` variable and set the client secret. Other OAuth 2.0 flows import as a Bearer slot with a warning to supply an access token from the provider. Client secret values in a Postman collection are never imported.
Example tokens, passwords, and credential-named headers, query params, variables, multipart text fields, and JSON body string fields are
cleared before previewing. OpenAPI `multipart/form-data` / `application/octet-stream` and Postman `formdata` / `file` bodies
import as multipart or binary requests with empty file slots (basename hint only, never local paths). Nothing is saved until you confirm the preview; matching requests already in the target
collection default to skipped so re-importing does not overwrite edits. Fetching a spec URL uses the extension bridge
when connected (after origin approval, avoiding CORS) or a bounded no-cookie browser fetch otherwise. Each Send forwards
only the variables actually referenced by the request.

**Exporting requests.** From the request bar's **Copy cURL** button, **Request options** menu, or Command Palette, copy
the open request as a cURL command for **POSIX / Bash**, **PowerShell**, or **cmd.exe**. Secret references become
environment variable placeholders (`$TOKEN`, `$env:TOKEN`, `%TOKEN%`) with a leading comment listing what to set; secret
values are never emitted. From any collection or folder menu, choose **Export…** to download a **Postman Collection v2.1**
JSON file with nested folders, repeated headers, query params, bodies, and empty `{{variable}}` placeholders for secrets.

**Tabs and drafts.** Open up to 20 requests in tabs. Opening a saved request focuses its tab instead of replacing your
edits, and closing a dirty tab asks before discarding. Unsaved tabs, active selection, and response status summaries
are saved in this browser per user and workspace (debounced in `localStorage`, overflowing to `indexedDB` above 256 KiB);
secret values, file bytes, and response bodies are never stored. Reloading brings them back with a dismissible notice,
detaches any request deleted elsewhere as an unsaved copy, and flags any request with a newer revision so saving opens
the conflict view without auto-merging. Shortcuts: `⌘/Ctrl+T` new tab, `⌘/Ctrl+W` close tab, `Ctrl+Tab` /
`Ctrl+Shift+Tab` switch tabs, and arrow keys inside the tab list.

**Shared environments and allowed hosts.** Open the profile switcher in the header to pick a **Shared environment**
(workspace-wide, revisioned with conflict handling) alongside local **On this computer** profiles. Precedence is:
request variable with a value, then local profile, then shared environment; credential-named variables never take plain
values from a profile or shared environment (use `{secret: name}` slots and set values in the extension). Admins and
owners control each environment's **Runner** and **Allowed hosts** (exact host or `*.domain`, optional `:port`, never
bare `*`). The Console blocks sends outside the list and the extension enforces `host_not_allowed` before prompting for
destination approval (narrowing, never widening approval). Production environments show a warning banner on Send.
Choose **Share this profile** on a local profile to promote it into a shared environment (credential values are dropped).
Apply `20261231100000_api_environments.sql` before using shared environments.

To manage saved auth profiles, open **Environments & Profiles → Shared**, select an environment,
and use **Auth profiles**. Owners and admins can add or remove profiles and save the environment. Enter the slot
name from the local secret store to reference a credential. Apply `20261231110000_api_environment_auth_profiles.sql`
before enabling profile editing.

**Auth profiles and run overrides.** Shared environments can store named **auth profiles** (up to 20, 32 KiB total,
managed by owners and admins under `secret_ref.write`) holding secret slots only — never secret values and never nested
profile references. In a request's **Authentication** tab, choose **Profile** to reference a profile by name
(`{ type: 'profile', values: { name } }`); the Console resolves it against the active shared environment before sending
over the unchanged v1 browser bridge, while `packages/api-core` supports one-shot run `overrides` (`authOverride`,
`variablesOverride`, `extraHeaders`), mutable secret redaction (`createRedactor().addSecret(...)`), runner capability
flags (`cookieHeader`, `rawCapture`, `concurrentSends`), and in-process-only raw capture via `runner.executeRaw(...)`.
Apply `20261231110000_api_environment_auth_profiles.sql` before using environment auth profiles or saving profile-backed
requests. See [ADR-018](./09-decision-log.md#adr-018-auth-profiles-live-in-environments-and-raw-capture-is-in-process-only).

**Roles and activity log.** Apply `20261231090000_api_roles_and_activity.sql` to enforce the Workbench role matrix
(`private.api_role_allows`, mirrored in `packages/api-contracts/src/workbenchRoles.ts`) and write structured
`workbench.*` activity entries (IDs, names, revisions and changed field lists only — never URLs, headers, bodies or
variable values).

| Action | Tester | Reviewer | Admin / Owner |
| --- | --- | --- | --- |
| Run & edit requests (`request.run`, `request.write`) | Yes | Yes | Yes |
| Edit shared environment values (`environment.write`) | Yes | Yes | Yes |
| Author suites (`suite.write`) | Yes | Yes | Yes |
| Approve suites (`suite.approve`) | No | Yes | Yes |
| Change runner & allowed hosts (`environment.hosts`) | No | No | Yes |
| Change Workbench settings & secret refs (`settings.write`, `secret_ref.write`) | No | No | Yes |

**Saved requests.** The panel beside the editor lists collections, folders and requests. Save (Cmd or Ctrl+S) makes the
next revision; **Save as…** makes a new request; **History** lists every revision and restores one into the editor as
unsaved changes. Each row has a menu to rename, duplicate, move and delete. Everyone in the workspace sees the same
list, and every role can change it. A header or query value that looks like a credential is refused, and a variable
named like a credential is saved empty; use `{{name}}` instead. A request is limited to 256 KiB. If someone saved
first, a note lists what they changed and lets you load theirs, save yours after theirs, or save yours as a copy.
Apply the migration `20261227090000_api_saved_requests.sql` before using it. See the
[Saved requests design](../plans/2026-12-21-workbench-saved-requests.md).

**API suites.** **Testing → API suites** lists suites: an ordered list of saved requests, each pinned to the revision you
added (a later save of the request does not change the suite), and an optional CSV or JSON data file that runs the suite
once per row (columns become `{{data.column}}`; up to 1 MB and 1,000 rows, and a column named like a credential, such as
`password`, is refused: use a secret reference). Steps move with the Up and Down buttons. Every save is a new revision.
A reviewer, admin or owner who did not write a revision presses **Approve**; the approved revision stays approved while
others edit newer ones, and the editor says "Approved revision 4, you are editing revision 6." (A workspace with a single
member can approve its own work.) A step whose request was deleted is flagged and blocks approval. Running a suite is plan
12. Apply the migration `20270101090000_api_suites.sql` before using it. See
[ADR-020](./09-decision-log.md#adr-020-approval-pins-a-suite-revision-and-the-author-cannot-approve-it).

**Runs.** In an API suite, **Runs** has a **Run revision N** button (only an approved revision runs in the cloud). A run
shows live progress, which survives a reload, and can be cancelled; the result says whether a cancelled run had already
sent a request. A step that changes data (POST, PATCH, DELETE, or PUT unless marked safe to repeat) whose connection drops
after it was sent is marked **unknown** and is never sent again; the run needs attention. Each run is compared with the
last passing run of the same revisions. A schedule (every 5 minutes or more, approved revisions only) runs a missed window
once. Needs the migration `20270107090000_api_runs.sql`, a worker running `server/api/worker` and the cloud gateway
(plan 09); running on this computer needs the extension update (not built yet). See
[ADR-022](./09-decision-log.md#adr-022-postgres-is-the-run-queue-with-a-fenced-lease-and-an-unknown-outcome-for-writes).

Build the extension with `WXT_WORKBENCH_BRIDGE=1` and `WXT_ADMIN_URL` set to the exact Console origin. For the Console, use its configured
Chrome Web Store `WXT_EXTENSION_URL` or set `WXT_WORKBENCH_EXTENSION_ID` to the ID of the unpacked build under
`chrome://extensions`. The local Console and extension need to use the same Supabase project and account.

### Send history and kept response bodies

Every send is remembered on this computer: the extension keeps the last 50 (method, address without query values, status, time, runner).
If a person turns on **Keep response bodies on this computer**, the extension also keeps the body bytes in the browser database: 50 MB
in all, 7 days each, never in synced storage. A body that was kept completely downloads as the exact bytes under a safe file name;
over the cap the viewer says "Too large to keep" and offers no download. The Console never renders a body as HTML.

The **Sends** button opens History with two tabs. **Mine** lists this computer's sends and can share one, on purpose, with the
workspace. **Shared** lists what people shared (who and when), opens an entry as an unsaved draft, and lets the owner of an entry, or an
admin, delete it. The shared copy holds the same request snapshot a saved request holds (secret names, never values), the status, the
timings and the runner. A response body is stored only when the workspace allows it (`api_retention_days` above 0) and the sender ticks
"Include the response body"; the database keeps a reference with an expiry, and an expired body leaves the entry with "Body expired".
Uploading the body bytes to Storage is behind a port (`HistoryBodyUploader`) that has no real implementation yet, so the tick stays off
until the Storage bucket and the extension-to-Console hand-off of kept bytes are added. Migration `20270103090000_api_history.sql`
must be applied first.
## Send from this computer

When the Bhramastra companion is running, a **Send from** choice appears beside Send. **This computer** sends with Node
instead of the browser: any header (including Host and Cookie), a cookie jar per environment, every redirect hop,
HTTP/2 and DNS, TCP, TLS, first-byte and transfer time. **Compare runners** shows what each can do. You still approve
each address in the extension, and the companion refuses anything else, redirects included. If the companion stops
mid-send you see a tool error, not an API error. Secrets from the operating system keyring are not available yet
(see [spike S5](./spikes/s5-keyring.md)), so a request that needs a secret is not sent from this computer.
Details: [Companion](../companion.md#api-workbench-the-computer-runner).

## Spec Hub (Design & Build)

Under **Testing → Spec Hub** (shown when API Workbench is enabled for the workspace), teams can design and manage
OpenAPI 3.0/3.1 and Swagger 2.0 blueprints before writing code:

- **Import & starter blueprint:** upload a JSON/YAML file, paste text, fetch a spec URL, or start from the built-in `/api/login` blueprint.
- **Automatic validation:** checks structure, required `info` fields, paths, duplicate `operationId`s, undeclared path parameters, missing security schemes, invalid status codes, external `$ref`s (skipped safely), and credential-like example values.
- **Dual-mode editor:** edit endpoints visually in **Structured blueprint** mode or switch to **OpenAPI source (YAML / JSON)** with live validation, format conversion, download, and immutable revision history (`Rev 1`, `Rev 2`, …).
- **Version comparison & breaking change detection:** compare any two revisions to classify breaking, warning, and non-breaking changes, including likely field renames (such as `userId` → `customerId`).
- **Impacted test cases:** scans workspace saved requests and API suites to pinpoint requests whose URL, query/header parameters, request body fields, JSONPath/JSON Schema/body assertions, or extractions are impacted by a spec change.
- **Automatic test case generation:** generates validated happy-path (`2xx`), negative validation (`400`/`422`), and unauthorized (`401`/`403`) request drafts (credential fields cleared) and saves them straight into a target collection.

Specifications are currently stored per workspace in this browser (`localStorage`) behind the `SpecHubRepository` port so a Supabase-backed team adapter can replace it later.

## Native Git (Version Control & CI)

Under **Testing → Native Git** (shown when API Workbench is enabled for the workspace), teams can maintain API
requests, collections, OpenAPI specs, environments, and suites in human-readable **JSON or YAML** files with a
Git-native workflow:

- **GitHub, GitLab & Azure Repos integration:** auto-parses HTTPS/SSH URLs (including nested GitLab groups,
  GitHub Enterprise, `dev.azure.com`, and `*.visualstudio.com`), builds branch/commit/PR links, and connects via
  official REST APIs using a **session-only** personal access token kept strictly in browser memory (never persisted).
- **Files & Changes:** browse, create, delete, inline-edit, convert between YAML and canonical JSON, sync workspace
  items, export a portable bundle, and commit with automatic **secret scanning** that blocks hardcoded credentials
  without echoing their values.
- **Branch management:** create, switch (with uncommitted-changes guard), rename, and delete branches; protected
  branches such as `main` cannot be deleted, renamed, or hard-reset.
- **Change comparison:** unified line-by-line LCS diff between working tree and HEAD, branch vs branch, or commit vs commit.
- **Pull request workflow & CI pipeline:** raise PRs / MRs, record reviews (`Approve`, `Request changes`, `Comment`),
  perform three-way merges with conflict detection, and automatically execute post-merge validation checks (secret scan,
  JSON/YAML syntax, request/assertion contracts, and suite readiness).
- **History & Rollback:** inspect commit timelines and diffs, restore any single file from a historical commit, create
  a non-destructive revert commit, or reset a non-protected branch to an earlier commit.

Repository state is stored per workspace in this browser (`localStorage`) behind the `NativeGitRepository` port so a
server or companion Git adapter can replace it later.

## Mock Servers (1.5) & Simulator (1.6)

The Admin Console includes **Mock Servers** (`#/mock-servers`) and **Simulator** (`#/simulator`) for testing APIs and
microservices before real backends are ready. Both run on pure engines in `packages/api-core/src/mockServer/` and can
also be served at live local HTTP URLs with `pnpm mock:server` (`server/api/mockServer/`).

- **Mock Servers (`1.5`):**
  - **Swagger / OpenAPI generation:** import from Spec Hub or paste OpenAPI 3.x / Swagger 2.0 YAML/JSON to generate
    routes with success, failure, and timeout presets automatically.
  - **Custom responses & presets:** edit status, headers, and JSON/text bodies, and switch quickly between success,
    failure, and timeout presets.
  - **Dynamic test data:** `{{uuid}}`, `{{randomInt(min,max)}}`, `{{randomFloat(min,max)}}`, `{{timestamp}}`,
    `{{isoDate}}`, `{{randomEmail}}`, `{{randomName}}`, `{{randomBool}}`, `{{pick(...)}}`, `{{sequence(PREFIX)}}`,
    plus request-echo tokens (`{{req.params.*}}`, `{{req.query.*}}`, `{{req.headers.*}}`, `{{req.body.*}}`) and
    `{{state.*}}`.
  - **Conditional responses:** ordered rules matching headers, query params, path params, JSON body paths, or Simulator
    state (`equals`, `not_equals`, `contains`, `exists`, `gt`, `lt`, `regex`).
  - **Artificial delay & timeout simulation:** per-route/rule delay (with optional jitter) and simulated timeouts.
  - **Request history:** filterable call log with redacted sensitive headers, matched route/rule, latency, and payloads.
- **Simulator (`1.6`):**
  - **Multi-service environment:** simulate coordinated dependent services (starter *Order Service Ecosystem*: Order →
    Payment, Inventory, Delivery, Notification) routed by base path prefix.
  - **Service fault modes:** switch each service between `Healthy`, `Slow` (configurable delay, e.g. 10 s), `Degraded`
    (error rate %), `Down` (503), and `Timeout`.
  - **Stateful scenarios & flow runner:** maintain shared state across requests, mutate state from route actions (`set`,
    `increment`, `decrement`, `delete`), apply one-click scenario presets (*Payment OK → Inventory unavailable*,
    *Delivery 10s slow*, *Notification down*, *Payment timeout*), and run orchestrated multi-step checkout flows.
- **Live HTTP URL:** run `pnpm mock:server [--port 4010] [--config exported.json]` to expose `/mock/<slug>/...` and
  `/sim/<envSlug>/<serviceBasePath>/...` on `127.0.0.1`, plus loopback control endpoints (`/__bhramastra__/status`,
  `/history`, `/state`, `/config`, `/reset`).
  - **Who can control it:** the command line, and the Admin Console at `http://localhost:5174` or
    `http://127.0.0.1:5174`. A website in your browser cannot read the history or change the configuration. If your
    Console is elsewhere (a deployed one), restart with `pnpm mock:server --allow-origin https://console.example.com`
    (repeat the flag for more), or set `BHRAMASTRA_MOCK_ALLOWED_ORIGINS` (comma-separated). The `/mock` and `/sim`
    endpoints stay open to every origin. With `--host 0.0.0.0`, any program on your network can use the control
    endpoints.

## The plan in one view

```mermaid
flowchart LR
  UI["Console: Workbench"] -->|"same computer"| Ext["Extension runner"]
  Ext --> Comp["Companion runner<br/>(full fidelity)"]
  UI --> GW["Cloud gateway<br/>(public hosts only)"]
  UI --> DB["Supabase"]
  DB --> WK["Workers<br/>(Postgres queue)"]
  CI["CLI in CI"] --> DB
  Core["One engine: packages/api-core"] -.-> Ext & Comp & GW & WK & CI
```

- One TypeScript engine runs in every runner. A runner says what it can do before a request is sent.
- Local and private APIs run on the user's computer, in the extension by default, with no Bhramastra server in
  between.
- The cloud runner reaches public hosts only, through a destination guard and an egress firewall.
- PostgreSQL is the only queue. Managed containers host the gateway and workers. Redis and Kubernetes wait for
  measured need.
- Secrets are references. Imported scripts are kept but not run until a real sandbox exists.

## API evidence (R3, in progress)

For a recorded browser step the Console can suggest which API operations the browser called, say why, and let you
confirm the match. Suggestions never use the values the browser sent (tokens, ids, cookies): a draft request is built
from the spec's own examples, and nothing is saved until you save it. Only a link a person confirms counts toward the
Coverage view. The suggestions need the extension to share the calls of a step; until browser capture exists the page
says "Needs capture". See [plan 16](../plans/workbench/16-evidence-browser-to-api.md).

## Documents

| #   | Document                                                       | Read it for                                                                |
| --- | -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 00  | [Original proposal](./00-original-proposal.md)                 | The starting point, unchanged                                              |
| 01  | [Review and corrections](./01-review-and-corrections.md)       | What changed from the proposal and why                                     |
| 02  | [Requirements](./02-requirements.md)                           | Personas, numbered requirements, NFRs, acceptance criteria, open questions |
| 03  | [High-level design](./03-architecture-hld.md)                  | Blocks, runners and capabilities, flows, threat model, capacity            |
| 04  | [Low-level design](./04-design-lld.md)                         | Packages, SOLID, interfaces, state machines, API, database                 |
| 05  | [Development lifecycle](./05-sdlc.md)                          | Releases, definitions of ready and done, CI, rollout, risks                |
| 06  | [Test strategy](./06-test-strategy-stlc.md)                    | STLC phases, levels, fixtures, traceability, defects                       |
| 07  | [Agent work plan](./07-agent-work-plan.md)                     | Workstreams, path ownership, waves, briefs, integration                    |
| 08  | [Deployment and operations](./08-deployment-and-operations.md) | Hosting stages, images, observability, recovery                            |
| 09  | [Decision log](./09-decision-log.md)                           | ADR-001 to ADR-020                                                         |
| 10  | [CLI, Git packs and CI](./10-cli-and-ci.md)                    | Running a suite in CI, the pack format, exit codes, templates               |

**Reading order:** builders read 01 → 02 → 03 → 04 → 07. Testers read 02 → 06. Operators read 03 → 08.

## Words used here

| Word          | Meaning                                                                              |
| ------------- | ------------------------------------------------------------------------------------ |
| Definition    | A saved request: method, URL, headers, body, auth, checks                            |
| Revision      | An immutable saved version of a definition, environment or suite                     |
| Execution     | One send of one request, interactive                                                |
| Run           | One run of a suite, with steps                                                       |
| Runner        | Where a request is sent from: Browser, Computer, Cloud or CI                         |
| Capability    | Something a runner can or cannot do, such as forbidden headers or phase timing       |
| Pack          | A suite and its requests as files in Git, for the CLI                                |
| Evidence link | A reviewed link between a recorded browser step and an API operation, request or run |
