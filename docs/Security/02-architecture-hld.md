# High-level design

## 1. Context

```mermaid
flowchart LR
  QA["QA / developer"] --> Ext["Chrome extension<br/>(recorder, security capture)"]
  QA --> Console["Admin Console<br/>(Workbench, Security)"]
  Console <-->|"externally_connectable"| Ext
  Ext <--> Comp["Companion<br/>(probes, engines, OAST)"]
  Console --> Supa["Supabase<br/>(targets, findings, tickets, Vault)"]
  Console --> GW["Workbench gateway"]
  Worker["Workbench workers<br/>(security jobs)"] --> Supa
  CI["CI: bhramastra-api security"] -.->|"CI token"| Supa
  Ext --> App["Target app and APIs"]
  Comp --> App
  Worker -->|"verified public targets"| App
  Comp -.->|"optional"| Eng["ZAP, Nuclei"]
  Comp -.->|"optional"| OAST["Callback server"]
  Assist["Coding assistant"] -.->|"MCP, S5"| Supa
```

Security testing adds no new service of its own until S3. It uses the extension, the companion, the Workbench
gateway and workers, and Supabase, all of which exist or are planned by the Workbench.

## 2. Building blocks

| Block | What it is | Where the code lives |
| --- | --- | --- |
| **Security contracts** | Types and Zod schemas: target, identity, exchange, endpoint, check, finding, ticket, run events | `packages/sec-contracts/` |
| **Security core** | Pure logic: path normalisation, parameter classification, passive and client-side rules, authz planner and differ, journey mutator, fingerprint, severity, redaction of evidence, coverage, fix prompts, SARIF. Sends nothing itself: it asks the Workbench `Runner` | `packages/sec-core/` |
| **Node security adapters** | Budget governor with real clocks, ticket verification, OAST client, engine adapters (ZAP, Nuclei), race sender | `packages/sec-node/` |
| **Browser platform** (built first, shared) | Debugger attach broker (C1), capture core (C2), page hook library (C4), step-level journey driver (C3), session export (C5). See [build first](./04-roadmap-and-work-plan.md#2-build-first-what-the-security-module-needs) | `src/shared/cdp/`, `src/shared/pagehooks/`, `server/scan/journey/` ([plan](../BrowserPlatform/README.md)) |
| **Extension: capture** | Turns the capture core on for a recording, feeds exchanges, scripts and hook signals to the checks | `src/security/capture/` |
| **Client analysis** | Bundle analysis, DOM and storage checks, hook signal matching, probe builders and detectors ([client side](./07-client-side.md)) | `packages/sec-core/src/client/`, `checks/client/*` |
| **Controlled browser** | Replays a journey as an identity to a probe point and runs client probes and session checks, in the companion | `server/security/browser/` on the C3 driver |
| **Extension: runner side** | Runs `observe` and `replay_read` checks through the Workbench browser runner; session store for identities | `src/security/run/` |
| **Companion routes** | `/v1/sec/*`: start, events, cancel; engine management | `server/security/` |
| **Worker job kinds** | `sec_cloud` jobs on the Workbench queue | `server/api/worker/` (job handler in `server/security/worker/`) |
| **CLI** | `bhramastra-api security run`, SARIF, baseline, suppressions file | `server/api/cli/` (command in `server/security/cli/`) |
| **Console UI** | Targets, verification, identities, inventory, runs, findings, coverage, settings | `web/src/features/security/` with ports in `web/src/application/` and adapters in `web/src/infrastructure/` |
| **Database** | `private.sec_*` tables, RLS, `security definer` RPCs, ticket signing | `supabase/migrations/`, tests in `supabase/tests/` |

### Dependency rule

```mermaid
flowchart BT
  SC["packages/sec-contracts"] --> AC["packages/api-contracts"]
  SCore["packages/sec-core"] --> SC
  SCore --> ACore["packages/api-core (Runner port, types)"]
  SN["packages/sec-node"] --> SCore
  SN --> AN["packages/api-node"]
  ExtSec["src/security"] --> SCore
  Srv["server/security"] --> SN
  UI["web/src/features/security"] --> SC
```

The console imports only contracts, as the Workbench UI does. `sec-core` never imports `api-node`, a browser API or
Supabase.

## 3. What the Workbench must leave room for

These are small choices in the Workbench design that save a rewrite later. They are recorded in the Workbench as
[WB-EXT-01 to WB-EXT-10](../Workbench/02-requirements.md#extension-points-for-security-ext) and
[ADR-013](../Workbench/09-decision-log.md#adr-013-extension-points-for-security-testing), and they are part of the gates
in the [roadmap](./04-roadmap-and-work-plan.md#2-build-first-what-the-security-module-needs).

| # | Ask | Why security needs it | Workbench place |
| --- | --- | --- | --- |
| W1 | Auth is a named **auth profile** that a run can swap, not only a field on each request | The access-control matrix sends the same request as several identities | `RequestDefinition.auth`, environments (LLD §3) |
| W2 | `ExecuteInput` accepts an **auth override** and a **variables override** | Replay as another identity without editing the saved definition | `Runner.execute` |
| W3 | The result can include the **full exchange** (all request headers as sent, all response headers, body up to the capture cap) to a trusted caller in the same process | Evidence and differential proof | `ExecutionResult`, capture with caps (LLD §6) |
| W4 | The **assertion registry** is open to new assertion types from another package | Security assertions such as "denied for identity" and "no owner marker" | `assert/*` registry |
| W5 | A suite step can name **which identity** sends it | Regression checks for access control | `api_suite_revisions.steps` |
| W6 | The job table allows **more job kinds** (`sec_cloud`, `sec_local`) and the worker dispatches by kind | One queue, one lease model | `private.api_jobs.kind` |
| W7 | Capabilities include `cookieHeader`, `rawCapture` and `concurrentSends` | The run planner picks a runner that can do the check | `Capabilities` |
| W8 | Environments carry `kind` and `disposable`, or allow security to attach them | Safety classes depend on them | `api_environments` |
| W9 | The redaction module takes extra secret values at runtime (session tokens learned during a run) | Session tokens must never reach evidence | `redact` |
| W10 | `api_operations` and evidence links are readable by security RPCs | Inventory seed and "which endpoints does this journey call" | Database, R3 |

None of these change Workbench behaviour for its own users. W1, W2, W4 and W6 are the ones that are expensive to add
later.

## 4. Runners and what each can do for security

| Capability | Browser (extension) | Computer (companion) | Cloud (worker) | CI (CLI) |
| --- | --- | --- | --- | --- |
| Security capture of a recording | Yes (CDP) | Yes (Playwright CDP, Deep scan) | No | No |
| Client checks by observation (bundles, storage, third parties, hooks) | Yes, in the tester's tab | Yes | No | No |
| Controlled browser: session checks, client probes | No | Yes | No (later, with a hosted browser) | Yes, with Playwright installed |
| `observe`: passive and client-side checks | Yes | Yes | Yes, on Workbench sends | Yes |
| `replay_read` with bearer-token identities | Yes | Yes | Yes, verified public targets | Yes |
| `replay_read` with cookie-session identities | Spike SP2 (`declarativeNetRequest`) | Yes | Yes | Yes |
| `replay_write`, `probe` | No | Yes | Yes, verified public targets, from S3 | Yes |
| `stress` (rate limit, race) | No | Yes | No | Yes, opt-in |
| Out-of-band callbacks | No | Yes | Yes | Yes |
| ZAP, Nuclei | No | Yes, from S4 | Nuclei later | If installed |
| Private and local targets | Yes | Yes | No | Hosts reachable from the agent |

The extension stays light. Anything that crafts or repeats requests in bulk lives in Node, where budgets, raw sockets
and long runs are reliable and a stopped service worker cannot cut a run in half.

## 5. Main flows

### Capture and observe

```mermaid
sequenceDiagram
  actor T as Tester
  participant P as Side panel
  participant W as Extension worker
  participant Tab as Recorded tab
  participant D as Dexie (local)
  T->>P: Record, with Security capture on
  P->>W: start capture for session
  W->>Tab: chrome.debugger.attach, Network.enable
  Tab-->>W: requestWillBeSent, responseReceived, ExtraInfo, loadingFinished
  W->>W: getResponseBody (capped), link to current step
  W->>D: exchange (expires in 14 days)
  Note over Tab,W: page-world hooks report sinks, postMessage, storage writes as untrusted signals
  T->>P: Stop
  P->>P: sec-core: normalise → inventory, passive + client-side checks
  P->>D: local findings
  T->>P: Share findings
  P->>P: redact evidence excerpts
  P-->>P: RPC upsert_findings (excerpts only)
```

Capture runs in the extension worker, which MV3 can stop. Each CDP event is written to Dexie as it arrives, the
binding lives in `chrome.storage.session`, and a restarted worker re-attaches to the bound tabs, as the recorder
already does for its own state.

### Access-control matrix (AI-app check)

```mermaid
sequenceDiagram
  participant UI as Console or panel
  participant DB as Supabase
  participant R as Runner (extension or companion)
  participant API as Target
  UI->>DB: create_security_run(target, env, preset, identities)
  DB->>DB: check flag, role, verification, env kind
  DB-->>UI: run id + signed ticket
  UI->>R: start(run, ticket)
  R->>R: verify ticket; sign in each identity (secrets resolved locally)
  R->>R: plan: endpoints with identifiers or sign-in, safe methods only
  loop each planned exchange, within budget
    R->>API: as owner (fresh, to get a baseline)
    R->>API: as other identity
    R->>API: as anonymous
    R->>R: differ: status, structure, owner markers
  end
  R->>DB: findings (redacted), coverage, events
  R->>DB: refresh ticket every 5 min (sees pause or cancel)
```

The owner's request is sent again before the others, so the comparison is with a fresh response, not with a
recording that may be days old.

### Finding to regression check to CI

```mermaid
flowchart LR
  F["Confirmed finding"] --> Fix["Fix prompt → developer or coding assistant"]
  F --> Keep["Keep as regression check"]
  Keep --> Draft["Workbench suite step<br/>identity: Bob, assert: denied"]
  Draft --> Approve["Reviewer approves (pins revision)"]
  Approve --> CI["CLI in CI"]
  Fix --> Retest["Retest: reproduction passes"] --> Fixed["Status: fixed"]
  CI -->|"fails again"| Reopen["Status: reopened"]
```

### Client probe in the controlled browser

The companion opens a fresh browser context as the identity, with the hook library as an init script, replays the
recording to a probe point, opens the step's page with a random inert marker in one injection point (query, hash,
referrer, `window.name`, a message, storage), and watches the hooks, the DOM and navigations for the marker. The
tester's own tab is never used. The design is in [client-side security testing](./07-client-side.md#6-controlled-browser).

### A run with probes on a disposable environment

The companion (or a cloud worker, from S3) claims the run, verifies the ticket, and runs checks in order of safety
class: `observe`, then `replay_read`, then `replay_write`, then `probe`, then `stress`. Writes use objects the run
creates itself where it can (a canary invoice, a canary comment), and every request carries a run marker header
(`X-Bhramastra-Run: <run id>`) so the team can find and clean up its traffic.

## 6. Safety model

### Safety classes

| Class | What it may do | Example checks | Lowest environment allowed |
| --- | --- | --- | --- |
| `observe` | Read traffic the browser already sent; fetch public scripts and source maps the page referenced | Headers, cookies, secrets in bundles, JWT weaknesses | Any, including unverified hosts |
| `replay_read` | Re-send captured `GET`, `HEAD`, `OPTIONS` (and declared-safe reads such as GraphQL queries) as another identity | Access-control matrix, BaaS table reads | Production, verified |
| `replay_write` | Re-send captured state-changing requests, or send them with one field changed | Function-level access on writes, mass assignment | Disposable, verified |
| `probe` | Send crafted values with harmless markers; in the controlled browser, open pages with a marker, frame them, or send them messages | Reflected input, open redirect, CORS reflection, verbose errors, DOM XSS, prototype pollution, clickjacking | Disposable, verified |
| `stress` | Send many requests quickly or at once | Rate limit on sign-in, race conditions | Disposable, verified, opted in per run |

### Where each rule is enforced

| Rule | Enforced in |
| --- | --- |
| Feature on, role allowed | Every RPC (`private.require_role`, workspace setting, feature access) |
| Host verified (DNS, file, loopback, or admin allowlist with a reason), environment kind allows the classes | `create_security_run` and ticket issue |
| Client probes only in a controlled browser | The extension has no probe code; `sec-core` refuses `probe` when the runner is the extension |
| Request is within ticket, scope and deny list | `ScopeGuard` in `sec-core`, called by every runner before the Workbench pipeline |
| Private addresses from the cloud | Workbench destination guard and egress firewall (ADR-006) |
| Budget | `BudgetGovernor` in the runner; the cloud worker also has per-host limits shared across runs |
| Pause and cancel | Ticket refresh every 5 minutes and run-state poll every 30 seconds |

**What local enforcement can and cannot do.** The extension, the companion and the CLI run on a computer the user
controls. Their checks stop mistakes and casual misuse; a determined person can change the code. That is accepted:
on their own machine they could use any open-source scanner. The cloud runner is where Bhramastra's own
infrastructure sends traffic, and there every rule is enforced on the server. The terms of service, verification and
the activity log cover the rest.

### Ticket

A ticket is a compact token signed by the database with a key from Supabase Vault (Ed25519). Runners check the
signature with the public key they fetch at sign-in and cache. Claims:

```json
{ "ws": "…", "run": "…", "target": "…", "hosts": ["staging.example.com"], "classes": ["observe", "replay_read"],
  "budget": { "rpsPerHost": 5, "maxRequests": 5000, "maxSeconds": 900 }, "deny": ["…"], "exp": 1766300000 }
```

Without a backend (signed out), runners allow only `observe` everywhere, and `replay_read` against loopback
addresses.

## 7. Data classification

| Data | Class | Stored where | Never stored in |
| --- | --- | --- | --- |
| Captured exchanges (headers, bodies) | Secret: may hold tokens and personal data | Local Dexie on the tester's computer, 14-day expiry | Supabase, logs, reports, AI inputs |
| Captured scripts and source maps | Confidential: may hold keys | Local Dexie by hash, same expiry as exchanges | Supabase, reports (only sink name, URL, line and a 4 KB excerpt) |
| Third-party script hosts per target | Internal | `sec_script_hosts` | — |
| Identity credentials | Secret | Workbench secret stores (extension session memory, companion keyring, Vault, CI variables) | Tables, events, exports |
| Session material (cookies, tokens) | Secret | Runner memory for the life of the run | Anywhere else |
| Owner markers | Internal test data | `sec_identities`, editable | Reports beyond the finding that uses them |
| Inventory (templates, parameter names) | Internal | `sec_endpoints` | — |
| Findings and evidence excerpts | Confidential | `sec_findings`, `sec_finding_occurrences`, redacted, 4 KB per excerpt, with the SHA-256 of the full evidence | Public links |
| Tickets | Internal | `sec_tickets` (claims, not the signing key) | — |
| Fix prompts | Confidential | Built on demand from the finding | AI providers outside the computer, unless the admin allows it |

## 8. Threat model of Bhramastra itself

Security features make Bhramastra a more valuable target. These are the new trust boundaries and threats.

### Trust boundaries

1. The target page and the extension: the page is hostile during capture.
2. Target responses and the runners, the console and reports.
3. The console and the extension bridge (as in the Workbench).
4. The companion and external engines it downloads.
5. Findings shared in the workspace and the people who can read them.

### STRIDE

| Threat | Example | Control |
| --- | --- | --- |
| Spoofing | A page sends fake capture signals to plant findings or hide them | Page-world signals are hints only; a finding from them needs a confirmation that does not trust the page (re-fetching the bundle, re-sending the request) |
| Spoofing | A website calls the companion's loopback API | Existing pairing token and origin check; `Host` header must be `127.0.0.1:<port>` (DNS rebinding) |
| Tampering | A run is widened after it starts | Ticket claims are signed; the runner checks every request against them |
| Tampering | A downloaded ZAP or Nuclei binary is swapped | Pinned versions with SHA-256 checksums in the companion; templates pinned by commit |
| Repudiation | "I never probed production" | Activity log for runs, tickets, verifications; run marker header on every request |
| Information disclosure | Session tokens or personal data leak through evidence, exports or prompts | Runtime secrets added to the redactor (W9); 4 KB excerpts; canary tests; no raw bodies upload |
| Information disclosure | A member reads findings for an app they should not see | Findings visibility setting and RLS by role |
| Information disclosure | Hostile HTML or script in a response runs in the console | No HTML rendering on the console origin (Workbench WB-RES-03); text views only for evidence |
| Denial of service | A check overloads the target | Budgets, per-host limits, deny list, `stress` opt-in, pause |
| Elevation of privilege | Bhramastra is used to attack a third-party site | Verification, environment kinds, cloud enforcement, terms, per-host limits (Workbench WB-ADM-04) |
| Elevation of privilege | A malicious OpenAPI file points checks at internal URLs | Inventory hosts must match the target's verified hosts; external `$ref` refused (Workbench) |

## 9. How existing parts change

| Part | Change |
| --- | --- |
| Recorder | A "Security capture" switch on the shared capture core (C2); exchanges carry the step ID. The current [network tracker](../../src/collector/networkTracker.ts) only counts requests in flight; its loader joins the hook library (C4) |
| AI Tester and in-Chrome Deep scan | Attach through the debugger broker (C1) instead of calling `chrome.debugger.attach` themselves |
| Companion replay | Gains a step-level driver (C3) beside today's whole-spec replay |
| Exploratory Scan | Its `SECURITY_HEADER` and `BROWSER_ISSUE` checks move into `sec-core` passive rules and Deep scan calls them, so there is one implementation. Its report keeps showing them |
| Deep scan CDP | The CDP transports in [src/scan/cdp](../../src/scan/cdp) move under the broker and are reused for capture |
| Feature access | New feature `security`; the workspace setting `security_testing` is the server switch (as Workbench ADR-012) |
| Web runs and the push channel | A console-started security run on "This computer" uses the same pattern: a job for that person, claimed by their own panel or companion |
| Connectors | Jira issue from a finding, S5 |
| Built-in AI | Optional polish of fix prompts on the device (open question Q6) |

## 10. Failure modes

| Failure | Effect | Handling |
| --- | --- | --- |
| Extension worker stops during capture | Events missed while it is down | Exchanges written as they arrive; worker re-attaches on start; the capture marks the gap in coverage |
| An identity cannot sign in | Its column of the matrix is empty | Checks for it end as "not run: sign-in failed", the run continues for others |
| Target rate-limits Bhramastra (429) | Fewer results | Governor backs off; endpoints left untested are listed in coverage |
| Ticket expires or the workspace is paused | Run stops | Ends as "stopped: paused" or "stopped: ticket", with partial results kept |
| Owner's baseline differs from the recording (object deleted) | Comparison would be wrong | That endpoint is "inconclusive", never a finding |
| External engine crashes | No engine findings | Run continues; coverage says which engine checks did not run |
| Write probe's outcome unknown | Possible side effect | Marked "outcome unknown", never retried (Workbench WB-RUN-04) |

## 11. Capacity

Starting assumptions: 50 active workspaces, each running an "AI-app check" daily with 3 identities over 300 endpoints.

- Requests per run: 300 × (1 owner + 2 others + anonymous) ≈ 1,200, at 5 per second per host ≈ 4 minutes.
- Daily total: 60,000 requests, mostly from users' own computers; the cloud share is a fraction of the Workbench's
  nightly estimate (56 requests per second), so no new capacity work is needed for S2 and S3.
- Findings rows grow slowly because occurrences join by fingerprint: about 50 open findings per target.
