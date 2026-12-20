# Roadmap and work plan

## 1. Order: the Workbench and the browser platform first, then security on top

**Recommendation.** Build the security module only on finished foundations. The Workbench pieces (W) and the
browser platform pieces (C) in §2 are built first, by their own owners, and each security phase starts only when its
gate is on `main`. Security code never builds a private copy of a foundation to get started sooner: that is how two
engines and two CDP layers would appear.

```mermaid
flowchart LR
  subgraph Workbench
    R0["R0 Foundation"] --> R1["R1 Client"] --> R2["R2 Regression"] --> R3["R3 Evidence"] --> R4["R4 Parity"]
  end
  subgraph Platform["Browser platform"]
    C1["C1 Debugger broker"] --> C2["C2 Capture core"]
    C4["C4 Hook library"]
    C3["C3 Journey driver"]
    C5["C5 Session export"]
  end
  subgraph Security
    S0["S0 Foundation"] --> S1["S1 See"] --> S2["S2 Prove"] --> S3["S3 Probe and gate"] --> S4["S4 Breadth"] --> S5["S5 Team"]
  end
  R1 -->|"Gate F1"| S1
  C2 -->|"Gate F1"| S1
  C4 -->|"Gate F1"| S1
  R2 -->|"Gate F2"| S2
  C3 -->|"Gate F2"| S2
  C5 -->|"Gate F2"| S2
  R3 -->|"Gate F3"| S3
  R4 -.-> S4
```

