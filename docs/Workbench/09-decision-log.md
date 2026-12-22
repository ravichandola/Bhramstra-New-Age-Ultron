# Decision log

Short architecture decision records. A decision changes only by a new record that replaces it.

| ADR | Decision | Status |
| --- | --- | --- |
| 001 | One engine, many runners, ports and adapters | Accepted |
| 002 | The console talks to the extension directly | Accepted, confirmed by spike S1 |
| 003 | The browser runner is the default; the companion is for full fidelity | Accepted, confirmed by spikes S2 and S3 (Option B: redirects/cookies deferred to Companion/Cloud) |
| 004 | PostgreSQL is the only queue until measured triggers | Accepted |
| 005 | Managed containers before Kubernetes | Accepted |
| 006 | The cloud runner uses a destination guard and an egress firewall | Accepted |
| 007 | Imported scripts are not run until a microVM sandbox exists | Accepted |
| 008 | Two variable profiles: `postman` and `native` | Accepted |
| 009 | Secrets are references; values live in runner-side stores | Accepted |
| 010 | Immutable revisions; approval pins a revision | Accepted |
| 011 | Fetch with NDJSON for every stream | Accepted |
| 012 | The Workbench is enabled per workspace, checked on the server | Accepted |
| 013 | Extension points for security testing (WB-EXT-01 to 10) | Accepted |
| 014 | Console Send: a port per execution, destination approval in an extension window | Accepted |

## ADR-001: One engine, many runners

**Context.** Requests must behave the same in the browser, on the companion, in the cloud and in CI.
**Decision.** `packages/api-core` holds all behaviour and depends only on ports. Each runner supplies adapters. A
shared contract suite checks every runner.
**Consequences.** Behaviour is fixed in one place. Runner differences are explicit capabilities. The engine may use
only APIs available in both browsers and Node.

## ADR-002: Direct console–extension channel

**Context.** A server relay would carry private bodies through Bhramastra, add a stateful service and add latency.
The existing web-run queue checks every 5 seconds.
**Decision.** Add `externally_connectable` for the console origins. The console calls `chrome.runtime.connect`. The
extension checks origin, user and destination approval. A server relay is kept only for a console opened in a
browser without the extension.
**Consequences.** Local sends take milliseconds and stay on the computer. The console origins are set at build time.
A cross-site scripting bug in the console could drive the bridge, so destination approval in the extension's own UI
and the console's strict CSP both matter.

## ADR-003: Browser runner by default

**Context.** The extension can already call any host. The companion requires an install.
**Decision.** The browser runner is the default. The companion runner is offered when a request needs what a browser
cannot do.
**Consequences.** Most users install nothing extra. The UI must explain the capability gaps before sending. Per
[Spike S3](./spikes/s3-cookies.md) (Option B), `wxt.config.ts` does not add `declarativeNetRequest`, so the browser
runner keeps `redirectHops: false` and `cookieJar: false`; redirect following and cookie-jar traffic run in the
Companion and Cloud runners.

## ADR-004: PostgreSQL queue

