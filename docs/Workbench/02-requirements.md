# Requirements

Every requirement has an ID that the design, the tests and the agent work plan refer to. Priorities use MoSCoW:
Must, Should, Could. Releases R0–R4 are defined in the [SDLC](./05-sdlc.md#3-releases).

## 1. Problem and goal

A developer or QA engineer needs to call, debug and automate an HTTP API inside Bhramastra, with the same team,
sign-in and reports as their browser tests, and without first recording a browser journey. When a browser step
fails, they want to reproduce the API call behind it on its own, and keep it as a regression test.

**Success measures (checked in the R3 pilot):**
- On a real team suite, the median time from a failed browser step to a reproducible API report falls against the
  team's current way of working.
- At least 95% of requests in the declared-supported corpus import and run unchanged.
- No secret is exposed and no false pass occurs across the parity fixtures.

## 2. Personas

| Persona | Wants | Main screens |
| --- | --- | --- |
| **Developer** | Send a request fast, see exactly what came back, share it | Request editor, response viewer |
| **QA engineer** | Turn requests into checked, data-driven suites; reproduce a failed browser step | Suites, runs, evidence |
| **QA lead / reviewer** | Approve suites before CI depends on them; see coverage and trends | Suite review, run history |
| **Workspace admin** | Control who runs what where, which hosts are allowed, how long evidence is kept | Workbench settings |
| **CI pipeline** | Run an approved pack the same way every time, with an exit code and JUnit | CLI |
| **Platform operator** | Keep the hosted runners safe, within cost, observable | Dashboards, runbooks |

## 3. Functional requirements

### Access and workspace (ACC)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-ACC-01 | Workbench is enabled per workspace by an owner or admin. Every route and RPC refuses calls while it is off. | Must | R0 |
| WB-ACC-02 | Roles reuse the workspace roles. Tester: create and run. Reviewer: also approve suites. Admin and owner: also settings, hosts and secrets. | Must | R1 |
| WB-ACC-03 | Every change to a shared asset, setting or secret reference is written to the existing activity log. | Must | R1 |

### Collections and requests (REQ)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-REQ-01 | Collections hold nested folders and requests, ordered by the user. | Must | R1 |
| WB-REQ-02 | A request has method, URL, ordered query parameters and headers (repeated keys allowed, each with an on or off switch), an auth setting and a body: none, raw (JSON, XML, text), form URL-encoded, multipart or binary file. | Must | R1 |
| WB-REQ-03 | Every save makes an immutable revision. Runs and suites point at revisions, not at the editable draft. | Must | R1 |
| WB-REQ-04 | Concurrent edits are detected (optimistic lock), and the second writer sees a diff instead of overwriting. Built: the save names its starting revision; a conflict lists what changed and offers load theirs, save mine as a new revision, or save mine as a copy. | Must | R1 |
| WB-REQ-05 | Several requests are open in tabs. An unsaved draft survives a reload. | Should | R1 |
| WB-REQ-06 | Copy as cURL, and paste cURL to create a request. | Should | R1 |

### Environments and secrets (ENV)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-ENV-01 | Environments hold a base URL, variables, the runner to use and the hosts that may be called. | Must | R1 |
| WB-ENV-02 | A secret is a reference, never a value, in revisions, Git packs, runs, logs and exports. | Must | R1 |
| WB-ENV-03 | Secrets are resolved just before sending: from the extension's local storage (R1, per person, per address; built), the companion keyring, Supabase Vault (hosted) or CI environment variables. | Must | R1 (local), R2 (hosted, CI) |
| WB-ENV-04 | A run that needs a missing secret stops before sending, and names the missing key. | Must | R1 |

### Execution (EXE)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-EXE-01 | The user chooses the runner: Browser (extension), Computer (companion), Cloud or CI. The UI shows what each can and cannot do for this request before sending. | Must | R1 |
| WB-EXE-02 | Send streams the status, headers, then the body as it arrives. Cancel stops the transfer and records whether the request had already left. | Must | R1 |
| WB-EXE-03 | Redirects follow the method rules for 301/302/303 against 307/308, have a hop limit, and drop credentials on a change of origin. Each hop is shown. | Must | R1 |
| WB-EXE-04 | A cookie jar per environment and per run, which can be viewed and cleared. | Must | R1 |
| WB-EXE-05 | Auth types: API key (header or query), Bearer, Basic, OAuth 2.0 client credentials, and authorization code with PKCE. | Must | R1 |
| WB-EXE-05b | OAuth 2.0 password grant. It sends a person's own password to the token endpoint, so it waits for a decision on how to ask for it. | Should | R2 |
| WB-EXE-06 | Auth types: Digest, AWS Signature v4, client certificates (mTLS), custom CA, proxy. | Should | R4 |
| WB-EXE-07 | A request that cannot be sent is reported as a configuration or tool error, never as a response from the API. | Must | R1 |
| WB-EXE-08 | The cloud runner calls only public addresses that pass the destination guard, and every redirect is checked again. | Must | R1 |

### Response (RES)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-RES-01 | Views: pretty and raw body, headers (repeated ones kept), cookies, timing, tests, and the request as sent with secrets masked. | Must | R1 |
| WB-RES-02 | A large body shows a bounded preview, is marked as truncated, and can be downloaded when it was kept. | Must | R1 |
| WB-RES-03 | HTML is never rendered with scripts or on the console's origin. | Must | R1 |
| WB-RES-04 | Timing shows wait, time to first byte and transfer, and DNS, TCP and TLS when the runner measures them, each marked as measured, reused or unavailable. | Must | R1 |
| WB-RES-05 | History of the user's own sends, kept locally by default and shared only when chosen. | Should | R1 |

### Import and export (IMP)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-IMP-01 | Import a Postman v2.1 collection and environment, Swagger 2.0, OpenAPI 3.0 and 3.1, as JSON or YAML. | Must | R1 |
| WB-IMP-02 | Import is a preview first: counts, what will be added or changed, missing secrets, and each item marked as supported, converted with a warning, or needing manual work. Nothing is saved until confirmed. | Must | R1 |
| WB-IMP-03 | Import never sends a request, never follows an external `$ref`, and never runs a script. | Must | R1 |
| WB-IMP-04 | Importing again does not duplicate items and does not overwrite the user's edits; changed items are shown as a diff. | Must | R1 |
| WB-IMP-05 | Export to Postman v2.1 and to a Bhramastra Git pack. | Must | R1 (Postman), R2 (pack) |
| WB-IMP-06 | Postman scripts are kept and shown read-only, with a supported or unsupported flag. Supported `pm.*` calls run in the sandbox from R4. | Must (keep), Could (run) | R1, R4 |

### Assertions and extraction (AST)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-AST-01 | Typed assertions: status, header, JSON path value, JSON Schema, response time, body contains. | Must | R2 |
| WB-AST-02 | Extract a value from a response into a run variable for later steps. | Must | R2 |
| WB-AST-03 | An assertion that could not run (body truncated, wrong type) is reported as "not checked", never as passed. | Must | R2 |
| WB-AST-04 | Suggested assertions come from the schema, examples or a recorded response. They are drafts until a person accepts them, and never invent IDs, error messages or fields. | Should | R2 |

### Suites and runs (RUN)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-RUN-01 | A suite is an ordered list of request revisions with assertions and extractions, plus an optional data file (CSV or JSON) that runs it once per row. | Must | R2 |
| WB-RUN-02 | A suite is approved by a reviewer before CI or a schedule may run it. Approval pins a revision. | Must | R2 |
| WB-RUN-03 | Runs show live progress, survive a page reload, and can be cancelled. | Must | R2 |
| WB-RUN-04 | A write whose outcome is unknown (connection lost after sending) is marked "outcome unknown" and never retried automatically. | Must | R2 |
| WB-RUN-05 | Schedules run approved suites in the cloud. | Should | R2 |
| WB-RUN-06 | Compare a run with the last comparable good run (same suite revision and environment). | Should | R2 |

### CI (CI)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-CI-01 | A CLI runs a Git pack or an approved suite, with exit codes 0 (passed), 1 (test failures), 2 (configuration), 3 (tool error). | Must | R2 |
| WB-CI-02 | JUnit XML and JSON reports; Azure DevOps and GitHub Actions templates. | Must | R2 |
| WB-CI-03 | Results can be published to the workspace with a CI token (the existing CI token mechanism). | Should | R2 |

### Evidence (EVD)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-EVD-01 | From a recorded browser step, list candidate API operations with a confidence score and the reason for the match. | Must | R3 |
| WB-EVD-02 | Create a draft request from a candidate, using test data the user chooses, never the recorded values. | Must | R3 |
| WB-EVD-03 | Show browser-step timing and API timing side by side, labelled as separate measurements. | Must | R3 |

### Administration and limits (ADM)

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-ADM-01 | Admins set the hosts each environment may call. | Must | R1 |
| WB-ADM-02 | Admins set how long kept response bodies stay (default: not kept). | Must | R2 |
| WB-ADM-03 | Hosted usage is counted per workspace: sends, run minutes, stored bytes. | Must | R2 |
| WB-ADM-04 | Hosted rate limits per workspace and per destination host. More than 5 requests per second to one host needs proof of domain control. | Must | R1 (limits), R2 (proof) |

### Extension points for security (EXT)

[Security testing](../Security/README.md) is built on this engine after the Workbench. These requirements keep the
engine open for it. None of them changes what a Workbench user sees. See [ADR-013](./09-decision-log.md#adr-013-extension-points-for-security-testing).

| ID | Requirement | Priority | Release |
| --- | --- | --- | --- |
| WB-EXT-01 | Auth is a named auth profile on the environment or collection, and a request refers to it, so a run can swap the profile. (Security W1.) | Must | R1 |
| WB-EXT-02 | `Runner.execute` accepts an auth override, a variables override and extra headers, without changing the saved definition. (W2.) | Must | R1 |
| WB-EXT-03 | A trusted caller in the same process can get the full exchange: request headers as sent, all response headers, body up to the capture cap. It is never sent to the console or stored by the Workbench. (W3.) | Must | R1 |
| WB-EXT-04 | The assertion registry accepts assertion types registered by another package. (W4.) | Must | R2 |
| WB-EXT-05 | A suite step can name the auth profile it sends with. (W5.) | Must | R2 |
| WB-EXT-06 | `api_jobs.kind` allows more kinds through a later migration, and the worker dispatches jobs by kind to registered handlers. (W6.) | Must | R2 |
| WB-EXT-07 | Capabilities include `cookieHeader`, `rawCapture` and `concurrentSends`. (W7.) | Must | R1 |
| WB-EXT-08 | Environments have a `kind` (`local`, `development`, `test`, `staging`, `production`) and a `disposable` flag, shown in the environment editor. (W8.) | Should | R2 |
| WB-EXT-09 | The redactor accepts more secret values while a run is going (tokens learned at run time). (W9.) | Must | R1 |
| WB-EXT-10 | `api_operations` and evidence links can be read by other features' `security definer` RPCs in the same workspace. (W10.) | Should | R3 |

## 4. Non-functional requirements

| ID | Requirement | How it is checked |
| --- | --- | --- |
| NFR-PERF-01 | Visible feedback within 100 ms of pressing Send (p95). | Playwright timing on the reference laptop |
| NFR-PERF-02 | Cloud gateway overhead, excluding upstream time, under 200 ms p95 for bodies under 64 kB. | Load test against the fixture server |
| NFR-PERF-03 | Extension runner overhead under 30 ms p95. | Contract test timing |
| NFR-PERF-04 | A queued cloud run starts within 30 s p95. | Queue-age metric |
| NFR-PERF-05 | Workbench route chunk under 250 kB gzipped; the rest of the console does not grow by more than 5 kB. | Build size check in CI |
| NFR-REL-01 | 99.9% monthly availability for hosted sends and runs, outages of target APIs not counted. | Uptime probe |
| NFR-REL-02 | No run is lost when a worker restarts; at most one step is repeated, and never an ambiguous write. | Chaos test |
| NFR-SEC-01 | Zero secret values in revisions, packs, runs, logs, traces and exports. | Secret-canary tests |
| NFR-SEC-02 | The cloud runner reaches no private, loopback, link-local or metadata address, also through redirects or DNS rebinding. | SSRF corpus |
| NFR-SEC-03 | Every workspace table has RLS, and every RPC checks role and the Workbench setting. | Database tests in PGlite |
| NFR-PRIV-01 | Response bodies are not stored in shared history unless the workspace policy allows it. | Policy tests |
| NFR-A11Y-01 | WCAG 2.2 AA: keyboard reachable, visible focus, labelled controls, no colour-only status. Follows [UX rules](../ux-rules.md). | axe in Playwright, manual keyboard pass |
| NFR-COMP-01 | Chrome and Edge for the extension runner. Any current browser for the console with the cloud runner. | Browser matrix |
| NFR-OBS-01 | Every execution and run has an ID that links UI, gateway logs, worker logs and results. | Trace test |
| NFR-MAINT-01 | The core engine has no import of a browser, Node-only, Supabase or React API. | Architecture test, like `web/src/__tests__/architecture.test.ts` |
| NFR-COST-01 | Cost per hosted suite run is reported before paid limits are set. | Cost dashboard |

## 5. Constraints

- Same stack as the repo: pnpm, TypeScript (ESM), React 18, Vite, WXT, Zustand, Dexie, Supabase, Vitest, Playwright,
  esbuild. Node 22 LTS in production images.
- Supabase stays the system of record for auth, data and files.
- Migrations are additive and tested in PGlite. They are never applied to the hosted project from an agent or CI
  without a person.
- The extension's permissions do not grow except for `externally_connectable`, which shows no install warning.
- Copy follows the repo's UX rules: short sentences, plain words.

## 6. Out of scope

- Billing, plans and payment providers. Usage is metered so they can come later.
- Load and stress testing. Integrate k6 or JMeter later instead.
- GraphQL, WebSocket, SSE, gRPC and MQTT before R4.
- Running imported scripts before R4.
- Mock servers and published API docs before R4.
- Self-hosted runner pools and SSO before an enterprise customer needs them.

## 7. Acceptance criteria for the key flows

**Send through the extension (WB-EXE-01, 02):**
- Given the extension is installed and signed in as the same user as the console,
- when the user picks "Browser", enters `GET http://localhost:3000/health` and presses Send,
- then the status, headers and body appear, the request did not pass through a Bhramastra server, and the timing tab
  marks DNS, TCP and TLS as unavailable.

**Cloud runner refuses a private address (WB-EXE-08):**
- Given an environment whose base URL resolves to `10.0.0.5`, or a public host that redirects to
  `http://169.254.169.254/`,
- when the user sends with "Cloud",
- then no connection is made to the private address, the result is a configuration error naming the destination
  guard, and the attempt is counted.

**Interrupted write (WB-RUN-04):**
- Given a suite step `POST /orders` whose connection drops after the body was sent,
- when the worker restarts and resumes the run,
- then the step shows "outcome unknown", it is not sent again, and the run's verdict is "needs attention", not
  "passed".

**Import does not overwrite (WB-IMP-04):**
- Given a collection imported earlier whose request the user then edited,
- when the same file is imported again with a different version of that request,
- then the preview shows the difference, and the user's version is kept unless they choose otherwise.

## 8. Open questions

| # | Question | Needed by | Owner |
| --- | --- | --- | --- |
| Q1 | Which console origins go in `externally_connectable`? Self-hosted consoles need a build setting. | R1 | Architect |
| Q2 | Default retention of kept bodies on hosted plans? | R2 | Product |
| Q3 | Which Supabase region for hosted runners, and is a second region needed for customers' data residency? | R2 | Product and operations |
| Q4 | Is proof of domain control acceptable to pilot customers, or do they need an allowlist agreed by contract? | R2 | Product |
| Q5 | Which `pm.*` APIs form the supported script subset? | R4 | Engine lead |
| Q6 | Per-person feature switches (Admin Console "Features" page) are planned to reach `main` separately. When they do, should the Workbench also be a per-person feature (`apiWorkbench`), on top of the workspace setting in WB-ACC-01? | R0 | Product owner |
