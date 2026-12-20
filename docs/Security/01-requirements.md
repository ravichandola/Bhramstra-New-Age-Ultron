# Requirements

Every requirement has an ID that the design, the tests and the work plan refer to. Priorities use MoSCoW. Phases
S0–S5 are defined in the [roadmap](./04-roadmap-and-work-plan.md#3-phases). Each phase starts only when the
Workbench and browser-platform pieces it needs are on `main` ([build first](./04-roadmap-and-work-plan.md#2-build-first-what-the-security-module-needs)).

## 1. Problem and goal

Teams now ship code written mostly by coding assistants. The code works, so it passes functional tests, but it
often misses checks that nobody asked for: whether this record belongs to this user, whether this admin route checks
the role on the server, whether this table has row-level security. Most of these teams have no security engineer, and
a pentest, if there is one, comes once a year.

Bhramastra already knows the application's journeys, its test accounts and, with the Workbench, its APIs. The goal is
to use that knowledge to find the common security mistakes in the running application, prove them, explain how to
fix them, and keep them fixed.

**Success measures (checked in the S2 pilot):**
- On the planted-bug fixture, the "AI-app check" preset confirms every planted access-control bug and reports no
  confirmed finding on the correct twin of each route ([test strategy](./05-test-strategy.md#3-the-planted-bug-fixture)).
- A pilot team runs the check on its own staging app every week for four weeks without being asked.
- The median time from "finding shown" to "fix merged" is under two working days for confirmed findings.
- No secret, session token or raw response body leaves the runner in any stored row, log, report or prompt.

## 2. Users

| User | Wants | Main screens |
| --- | --- | --- |
| **QA engineer** (primary) | Run security checks on journeys already recorded, without being a security expert; know what to tell the developer | Targets, identities, run, findings |
| **Developer on an AI-assisted team** (primary) | Learn what is broken in plain words, get a fix prompt, confirm the fix | Finding detail, fix prompt, retest |
| **Team lead / reviewer** | See risk across apps, approve suppressions and regression checks, gate releases | Findings overview, coverage, approvals |
| **Workspace admin** | Control which targets may be tested, how, by whom; keep evidence short-lived | Security settings, verification, audit |
| **CI pipeline** | Fail the build on new confirmed findings above a threshold | CLI, SARIF, JUnit |
| **External pentester** (secondary) | Hand findings over so they become regression checks | Import |

A professional pentester's toolkit (manual proxy, fuzzer, exploit chaining) is not a goal. See
[out of scope](#6-out-of-scope).

## 3. Functional requirements

### Access and governance (GOV)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| SEC-GOV-01 | Security testing is enabled per workspace by an owner or admin, and per person through feature access (`security`). Every RPC, gateway route and runner refuses calls while it is off. | Must | S0 |
| SEC-GOV-02 | A target's host is verified before any check above `observe` runs against it: a DNS TXT record or a file at `/.well-known/bhramastra-verify.txt`. When the customer cannot change DNS or files, an owner or admin may add the host to an allowlist with a reason (for example, a contract reference); the entry is logged and expires after a year. `localhost` and loopback addresses count as verified on local runners. Private addresses need an admin's acknowledgement, which is logged. | Must | S0 |
| SEC-GOV-03 | Each environment of a target has a kind (`local`, `development`, `test`, `staging`, `production`) and a `disposable` flag. The kind sets the highest safety class allowed: production allows `observe` and `replay_read` only; `replay_write`, `probe` and `stress` need a disposable environment. | Must | S0 |
| SEC-GOV-04 | Every run above `observe` holds a ticket issued by the backend: workspace, run, verified hosts, allowed classes, budget, 15-minute expiry, refreshed while the run lives. Runners refuse to send without a valid ticket. | Must | S0 |
| SEC-GOV-05 | An admin can pause all security testing in the workspace. Runners see the pause at the next ticket refresh, within 60 seconds, and stop. | Must | S0 |
| SEC-GOV-06 | Scope per target: host patterns, path include and exclude rules, and a default deny list of dangerous paths (logout, delete account, payment capture, transfer, unsubscribe, password change) that a person must remove on purpose. | Must | S1 |
| SEC-GOV-07 | Budgets per run: requests per second per host (defaults: 5 for `replay_read`, 2 for `probe`), total requests, duration, concurrency. Exceeding one stops the run with a reason. | Must | S2 |
| SEC-GOV-08 | Every verification, ticket, run start and stop, status change, suppression and export is written to the activity log. | Must | S0 |
| SEC-GOV-09 | Who can see findings is a workspace setting: reviewers and admins only (default), or all members. With the default, a tester sees the findings of the runs they started, and reviewers and admins see all. | Must | S0 (setting), S1 (lists) |

### Targets and identities (IDN)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| SEC-IDN-01 | A target groups hosts and environments, and links to Workbench environments where they exist. It has a criticality (low, medium, high) used in severity. | Must | S0 |
| SEC-IDN-02 | An identity is a test account on a target: a label, one or more roles, and how it signs in, reusing Workbench auth strategies (bearer, login request, OAuth with PKCE) plus "browser session" captured from a signed-in tab. Credentials are secret references. | Must | S2 |
| SEC-IDN-03 | Session material (cookies, tokens) lives only in runner memory, with its expiry. A run refreshes an expired session by signing in again, and stops the identity's checks if that fails, saying so. | Must | S2 |
| SEC-IDN-04 | Anonymous is always an identity. | Must | S2 |
| SEC-IDN-05 | Bhramastra learns owner markers for each identity: values that belong to it, such as its user ID, email and the IDs of objects it created. Markers are test data, shown to the user and editable. | Must | S2 |

### Capture and inventory (CAP)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| SEC-CAP-01 | "Security capture" is an opt-in switch for a recording. While on, the extension records every exchange of the recorded tabs over the Chrome DevTools Protocol: method, URL, request and response headers (with `Cookie` and `Set-Cookie`), bodies up to a cap, timing and the recorded step it belongs to. | Must | S1 |
| SEC-CAP-02 | Captured exchanges stay on the computer, expire after 14 days by default, and are never uploaded. Only redacted excerpts attached to findings are shared. | Must | S1 |
| SEC-CAP-03 | Workbench sends and runs feed the same inventory and passive checks, when the person allows it. | Must | S1 |
| SEC-CAP-04 | The inventory normalises paths into templates (`/invoices/123` → `/invoices/{id}`), lists parameters with their location and kind (identifier, free text, number, secret-like), and records which identities were seen calling each endpoint. | Must | S1 |
| SEC-CAP-05 | An OpenAPI import in the Workbench adds its operations to the inventory, marked as declared. The inventory shows declared but never-seen and seen but undeclared endpoints. | Should | S1 |

### Checks (CHK)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| SEC-CHK-01 | Every check declares its ID, version, safety class, category, CWE, the references it really verifies (OWASP ASVS, WSTG, API Top 10) and what it needs (identities, a disposable environment, a runner capability). A check that cannot run reports "not run" with the reason, never "passed". | Must | S0 |
| SEC-CHK-02 | Passive checks on exchanges: security headers, cookie flags, CORS, mixed content, tokens or secrets in URLs, verbose errors and stack traces, sensitive data in responses, JWT weaknesses (`alg: none`, missing expiry, long lifetime, sensitive claims), cache headers on private responses. | Must | S1 |
| SEC-CHK-03 | Client-side checks by observation: secrets in JavaScript bundles, exposed source maps, tokens kept in `localStorage`, third-party scripts without integrity, known-vulnerable libraries (OSV data), dangerous sinks fed by URL data (suspected), `postMessage` handlers without an origin check (suspected), CSP quality and not only presence. Details and the probes that confirm them: [Client-side security testing](./07-client-side.md) and the CLI requirements below. | Must | S1 |
| SEC-CHK-04 | Access-control matrix: replay captured requests as each identity and as anonymous, and compare. Covers objects of another user (IDOR), functions of a higher role, and data that needs sign-in. | Must | S2 |
| SEC-CHK-05 | Backend-as-a-service exposure: when the app talks to Supabase or Firebase from the browser, read its tables or collections as anonymous and as another identity, and report readable data that should not be. Reads only. | Must | S2 |
| SEC-CHK-06 | Native probes on disposable environments: reflected input with a harmless marker, open redirect, CORS origin reflection, mass assignment (add `role` or `isAdmin` to the identity's own update, then read it back), missing rate limit on sign-in and one-time codes. | Must | S3 |
| SEC-CHK-07 | Journey mutations from a recording, on disposable environments: skip a step, change the order, repeat a one-time step, change numbers (negative, zero, very large) and prices. The tester states the rule ("a coupon works once") and Bhramastra checks it. | Should | S3 |
| SEC-CHK-08 | Out-of-band checks (blind SSRF, blind injection) with a callback server, off unless the workspace turns them on. | Could | S3 |
| SEC-CHK-09 | External engines run from the companion: OWASP ZAP and Nuclei, fed with the inventory, scoped and budgeted by the same ticket. Their results become findings. | Should | S4 |
| SEC-CHK-10 | Race conditions: send one one-time action several times at once. | Could | S4 |
| SEC-CHK-11 | GraphQL (introspection, batching, depth, field-level access) and WebSocket messages, once the Workbench supports them. | Could | S4 |

### Client side (CLI)

The design is in [Client-side security testing](./07-client-side.md).

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| SEC-CLI-01 | Bundle analysis adds endpoints and routes found in scripts to the inventory (`source: bundle`). Endpoints known only from a bundle are tried with `GET` and `HEAD` only, once per identity, never on a deny-listed path. On production they are tried only when they pass the safe-read filter ([client side §5](./07-client-side.md#5-bundle-analysis)); the rest wait for a staging or lower environment. | Must | S1 |
| SEC-CLI-02 | Every script the page runs (including inline and `eval` code, frames and workers) is captured by hash, locally, with the exchange expiry. A Supabase `service_role` key in any script is a Critical finding. | Must | S1 |
| SEC-CLI-03 | Third-party script inventory per target: host, integrity, first seen. A script host not seen in the last run is reported. | Must | S1 |
| SEC-CLI-04 | Requests to third-party hosts are checked for session tokens (S1) and for the identity's owner markers such as email and user ID (S2). | Must | S1, S2 |
| SEC-CLI-05 | Routes and endpoints guarded only by client-side role checks become function-level candidates for the access-control matrix. | Must | S2 |
| SEC-CLI-06 | Session checks in the controlled browser: the session cookie changes at sign-in; after sign-out the old session is refused and storage holds no token; signed-in pages are not shown from cache after sign-out. | Must | S2 |
| SEC-CLI-07 | Client probes in the controlled browser, with a random inert marker per probe: DOM XSS (query, hash, referrer, `window.name`, storage), prototype pollution, clickjacking, `postMessage` origin checks, client-side open redirect, CSRF. A probe is confirmed only by its marker or by the page rendering in the test frame. | Must | S3 |
| SEC-CLI-08 | Client probes never run in the tester's own tab; only in a controlled browser, under a ticket, on a verified, disposable environment. The test origin is served by the companion on loopback. | Must | S0 (rule), S3 (probes) |

### Findings (FND)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| SEC-FND-01 | One finding format for every source (native checks, Deep scan, ZAP, Nuclei, manual, pentest import): rule, title, endpoint, evidence excerpts, severity, confidence, CWE, references, remediation, sources, first and last seen. | Must | S0 |
| SEC-FND-02 | A stable fingerprint joins occurrences of the same weakness across runs and sources. | Must | S0 |
| SEC-FND-03 | Confidence is `confirmed`, `likely` or `suspected`. The issue list shows confirmed and likely; suspected waits in a review queue. | Must | S1 |
| SEC-FND-04 | Severity is Critical, High, Medium, Low or Info, from a CVSS 4.0 base vector per rule adjusted by the target's criticality. Both are shown. | Must | S1 |
| SEC-FND-05 | Lifecycle: new, triaged, confirmed, fixed, reopened, false positive, accepted risk. False positive and accepted risk need a reason; accepted risk needs a reviewer and an expiry. | Must | S1 |
| SEC-FND-06 | Each finding has a reproduction: a Workbench request definition with secret references, never raw tokens. "Retest" runs it. | Must | S2 |
| SEC-FND-07 | Each finding has a fix prompt: what was observed, what should happen, where to change it, how to check the fix. Built from a template; never contains secrets or raw bodies. | Must | S1 |
| SEC-FND-08 | "Keep as regression check" turns a confirmed finding into a Workbench suite step with a security assertion (for example: identity B gets 403 or 404 for identity A's invoice). It follows Workbench approval. | Must | S2 |
| SEC-FND-09 | Suppressions by fingerprint or by rule and endpoint pattern, with a reason, an approver and an expiry, also as a file in Git for CI. | Must | S3 |
| SEC-FND-10 | Assign a finding to a person, comment, link a Jira issue through the existing connectors. | Should | S5 |
| SEC-FND-11 | Import findings from a pentest report (CSV or JSON template), ZAP, Burp XML and SARIF. | Should | S4 |

### Runs, CI and reports (RUN)

| ID | Requirement | Priority | Phase |
| --- | --- | --- | --- |
| SEC-RUN-01 | Presets: "Look only" (`observe`), "AI-app check" (`observe` + `replay_read`, identities required), "Full" (all allowed classes, disposable environment required). | Must | S1 |
| SEC-RUN-02 | Runs show live progress, can be cancelled, survive a page reload, and record the rule and engine versions used. | Must | S2 |
| SEC-RUN-03 | Coverage: for each endpoint and check, tested, not applicable, skipped (with reason) or needs a person. Reference mappings show "partly covered", never more than the checks prove. | Must | S1 |
| SEC-RUN-04 | Reports in Markdown, HTML, JSON and SARIF 2.1.0, with redacted evidence and coverage. | Must | S1 |
| SEC-RUN-05 | CLI with exit codes 0 (no new findings at or above the threshold), 1 (new findings), 2 (configuration), 3 (tool error); a baseline file; GitHub Actions and Azure DevOps templates. | Must | S3 |
| SEC-RUN-06 | Scheduled runs in the cloud against verified public targets. | Should | S3 |
| SEC-RUN-07 | Coding assistants can read a workspace's open findings and fix prompts through an MCP server with a scoped token. | Could | S5 |

## 4. Non-functional requirements

| ID | Requirement | How it is checked |
| --- | --- | --- |
| NFR-SEC-SAFE-01 | No check sends a request its safety class, the ticket or the scope does not allow, on any runner. | Safety test suite against every runner ([test strategy](./05-test-strategy.md#5-safety-tests)) |
| NFR-SEC-SAFE-02 | No request goes to a path on the deny list unless a person removed it from the list for that target. | Safety test suite |
| NFR-SEC-PREC-01 | Zero confirmed findings on the negative controls of the planted-bug fixture, on every merge. | CI gate |
| NFR-SEC-REC-01 | Every planted access-control and exposure bug in the fixture is confirmed by the "AI-app check" preset. | CI gate |
| NFR-SEC-PRIV-01 | Secret canaries never appear in stored rows, events, logs, exports, SARIF, fix prompts or AI inputs. | Canary tests (Workbench NFR-SEC-01, extended) |
| NFR-SEC-PRIV-02 | Evidence excerpts are at most 4 KB each and pass redaction before leaving the runner. | Unit tests on the redactor |
| NFR-SEC-PERF-01 | Security capture adds under 10% to page load time on the reference fixture, and passive checks finish within 2 s of the recording stopping for 1,000 exchanges. | Playwright timing |
| NFR-SEC-PERF-02 | An "AI-app check" with 3 identities and 200 endpoints finishes in under 10 minutes at default budgets. | Fixture timing |
| NFR-SEC-REL-01 | A run interrupted by a stopped service worker, a closed panel or a companion restart resumes or ends as "interrupted", and never double-sends a write. | Chaos tests |
| NFR-SEC-MAINT-01 | `sec-core` imports only `sec-contracts`, `api-contracts` and `api-core` types. No browser, Node, Supabase or React API. | Architecture test |
| NFR-SEC-A11Y-01 | WCAG 2.2 AA for every new screen, following the [UX rules](../ux-rules.md). Severity never shown by colour alone. | axe and a keyboard pass |

## 5. Constraints

- Same stack as the repository. Extension permissions do not grow: `debugger`, `webRequest` and all-hosts access are
  already in [wxt.config.ts](../../wxt.config.ts).
- Supabase stays the system of record. Migrations are additive, tested in PGlite, and applied by a person.
- The Workbench engine is the only way a security check sends a request.
- Copy follows the UX rules: short sentences, plain words. A finding explains itself to someone who is not a security
  expert.

## 6. Out of scope

- Source code scanning (SAST), dependency scanning (SCA) and secret scanning of repositories. Teams keep their tools;
  SARIF import may come later.
- Mobile apps, cloud infrastructure and network scanning.
- A manual intercepting proxy, a payload fuzzer or a plugin ecosystem.
- Exploitation beyond the smallest proof. Bhramastra never extracts data beyond the first record that proves a leak.
- Password guessing, denial of service and load testing.
- Any check against a target that is not verified, beyond observing traffic the tester's own browser already sends.

## 7. Acceptance criteria for the key flows

**IDOR confirmed (SEC-CHK-04):**
- Given identities Alice and Bob on a verified staging target, and a recording in which Alice opened invoice 41,
- when an "AI-app check" runs,
- then `GET /api/invoices/{id}` is replayed as Bob and as anonymous, Bob's response contains Alice's owner markers,
  and a confirmed High finding shows both redacted responses, a fix prompt and "Keep as regression check".

**Production refuses probes (SEC-GOV-03):**
- Given a target environment of kind `production`,
- when someone starts a "Full" run,
- then the run is refused before any request is sent, and the message names the environment kind and the classes it
  allows.

**Unverified host (SEC-GOV-02):**
- Given a target whose host has no verification,
- when an "AI-app check" starts,
- then observation still works on the tester's own traffic, replay is refused with "verify this host first", and the
  refusal is logged.

**DOM XSS confirmed without touching the tester's tab (SEC-CLI-07, SEC-CLI-08):**
- Given a disposable, verified fixture environment and a recording that reaches `/search`, whose script copies
  `location.hash` into `innerHTML`,
- when a "Full" run reaches that step in the controlled browser and opens it with the run's marker in the hash,
- then the hook reports the marker inside `innerHTML` with the script URL and line, a confirmed finding is created,
  and the tester's own Chrome tab received no request from the run.

**Correct route stays quiet (NFR-SEC-PREC-01):**
- Given the fixture's correct twin `GET /safe/invoices/{id}`, which returns 404 for another user,
- when the same check runs,
- then the endpoint is "tested, enforced" in coverage and no finding is created.

## 8. Open questions

| # | Question | Needed by | Owner |
| --- | --- | --- | --- |
| Q1 | ~~Do pilot customers accept DNS or file verification, or do some need an allowlist agreed by contract?~~ **Decided (21 Dec 2026):** both. DNS or file by default; an admin allowlist with a reason for customers who cannot change DNS (SEC-GOV-02). | S0 | Product |
| Q2 | ~~Default visibility of findings?~~ **Decided (21 Dec 2026):** reviewers and admins; testers see their own runs' findings (SEC-GOV-09). | S1 | Product |
| Q3 | Can a browser-session identity be replayed from the extension with `declarativeNetRequest` setting the `Cookie` header, or does it always need the companion? (Spike SP2) | S2 | Architect |
| Q4 | Host our own callback server for out-of-band checks, or use a public interactsh server with per-run IDs? | S3 | Operations |
| Q5 | Download ZAP (with a Java runtime) on demand in the companion, or ask the user to install it? | S4 | Architect |
| Q6 | Use Chrome's built-in AI (already used by [src/ai](../../src/ai)) to polish fix prompts, or templates only? | S1 | Product |
| Q7 | Does the Chrome Web Store listing need new wording for security testing, and does any check belong in the companion only for store review? | S1 | Product |
| Q8 | Retention of local exchanges: 14 days by default, configurable by admins between 1 and 30? | S1 | Product |
| Q9 | ~~Should hidden endpoints found only in bundles be tried on production?~~ **Decided (21 Dec 2026):** yes, but only when nothing can change or break: `GET` or `HEAD`, the safe-read filter passes, one request per identity, within budget. Anything that fails the filter runs on staging and below only (SEC-CLI-01). | S1 | Product |
| Q10 | ~~Who builds the browser-platform pieces C1–C5?~~ **Decided (21 Dec 2026):** a separate plan, [Browser platform](../BrowserPlatform/README.md), developed in parallel with the Workbench; not the Workbench plan and not the security module. It runs beside the Workbench and must finish C1, C2, C4 before S1 and C3, C5 before S2. | Before F1 | Product owner |