**Context.** A job is a whole run. The expected load is a few thousand claims a day.
**Decision.** `private.api_jobs` with `FOR UPDATE SKIP LOCKED`, leases and fencing, behind a `JobQueue` port. No
Redis.
**Consequences.** One source of truth, no outbox and no reconciler. Revisit on the triggers in
[deployment](./08-deployment-and-operations.md#2-stages-and-when-to-move-on).

## ADR-005: Managed containers first

**Context.** Two services, a small team, a need for egress control.
**Decision.** Azure Container Apps with its own network and an egress firewall for pilot and v1.
**Consequences.** Less to operate. A move to Kubernetes later keeps the same images.

## ADR-006: Destination guard

**Context.** A hosted runner that sends to user-supplied URLs is an SSRF target.
**Decision.** Resolve once, check every address against the blocked ranges, connect to the checked address, check
again on each redirect, and block private ranges again at the network firewall.
**Consequences.** Hosted requests cannot reach private networks; users with private APIs use the local runners or
CI.

## ADR-007: No script execution before a sandbox

**Context.** Postman scripts are arbitrary JavaScript from files of unknown origin. Node `vm` is not a boundary.
**Decision.** Keep and show scripts, flag them, and run none until R4. Then run only a documented `pm.*` subset
inside a gVisor or Firecracker sandbox with brokered network access.
**Consequences.** Some imported suites need manual changes in R1–R3. The import report says which.

## ADR-008: Variable profiles

**Context.** Postman's resolution order and its handling of missing variables differ from what a strict native suite
needs.
**Decision.** Collections carry `profile: 'postman' | 'native'`. Imports start as `postman`.
**Consequences.** Imported suites behave as they did in Postman. Native suites fail early on missing values.

## ADR-009: Secrets as references

**Decision.** Definitions and environments store `{ secret: key }`. Values come from extension session memory, the
companion keyring, Supabase Vault or CI variables, just before sending.
**Consequences.** Git packs and exports are safe to share. A run on a new runner asks for secrets once.

## ADR-010: Immutable revisions

**Decision.** Every save creates a revision. Runs and approvals point at revisions with a content hash.
**Consequences.** Results are reproducible and auditable. Storage grows with edits; old unused revisions can be
pruned later by policy.

## ADR-011: Streams over fetch

**Context.** `EventSource` cannot send `Authorization`.
**Decision.** NDJSON over `fetch` for sends and run events, with a `seq` cursor for resuming.
**Consequences.** One client implementation. Proxies in front of the gateway must not buffer these routes.

## ADR-012: Server-side enablement

**Decision.** `workspace_settings.api_workbench`, checked in every RPC and gateway route.
**Consequences.** Turning the feature off stops all Workbench calls, not only the page. If per-person feature switches land on `main` first, the Workbench adds an `apiWorkbench` entry there too (open question Q6); the workspace setting stays the server-side switch.

## ADR-013: Extension points for security testing

**Context.** [Security testing](../Security/README.md) will send its requests through this engine instead of a second
one ([SEC-ADR-001](../Security/06-decision-log.md#sec-adr-001-a-layer-on-the-workbench-engine)). It needs to send one
request as several users, read the full exchange, add assertion types and queue its own jobs. Adding these after R1
and R2 are built would mean changing the request model and the queue.
**Decision.** Build the extension points WB-EXT-01 to WB-EXT-10 with the releases they name: auth profiles and
overrides, full exchange for trusted callers, open assertions, auth profile per step, open job kinds, extra
capabilities, environment kind, runtime redaction values, and readable operations.
**Consequences.** A little more design work in R1 and R2. The security module plugs in without a rewrite. Any later
change to `ExecuteInput`, the assertion registry or the job table needs a security review.

## ADR-014: Console Send over a port, with approval in the extension

**Context.** Console Send must show progress, wait for a person's approval, cancel, and survive an MV3 worker that
can stop. A Console that could approve its own destinations would let a script injected into the Console send
anywhere. Full design: [Console Send](../plans/2026-12-21-workbench-console-send.md).
**Decision.** One `runtime.connect` port per execution. The extension re-checks the sender, the account, the
workspace and the Workbench switch, then asks in its own popup before the first send to a destination. The approval
is kept per account and origin until removed. Approval happens before the request deadline starts. Only a definition
without secrets, files or credentials crosses the bridge, within fixed size limits.
**Consequences.** A Console script can send to destinations already approved, with any method and body. The strict
CSP, per-origin approval and requests without cookies reduce this risk. Executions do not survive a worker restart;
the Console shows them as interrupted and never resends.

## ADR-015: Saved requests keep variables, never credential values

**Context.** Saved requests are shared with the workspace and stored in Supabase. Secrets and credentials are not
designed yet. Full design: [Saved requests](../plans/2026-12-21-workbench-saved-requests.md).
**Decision.** A saved request holds its definition and its request variables. The Console refuses a literal value in a
header or query row whose name looks like a credential (for example `Authorization`, `api_key`) and saves a
credential-named variable with an empty value. A reference such as `{{token}}` or `Bearer {{token}}` is allowed. Every
role can create, edit, rename, move, duplicate and delete; delete is soft and logged. Content is limited to 256 KiB in
the Console, with a 288 KiB backstop in the database. Every save is an immutable revision; a save names the revision it
started from and a newer one returns a conflict as data, which the person resolves in the editor.
**Consequences.** Non-credential variable values and definitions now leave the browser for Supabase; the privacy policy
says so. The credential rule is a guard in the Console, not a database check, so a changed client could still write a
credential: the database limits size and shape only. Secret references arrive with environments (ADR-009).

## ADR-016: Secrets live in the extension of each person

**Context.** Saved requests need real authentication (Bearer, API key, Basic) without secret values ever reaching
Supabase or the Console. Full design: [Secrets and auth](../plans/2026-12-21-workbench-secrets-auth.md).
**Decision.** A saved request names the secret it uses, for example `{type: 'bearer', values: {token: {secret: 'token'}}}`.
A secret name is lower-case and short (`^[a-z][a-z0-9_]{0,39}$`), so a pasted token fails the pattern in the Console and
in the database. The value is typed once, in an extension window, and kept in the extension's local storage per
account, workspace, destination origin and name. A secret is only ever attached to a request to the origin it was set
for. Setting a secret also approves that address. The value never crosses the bridge: the Console sends the name, and
the extension looks the value up after its own access checks, compile and destination approval. Two new one-shot
messages (`SECRET_STATUS`, `SECRET_SETUP`) return names and open the window; the bridge version stays 1. Values are
not shared with teammates: each person sets their own.
**Consequences.** A teammate who opens a shared request sets the secret once. Values are stored unencrypted in the Chrome
profile, like the sign-in session. A script injected into the Console could send authenticated requests as the person to
addresses where they approved the destination and set that secret; it cannot read a value or send it elsewhere.
Team-shared secrets (Supabase Vault) and auth profiles on collections or environments (WB-EXT-01) come later with the
same references.

## ADR-017: OAuth 2.0 runs in the extension and tokens stay in memory

**Context.** Requests need tokens from an OAuth 2.0 provider, not only a value typed once. Full design:
[OAuth 2.0](../plans/2026-12-21-workbench-oauth.md).
**Decision.** Two grants in R1: client credentials, and authorization code with PKCE (S256). The token request runs in
the extension's service worker, never in the Console. A saved request holds the settings only (grant, token URL,
authorization URL, client ID, scopes, `audience`, how the client authenticates) and the client secret's name, like any
other secret ([ADR-016](#adr-016-secrets-live-in-the-extension-of-each-person)). The client secret is set for the token
URL's origin, and that origin must be approved. The sign-in uses `chrome.identity.launchWebAuthFlow` from an extension
window; each customer adds `https://<extension-id>.chromiumapp.org/workbench-oauth` to their OAuth client. Access and
refresh tokens are kept in `chrome.storage.session`, per account, workspace, API origin and settings: memory only,
never written to the Chrome profile, gone when the browser closes. Tokens are renewed early, one renewal at a time. On
a 401 the runner renews once and sends again, only when the token came from the cache and the body can be repeated, and
it says so. Token addresses must be `https:` (or loopback `http:`); the token request does not follow redirects, sends
no cookies, times out at 15 s and reads at most 64 KB. The Console only ever sees a status. The password grant is not in
R1 (WB-EXE-05b, R2). The only extra token parameter is `audience`.
**Consequences.** After a browser restart an authorization-code user signs in again and a client-credentials request
gets a new token by itself. We chose this over storing a refresh token on disk, which could be read by malware or another
person on the same computer account. The bridge version stays 1 with three new one-shot messages (`OAUTH_STATUS`,
`OAUTH_START`, `OAUTH_CLEAR`); an older extension answers `incompatible`. The Browser runner shows only "wait for
response headers" timing, as before. Migration `20261229090000_api_saved_request_oauth.sql` lets the database accept the
new auth shape and refuses token-like values in the URLs.
A client-credentials token is attached to any API address the person approved that the request names; only the token address is tied to the client secret. Authorization code asks for the API address in its sign-in window. Asking once per pair of token address and API address for client credentials is a follow-up.

## ADR-018: Auth profiles live in environments and raw capture is in-process only

**Context.** Security testing ([ADR-013](#adr-013-the-security-module-is-built-on-the-workbench)) needs to replay the
same saved request under different identities, supply one-shot overrides without mutating definitions, capture full
unredacted exchanges inside trusted runners, and mask secrets obtained mid-run. See
[Plan 07](../plans/workbench/07-auth-profiles-and-overrides.md).
**Decision.**
- **Named auth profiles (`WB-EXT-01`)** are stored on immutable environment revisions (`api_environment_revisions.auth_profiles`,
  max 20 entries / 32 KiB, edited under `secret_ref.write`). Each profile is a concrete auth config (`none`, `bearer`,
  `api_key`, `basic`, or `oauth2`) holding secret-name slots only; profiles cannot reference other profiles (no cycles).
  Saved requests may store `{ type: 'profile', values: { name } }`. Profile names match `^[a-z][a-z0-9_-]{0,39}$` so
  pasted tokens fail validation in both Zod and PostgreSQL.
- **Resolution and overrides (`WB-EXT-02`).** `compileRequest` and `Runner.execute` resolve auth in order:
  `overrides.authOverride`, then the request's named profile, then the request's own auth. Unknown profiles fail closed
  with `config_error auth_profile_not_found` before destination approval or transport. `variablesOverride` overrides
  `scopes.local` and `extraHeaders` are validated and appended for that single execution only.
- **Bridge v1 unchanged (`WB-EXT-03`).** `workbenchExecuteSchema` and `bridgeAuthSchema` are unchanged — no `rawExchange`
  flag and no `profile` variant cross the browser bridge. The Console resolves profile auth against the active shared
  environment before sending over the bridge. In-process trusted callers invoke the separate `runner.executeRaw(...)`
  method, which returns `{ ...result, rawExchange }` while still emitting only redacted events to the `EventSink`.
- **Capabilities and late-learned secrets (`WB-EXT-07`, `WB-EXT-09`).** `capabilitiesSchema` adds `cookieHeader`,
  `rawCapture`, and `concurrentSends` defaulting to `false` (browser runner reports `false`, `true`, `true`).
  `createRedactor()` exposes `addSecret(value)` so tokens obtained mid-run (such as OAuth 401 renewal or cookies) are
  masked in all subsequent headers, redirect URLs, previews, and error names.
**Consequences.** Existing extension builds continue to parse v1 bridge messages without breaking changes. Migration
`20261231110000_api_environment_auth_profiles.sql` must be applied before saving environment auth profiles or
profile-backed requests.

## ADR-019: Single-send checks run in the Console; suites run them in the runner

**Context.** Plan 10 adds checks and extractions to a request. Running them in the extension would need a new bridge
message, an extension release and run variables kept in an MV3 service worker that can stop. See
[plan 10](../plans/workbench/10-assertions-and-extraction.md).
**Decision.**
- Checks and extractions are saved beside `definition` (`assertions`, `extractions`), not in it, so an older extension that
  checks the definition strictly can still send. They are left out when empty, so an old revision keeps its content hash.
- For a single Send they run in the Console through one pure function, `checkResponse` in `packages/api-core`
  (extract, mask, then evaluate; output never carries a secret). The suite runner (plan 12) calls the same function in
  process.
- Values taken from responses are kept in page memory only and fill `{{name}}` at Send below typed values. Credential-named
  values are masked in the page, and the runner masks them if a later response echoes them.
- A check that cannot run is `not_checked`, and a summary with any `not_checked` is `needs_attention`, never `passed`.
  An empty list reports `total: 0`.
- Header checks on credential headers allow only `exists`; a literal that looks like a credential is refused in header
  values, JSON values and body text. The regex guard is deliberately strict: a pattern it cannot prove cheap is not run.
**Consequences.** Streamed preview chunks can show a fresh token before the response completes; runner-side extraction
removes that gap later. Registered extra check types are runtime-only and cannot be saved. Migration
`20261231120000_api_saved_request_assertions.sql` must be applied before saving requests with checks.

## ADR-020: Approval pins a suite revision, and the author cannot approve it

**Context.** Plan 11 adds suites that CI and schedules will run. [ADR-010](#adr-010-immutable-revisions) already says
revisions are immutable and approval pins one. See [plan 11](../plans/workbench/11-suites-and-approval.md).
**Decision.**
- `api_suites.approved_revision` points at one `api_suite_revisions` row; saving never moves it, so CI keeps the approved
  version. Approval is stamped on the revision once (approver, time) and cannot be changed.
- The approver cannot be the author of that revision (judged per revision, not per suite). Instead of an admin setting, a
  workspace with a single member may approve its own work, since nobody else could: nothing to configure.
- Steps pin `requestId` and `requestRevision`, never the head. A step whose request was deleted stays in the suite,
  flagged on open, and blocks approval.
- Data rows live in the revision (1 MB, 1,000 rows, 50 columns). Column names are identifiers and must not look like a
  credential (same rule as variable names); the message points to secret references.
- Reading uses the `request.run` action, saving `suite.write`, approving `suite.approve` (plan 06 matrix). Activity entries
  carry the suite id and revision only.
**Consequences.** Migration `20270101090000_api_suites.sql` must be applied before the page works. A revision that is
approved and later has a request deleted stays approved; the runner (plan 12) must treat a missing request as a failed step.

## ADR-022: Postgres is the run queue, with a fenced lease and an unknown outcome for writes

**Context.** Plan 12 runs suites in the cloud and on the Computer, survives restarts and must never repeat a write whose
outcome is not known. See [plan 12](../plans/workbench/12-runs-worker-and-schedules.md) and [ADR-004](#adr-004-postgres-is-the-queue).
**Decision.**
- `api_jobs` is claimed with `for update skip locked`, a 60 s lease and `attempt` as a fencing token. Every worker write
  (heartbeat, record, finish) must carry the current attempt on an unexpired lease, or it is rejected. After 3 lost leases
  the run fails with the verdict needs attention. Cloud functions are granted to the service role only; local ones check the
  job owner.
- The runner records `pending` with `sent = true` the moment `onSent` fires. After a restart, a `pending` and sent step is
  `unknown` for a write and failed for a read; it is never sent again. A read that never left may be tried once more.
  Verdict ranking: cancelled, needs attention, failed, passed.
- Schedules are "every N minutes" (5 to 10,080), not cron: a cron expression cannot be checked for a 5 minute minimum
  without a parser in the database. `api_schedule_tick` runs due schedules once and moves to the first slot after now.
- Values extracted by earlier steps are in worker memory only (they can be credentials), so a resumed run continues
  with later steps lacking them, which fail as missing variables rather than guess.
- Events and rows hold ids, statuses, timings and hashes; a database check refuses event data with keys like body, headers, token.
- Steps are keyed by data row too (`row_index`), which the plan's key did not have. `api_artifacts` is created with
  `if not exists` because plan 15 may create the same table.
**Consequences.** Migration `20270107090000_api_runs.sql` must be applied before merging. The cloud gateway (plan 09) must
supply the request loader and transport to the worker.

## ADR-023: The CLI is a pack reader with its own small loop, and CI results are a redacted summary

**Context.** Plan 13 runs approved suites in CI. Plan 12's suite runner was not available when the CLI was built.
See [plan 13](../plans/workbench/13-cli-git-pack-ci.md).
**Decision.**
- A pack is files: `pack.json` (`manifestVersion`, read at N and N-1), requests, suites, environments (secret names only)
  and CSV data. Names come from ids and keys are sorted. A checker refuses credential-like values; `run` refuses a pack
  that fails it.
- Secrets come only from `BHRAMASTRA_SECRET_<NAME>`; a missing one is exit 2 before any send. A CI token comes only
  from `BHRAMASTRA_CI_TOKEN`, never an argument.
- The CLI runs steps in a small sequential loop (`server/api/cli/localRun.ts`) over the shared runner, with a Node
  `fetch` transport. Plan 12's runner replaces it behind the same `RunSuiteLocal` signature. A non-idempotent request
  lost after sending is `unknown` and never retried.
- Nothing in the CI-token endpoints accepted a result, so one RPC `ci_publish_api_run` (service role only) and the Edge
  Function `ci-api-publish` store a summary as an activity entry: totals, outcome and failing step ids. Unknown keys are refused.
**Consequences.** Migration `20270108090000_api_ci_publish.sql` and the function must be deployed before `--publish` works.
Multipart and binary bodies, OAuth 2.0 and cookies are not supported by the CLI until plan 12 or a later plan.
## ADR-017 addendum: the OAuth 2.0 password grant asks for the password once and never keeps it

**Context.** Some providers offer only the password grant (RFC 6749 section 4.3). RFC 9700 discourages it, because the
app handles the person's password. Requirement WB-EXE-05b; plan [17 item A](../plans/workbench/17-r4-parity.md).
**Decision.** A third grant, `password`, next to the two of [ADR-017](#adr-017-oauth-20-runs-in-the-extension-and-tokens-stay-in-memory).
The saved settings are the same shape and gain no field: there is nowhere to put a user name or password. **Get token**
opens the extension window, which shows a warning that RFC 9700 discourages the grant, where the password goes (the
token address) and two fields. The window sends the two values once to the service worker in a message from the
extension's own page, and empties the password at once. The worker sends them in the one token request and keeps only
the tokens, under the existing in-memory rules. They are not in the pending entry, storage, logs, events, errors, the
bridge replies or the Console; a provider's error text is masked of both values. A refused password leaves the window
open to try again. The refresh token renews the access token later, so the password is not asked again until the
refresh token is refused. The client secret is optional (a public client) and, when named, set for the token address
like the other grants. No authorization URL is used. Importers still keep a Postman password grant as "needs manual setup".
**Consequences.** The bridge version stays 1 and gains no message; the extension gets one internal page message,
`BHRAMASTRA_WORKBENCH_OAUTH_PASSWORD`. Migration `20270105090000_api_oauth_password_grant.sql` replaces
`private.api_oauth2_values_ok` so the database accepts the grant; it must be applied before merging, and needs a
security review (it handles a password in the extension).
## ADR-020: Hosted secrets are write-only and reach Vault through three private functions

**Context.** Plan 14 stores secret values for cloud and scheduled runs. See
[plan 14](../plans/workbench/14-hosted-secrets-usage-retention.md).
**Decision.**
- Values live only in Supabase Vault. The database keeps names (`private.api_secret_refs`) and the Vault id.
- Only `private.api_vault_put`, `api_vault_get` and `api_vault_remove` name the vault schema. Tests run without Vault by
  replacing those three functions with a fake; a test fails if anything else in the migration names Vault.
- `api_secret_set`, `api_secret_list` and `api_secret_delete` are for owners and admins (`secret_ref.write`) and never return a
  value, even to the person who set it. Errors from Vault are replaced by a fixed sentence so a value cannot leak through them.
- `api_secret_resolve` is the only function that returns values. Only the service role can run it (the hosted worker). It logs
  the name and run of each resolution and returns the names it could not find, so a run stops before sending.
- Usage is per workspace per day, added by the service role. With retention 0 no stored bytes are counted.
- Proof of domain control: a random token with DNS TXT and well-known instructions. The gateway reports the result through a
  service-role function; a pass lasts 30 days.
**Consequences.** Migration `20270102090000_api_hosted_secrets_usage.sql` must be applied before the Workbench hosted page
works, and the hosted project must have Vault enabled. Until plans 09 and 12 exist, nothing calls the resolver, usage or proof
recording. `api_retention_cleanup` deletes from `private.api_artifacts` (workspace_id, created_at, bytes) once plan 15 creates it.
## ADR-020: The Computer runner sends through the companion; approval stays in the extension

**Context.** Plan 08 adds a second runner with undici on the person's computer. The Console is not trusted, and the
companion's own allowed-address list is for testing, not for the Workbench.
**Decision.**
- `packages/api-node` (Node only; `api-core` never imports it) holds the undici transport with a pinned-address connect
  hook, phase timing, a file cookie store (mode 0600) and a `Keyring` interface. The architecture test enforces who may import it.
- The Console names the runner on the existing execute message (`runner`, `environmentId`, both optional). The extension
  verifies the account, asks for destination approval as before, then forwards to the companion with `approvedOrigins`.
  The companion enforces those origins on every hop, and only the paired extension may call `/v1/api/*`.
- Responses stream as NDJSON `ExecutionEvent`s. Cancel is closing the connection or `POST /v1/api/cancel`.
- Secrets are not forwarded from the extension. The companion reads them from a keyring by name; the keyring library is an
  open decision (spike S5), so until then a request that needs a secret is refused.
**Consequences.** `undici` is a new dependency (installed next to Playwright in the package). `build:server` bundles the
workspace packages. Real macOS, Windows and Linux checks of the keyring and of TLS and HTTP/2 timing are still to do.