| When | Security work | Gate that must be on `main` first |
| --- | --- | --- |
| During Workbench R0 | Asks W1–W10 recorded in the Workbench docs (done: [WB-EXT](../Workbench/02-requirements.md#extension-points-for-security-ext), [ADR-013](../Workbench/09-decision-log.md#adr-013-extension-points-for-security-testing)); spikes SP1–SP8 | — |
| During Workbench R2 | **S0 Foundation**: contracts, findings, targets, verification, tickets, fixture. Pure code and database only | Workbench contracts package |
| After gate F1 | **S1 See**: capture, inventory, passive and client checks, findings, reports | F1 |
| After gate F2 | **S2 Prove**: identities, access-control matrix, BaaS, session checks, regression checks | F2 |
| After gate F3 | **S3 Probe and gate**: probes, client probes in the controlled browser, journey mutations, CI gate, cloud runs | F3 |
| After Workbench R4 | **S4 Breadth**: ZAP, Nuclei, imports, race, GraphQL, WebSocket | R4 |
| Any time after S3 | **S5 Team**: assignment, Jira, SLAs, coverage reports, MCP for coding assistants | — |

**The first thing a customer can use is S1 + S2: the "AI-app check".** S1 alone (passive and client-side findings,
no setup) can go to pilots first.

## 2. Build first: what the security module needs

### Workbench pieces (W)

Recorded in the Workbench requirements as WB-EXT-01 to WB-EXT-10 and in Workbench ADR-013. They change nothing for
Workbench users; they keep the engine open for security.

| # | Piece | Needed by | Why |
| --- | --- | --- | --- |
| W3 | Full exchange in the result, for a trusted caller in the same process | S1 | Evidence; Workbench sends feed passive checks |
| W7 | Capabilities `cookieHeader`, `rawCapture`, `concurrentSends` | S1 | The run planner picks a runner that can do the check |
| W9 | Redactor accepts secret values learned at run time | S1 | Session tokens never reach evidence |
| W1 | Named auth profiles that a run can swap | S2 | The matrix sends one request as several identities |
| W2 | `ExecuteInput` takes an auth override and a variables override | S2 | Replay without editing saved definitions |
| W4 | Open assertion registry | S2 | "Denied for identity", "no owner marker" |
| W5 | Identity per suite step | S2 | Regression checks for access control |
| W8 | Environment `kind` and `disposable` | S2 | Safety classes depend on them |
| W10 | `api_operations` and evidence links readable by security RPCs | S2 | Inventory seed, journey → endpoints |
| W6 | More job kinds on `api_jobs`, worker dispatch by kind | S3 | One queue for security cloud runs |

### Browser platform pieces (C)

Built by a separate **platform track (PF)**, decided 21 December 2026: not part of the Workbench plan and not part of
the security module. PF runs beside the Workbench. Its full plan is [Browser platform](../BrowserPlatform/README.md). These live in shared code, not in `src/security/`, because the recorder, Deep scan, the AI Tester and the Workbench
use them too.

| # | Piece | Today | What to build | Needed by | Also helps |
| --- | --- | --- | --- | --- | --- |
| C1 | **Debugger attach broker** | [diagnosticsSession.ts](../../src/agent/diagnosticsSession.ts) and [browserCdpTelemetry.ts](../../src/scan/browserCdpTelemetry.ts) each call `chrome.debugger.attach`; a second attach to the same tab fails | One attach per tab, reference-counted clients, detach when the last leaves, `onDetach` handling (the user cancels the debugging bar), state in `chrome.storage.session` so a restarted worker re-attaches | S1 | AI Tester and in-Chrome Deep scan stop colliding |
| C2 | **Capture core** | The [network tracker](../../src/collector/networkTracker.ts) counts requests in flight only | CDP `Network`, `Audits`, `Debugger.scriptParsed` and `Target.setAutoAttach` for frames and workers; exchanges and scripts streamed to Dexie with caps, hashes and expiry; each linked to the recorder's current step | S1 | **Workbench R3** (step → API operation candidates needs a step's traffic); failure diagnosis in reports |
| C4 | **Page hook library** | [Network tracker](../../src/collector/networkTracker.ts) and page hooks are separate small scripts | One self-contained page-world library, loaded by the main-world content script and by CDP init scripts, run-scoped event names, never throws, versioned | S1 | Recorder's dialog and permission hooks share one loader |
| C3 | **Step-level journey driver** | [replay.ts](../../server/scan/replay.ts) turns a recording into one Playwright spec and runs it whole | `open(identity)`, `runTo(step)`, `snapshot()`, init scripts, capture on; uses the companion's saved logins ([AuthStore](../../server/scan/suite/auth.ts)) | S2 | Re-run a failed regression test up to the failing step; AI Tester |
| C5 | **Session export** | Saved logins exist for suites in the companion | From a signed-in tab, export cookies and storage (`chrome.cookies`, CDP `Storage`) to a companion storage state and to a Workbench "browser session" auth profile | S2 | Workbench sends with the tester's session; suites without a login script |

### Gates

| Gate | On `main` | Opens |
| --- | --- | --- |
| **F1** | Workbench R1; W3, W7, W9; C1, C2, C4 | S1 |
| **F2** | Workbench R2; W1, W2, W4, W5, W8, W10; C3, C5 | S2 |
| **F3** | Workbench R3; W6 | S3 |

A gate is met when the pieces are merged with their tests, documented, and used by at least one non-security
feature (for C pieces), so they are not built to fit security alone.

## 3. Phases

### S0 Foundation

| Item | Requirements |
| --- | --- |
| `sec-contracts` v1; `sec-core` skeleton with registry, scope guard, fingerprint, severity, lifecycle | SEC-CHK-01, SEC-FND-01/02 |
| Migrations: settings, targets, hosts, environments, findings, occurrences, events, tickets; RLS; PGlite tests | SEC-GOV-01/03/08/09, SEC-IDN-01 |
| Host verification (DNS TXT, well-known file) through the gateway and its guard; admin allowlist with a reason | SEC-GOV-02 |
| Ticket signing, refresh, pause | SEC-GOV-04/05 |
| Safety rules for client probes in the scope guard | SEC-CLI-08 |
| Feature access entry `security` | SEC-GOV-01 |
| Planted-bug fixture (API and client pages) and the benchmark harness | NFR-SEC-PREC-01, NFR-SEC-REC-01 |
| Adapter: Deep scan `SECURITY_HEADER` and `BROWSER_ISSUE` become findings | SEC-FND-01 |

**Exit gate:** PGlite tests for every RPC and refusal; the fixture runs in CI; a Deep scan of the fixture produces
findings in the new format.

### S1 See (no setup, `observe` only)

| Item | Requirements |
| --- | --- |
| Security capture switch in the recorder, on the C2 capture core | SEC-CAP-01/02 |
| Inventory: normalisation, parameter kinds, OpenAPI, Workbench and bundle sources | SEC-CAP-03/04/05, SEC-CLI-01 |
| Passive packs: headers, cookies, CORS, leaks, JWT; Deep scan uses them | SEC-CHK-02 |
| Client packs: secrets, source maps, libraries, storage, CSP quality, forms, third-party inventory and token leaks, DOM sinks (suspected) | SEC-CHK-03, SEC-CLI-02/03/04 |
| Findings: confidence, severity, lifecycle, visibility; side panel and console lists | SEC-FND-03/04/05, SEC-GOV-09 |
| Fix prompts v1 (templates) | SEC-FND-07 |
| Reports: Markdown, HTML, JSON, SARIF; coverage | SEC-RUN-03/04 |
| Scope editor and deny list | SEC-GOV-06 |

**Exit gate:** every passive and observe-level client bug in the fixture found; zero findings on the twins; capture
overhead under 10%; canaries clean; hostile page tests pass; pilot with two teams on S1 alone.

### S2 Prove (the AI-app check)

| Item | Requirements |
| --- | --- |
| Identities with Workbench auth profiles and browser sessions (C5); session store; refresh | SEC-IDN-02/03/04 |
| Owner markers learned and editable | SEC-IDN-05 |
| Access-control matrix (`replay_read`): object, function (including UI-only guarded routes from bundles), anonymous | SEC-CHK-04, SEC-CLI-05 |
| Supabase and Firebase exposure | SEC-CHK-05 |
| Session checks in the controlled browser (C3): fixation, sign-out, cache | SEC-CLI-06 |
| Third-party leaks of owner markers | SEC-CLI-04 |
| Budgets and governor | SEC-GOV-07 |
| Reproduction, retest, keep as regression check | SEC-FND-06/08 |
| Runs from the console on this computer | SEC-RUN-02 |
| Preset "AI-app check" | SEC-RUN-01 |

**Exit gate:** NFR-SEC-PREC-01 and NFR-SEC-REC-01 green; the acceptance criteria in
[requirements §7](./01-requirements.md#7-acceptance-criteria-for-the-key-flows) pass end to end; one pilot runs it
weekly for four weeks.

### S3 Probe and gate (disposable environments)

| Item | Requirements |
| --- | --- |
| `replay_write` variants of the matrix with canary objects | SEC-CHK-04 |
| Native API probes, mass assignment, rate limit | SEC-CHK-06 |
| Client probes in the controlled browser: DOM XSS, prototype pollution, clickjacking, `postMessage`, open redirect, CSRF | SEC-CLI-07 |
| Journey mutations with tester rules | SEC-CHK-07 |
| CLI, baseline, suppressions file, CI templates | SEC-RUN-05, SEC-FND-09 |
| Cloud `sec_cloud` jobs and schedules on verified public targets | SEC-RUN-06 |
| Out-of-band checks (if Q4 is answered) | SEC-CHK-08 |

**Exit gate:** safety test suite green on companion, cloud and CLI; no request to a deny-listed path; every client
probe in the fixture confirmed and every twin quiet; unknown write outcomes never retried; CI template used by a
pilot.

### S4 Breadth

ZAP and Nuclei adapters (SEC-CHK-09), imports from pentest reports, ZAP, Burp and SARIF (SEC-FND-11), race
conditions (SEC-CHK-10), GraphQL and WebSocket (SEC-CHK-11).

**Exit gate:** engine findings deduplicate with native ones by fingerprint on the fixture; recall on the external
benchmarks not lower than S3's.

### S5 Team

Assignment, comments and Jira (SEC-FND-10), SLAs and ageing, coverage reports against ASVS and WSTG with honest
"partly covered" counts, executive summary, MCP server for coding assistants (SEC-RUN-07).

## 4. Spikes

SP1, SP6, SP7 and SP8 belong to the [browser platform plan](../BrowserPlatform/README.md#9-spikes) and run in its P0.

| Spike | Question | Done when |
| --- | --- | --- |
| SP1 | Does CDP capture during recording break any recorder behaviour, and what does it cost? | Recorder e2e suite green with capture on; overhead measured |
| SP2 | Can the extension replay as a cookie-session identity with `declarativeNetRequest` setting `Cookie` per request, without touching the tester's own session? | Prototype or a written "no" (answers Q3) |
| SP3 | Can a fresh owner baseline and the differ separate soft-404 pages from leaks on three real apps? | Precision and recall written down |
| SP4 | Size and start time of ZAP with a bundled Java runtime | Numbers that answer Q5 |
| SP5 | Signing tickets in Postgres (`pgsodium`) or in an Edge Function | One chosen, with a PGlite test path |
| SP6 | Does one debugger broker work alongside DevTools, the AI Tester and in-Chrome Deep scan on the same tab? | C1 prototype passes the three features' tests |
| SP7 | Can a recording replay step by step in the companion, stop at a step and hand over the page, with healed steps reported? | C3 prototype on five fixture journeys |
| SP8 | Do the page hooks keep working, and cost under 5%, on React, Vue, Angular, Next.js and a Trusted Types page? | Measured on five sample apps |

## 5. Workstreams and path ownership

The same rules as the [Workbench work plan](../Workbench/07-agent-work-plan.md): each workstream owns its paths,
contracts change only by a reviewed pull request, and security-sensitive pull requests wait for the security review.

| ID | Workstream | Owns | Reads |
| --- | --- | --- | --- |
| PF | Browser platform (C1–C5), [own plan](../BrowserPlatform/README.md#10-ownership-and-paths) | `src/shared/cdp/` (broker, capture core), `src/shared/pagehooks/` (loader), `server/scan/journey/` (driver) | Recorder, Deep scan, AI Tester |
| SA1 | Contracts and core rules | `packages/sec-contracts/`, `packages/sec-core/` (except `authz/`, `checks/authz`, `checks/baas`, `client/`) | Workbench contracts |
| SA2 | Capture and client checks | `src/security/capture/`, `packages/sec-core/src/client/` (including the sink hook module for C4), `checks/client/*` | C2, C4 |
| SA3 | Identities and access control | `packages/sec-core/src/authz/`, `checks/authz`, `checks/baas`, `src/security/run/` | Workbench auth, C5 |
| SA4 | Data | `supabase/migrations/*sec*`, `supabase/tests/sec*` | Workbench tables |
| SA5 | Console | `web/src/features/security/`, its ports and adapters | Workbench UI patterns |
| SA6 | Node runner, controlled browser and engines | `packages/sec-node/`, `server/security/` | Companion, worker, C3 |
| SA7 | CI and reports | `packages/sec-core/src/report/`, `server/security/cli/` | Workbench CLI |
| SA8 | Fixture and benchmarks | `server/security/fixture/`, `e2e/security/` | — |
| SA9 | Security review | Threat model ([HLD §8](./02-architecture-hld.md#8-threat-model-of-bhramastra-itself)), safety tests | Everything: reviews only |

The Workbench workstreams (A1–A9) own the W pieces.

## 6. Waves

| Wave | Content | Workstreams | Phase |
| --- | --- | --- | --- |
| 0 | Spikes SP1–SP8 | Architect, PF, SA3, SA4 | Before S0 |
| F | C1, C2, C4 (for F1); C3, C5 (for F2); W pieces inside Workbench waves | PF, Workbench A1–A6 | Before S1, S2 |
| 1 | Contracts, migrations and RPCs, ticket, verification, fixture, Deep scan adapter | SA1, SA4, SA8 | S0 |
| 2 | Security capture, inventory, passive and client packs, findings lists, reports, fix prompts | SA1, SA2, SA5, SA7 | S1 |
| 3 | Identities, matrix, BaaS, session checks, governor, retest, regression checks, console runs | SA3, SA2, SA5, SA6 | S2 |
| 4 | API probes, client probes, mutations, CLI and CI gate, cloud jobs, OAST | SA6, SA2, SA7, SA3 | S3 |
| 5 | Engines and imports; then team features | SA6, SA7, SA5 | S4, S5 |

Every pull request goes through the repository's [feature workflow](../agentic-workflow.md): plan, tests first,
`pnpm verify`, independent review. SA9 reviews any change to the scope guard, tickets, the redactor, the debugger
broker, capture, hooks, RLS or an engine adapter before it merges, even when CI is green.

## 7. Risks

| Risk | Likelihood | Impact | Mitigation | Owner |
| --- | --- | --- | --- | --- |
| False positives make teams ignore findings | High | High | Differential proof and markers for "confirmed"; precision gate on every merge; suspected kept out of the list | SA1, SA2, SA3 |
| A check damages a customer's data | Medium | High | Safety classes, disposable-only writes and probes, canary objects, deny list, outcome-unknown never retried | SA9 |
| Bhramastra is used against sites the user does not own | Medium | High | Verification or admin allowlist with a reason, cloud enforcement, per-host limits, activity log, terms | SA4, SA9 |
| Evidence leaks tokens or personal data | Medium | High | Local-only exchanges and scripts, runtime redaction, 4 KB excerpts, canaries | SA2, SA9 |
| Security starts before its foundations and builds its own copies | Medium | High | Gates F1–F3; no security code in `src/shared/cdp/` or the Workbench engine | Architect |
| Workbench design changes make W pieces expensive | Low (now recorded) | Medium | WB-EXT requirements and ADR-013 | Architect |
| Page hooks break an application | Medium | Medium | Hooks only while capture is on; SP8; never throw; one switch to turn them off | PF |
| Chrome Web Store review objects to security features | Low | High | Probes live in the companion; store wording reviewed (Q7) | Product |
| CDP capture's "debugging" bar worries users | Medium | Low | Explain before the first capture; capture is opt-in per recording | SA5 |
| ZAP is too heavy for the companion | Medium | Low | Engines are optional; Nuclei first if ZAP fails SP4 | SA6 |
