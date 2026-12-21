# Test strategy (STLC)

## 1. Testing lifecycle

| Phase | What happens | Entry | Exit (output) |
| --- | --- | --- | --- |
| **1. Requirement analysis** | Each requirement in [02](./02-requirements.md) is checked for being testable; unclear ones go back to the product owner | Requirement has an ID | Testable list; questions answered |
| **2. Test planning** | Levels, tools, environments, owners and risks per release (this document) | Release scope fixed | Plan agreed |
| **3. Test design** | Cases written as Given/When/Then and tied to requirement IDs; fixtures added to the corpus | Contracts for the area exist | Cases in the traceability matrix; fixtures merged |
| **4. Environment setup** | Fixture server, local Supabase, PGlite, Keycloak (OAuth), extension and companion builds | Designs merged | Environments start with one command |
| **5. Execution** | Automated in CI on each pull request; full suites on release branches; manual exploratory and accessibility sessions | Build green | Results recorded; defects filed |
| **6. Closure** | Exit criteria checked, metrics reported, lessons noted | All planned runs done | Release report: what passed, what failed, what was not tested and why |

## 2. Levels

```mermaid
flowchart TB
  E2E["End-to-end (Playwright, real extension, console, local Supabase, Keycloak)"]
  INT["Integration (runner contract, gateway routes, RPCs in PGlite, importers on real files)"]
  UNIT["Unit (engine, strategies, guard, redaction, parsers)"]
  E2E --- INT --- UNIT
```

| Level | Tool | Scope | Owner |
| --- | --- | --- | --- |
| Unit | Vitest | Pure engine code, each strategy, each assertion, the guard's address checks, redaction | Each workstream |
| Property | Vitest + `fast-check` | Variable precedence, header order, URL encoding round trips, redaction never leaks | Engine |
| Contract | Runner contract suite | Same behaviour from every runner against the fixture server | Engine + each runner workstream |
| Database | Vitest + PGlite (`supabase/tests/`) | RLS, role checks, flag checks, claim and lease, idempotency | Data |
| API | Vitest + Fastify `inject` | Gateway routes, auth, quotas, NDJSON framing | Gateway |
| Parity | Newman as a reference | Same import corpus through Newman and the CLI; compare requests sent and assertion verdicts | Importers |
| Security | Vitest + a DNS fake | SSRF corpus, `$ref` refusal, script non-execution, secret canaries, HTML sandbox | Security |
| UI component | Vitest + Testing Library | Editor, response views, import preview, runner choice | UI |
| End-to-end | Playwright (`e2e-backend/`) | Full flows with a real extension, console and local Supabase | QA |
| Performance | autocannon or k6 against the fixture server | Gateway overhead, stream count, queue start time | Operations |
| Resilience | PGlite and process kill | Worker killed mid-step, lease expiry, duplicate claims | Worker |
| Accessibility | axe in Playwright + manual keyboard pass | Every Workbench screen | UI |

## 3. Fixtures

**Fixture server** (`packages/api-testing/src/fixtureServer.ts`, Node built-ins). Start it with
`startWorkbenchFixtureServer()` and call `close()` in test teardown. Each instance binds to loopback on an
ephemeral port. Use synthetic request data.

| Route | Behaviour |
| --- | --- |
| `/echo` | Echoes the method, raw request target, ordered raw headers and base64 body. Refuses bodies over 1 MiB. |
| `/redirect/<status>` | Returns 301, 302, 303, 307 or 308 with `Location: /echo`. |
| `/cookies` | Returns two independent `Set-Cookie` headers. |
| `/delay/headers` | Delays sending the headers and body. |
| `/stream` | Sends a text chunk and delays the last chunk. |
| `/binary` | Sends a small binary response. |
| `/status/500` | Returns a completed HTTP 500 response. |
| `/drop` | Reads the request body, then closes the connection before responding. |

The remaining fixtures cover these cases.

- Redirect chains and a cross-origin hop.
- A wider set of cookie attributes.
- Gzip, brotli and deflate bodies and decompression limits.
- A never-ending body to test cancellation.
- 401 with `WWW-Authenticate`, an OAuth token endpoint, and an echo that checks a bearer token.

**Import corpus** (`packages/api-testing/src/corpus/`): real-world-shaped Postman collections (nested folders, auth
inheritance, disabled items, variables of each scope, scripts) and OpenAPI files (3.0, 3.1, Swagger 2.0, local and
external `$ref`, `allOf`/`oneOf`, `nullable`). Each file has an expected `ImportPlan` snapshot.

**SSRF corpus**: every blocked range; decimal, octal and hex IPv4; IPv4-mapped IPv6; a trailing dot; uppercase
schemes; userinfo in the URL; a public host redirecting to `169.254.169.254`; and a DNS fake that answers public
first and private second.

**Secret canaries**: unique strings set as secret values in every test that sends. A shared check scans stored
rows, logs, emitted events and exported files for them.

## 4. Test data

- Tests never use real customer data. Fixtures and generated values only.
- Database tests use the `teamDb()` helper pattern from `supabase/tests/team.ts` (owner, admin, reviewer, tester,
  outsider).
- End-to-end tests create unique accounts per run, as `e2e-backend/support.ts` does.
- OAuth is tested against Keycloak in Docker with a realm file in the repo, never against a real provider's account.
  Until that exists, the fixture server has a token endpoint and a protected route, and
  `src/apiWorkbench/oauthFixture.test.ts` runs the real runner and token client against them over loopback (token,
  reuse, renewal after a revoked token, a wrong client secret). The authorization-code sign-in window is checked by hand
  in Chrome.

## 5. Traceability

Each test names the requirement it covers in its title or a comment, for example `// WB-EXE-08`. A script lists
requirement IDs that no test mentions and fails CI for `Must` items of the current release.

| Requirement | Unit | Contract | DB | E2E | Security |
| --- | --- | --- | --- | --- | --- |
| WB-ACC-01 flag | | | flag refuses RPCs | turning on shows the page | route refuses when off |
| WB-REQ-02 request shape | compile | repeated headers, each body kind | | | |
| WB-ENV-02 secret references | redaction | | no value column | export has no value | canary |
| WB-EXE-02 stream and cancel | | cancel before and after sending | | Send and Cancel in the UI | |
| WB-EXE-03 redirects | policy table | every 3xx code | | | credentials dropped across origins |
| WB-EXE-08 cloud guard | address table | | | | SSRF corpus |
| WB-IMP-03 safe import | | | | | `$ref`, no requests, no scripts |
| WB-IMP-04 re-import | plan diff | | | edit kept | |
| WB-AST-03 not checked | truncated-body case | | | | |
| WB-RUN-04 outcome unknown | state machine | drop after body | lease fencing | | |
| WB-CI-01 exit codes | | | | CLI against fixtures | |

## 6. Entry and exit criteria per release

| Release | Enter testing when | Leave testing when |
| --- | --- | --- |
| R1 | Contracts v1 and fixture server merged | All R1 `Must` requirements traced and passing; SSRF corpus 100% refused; 0 open Critical or High defects; accessibility check passed |
| R2 | Queue and worker merged | Pack verdicts identical across cloud, companion and CLI on the corpus; resilience tests pass 20 times in a row; secret canaries clean |
| R3 | Evidence linking merged | Pilot measured; no false link above the confidence threshold in the labelled set |
| R4 | Each capability merged | Its parity matrix row has observed results |

## 7. Defects

| Severity | Meaning | Example | Fix before |
| --- | --- | --- | --- |
| Critical | Security or data loss, or a false pass | Cloud runner reaches a private address; a skipped assertion shown as passed | The next merge |
| High | Main flow broken, no workaround | Send never completes on the browser runner | Release |
| Medium | Wrong result with a workaround | A header in the wrong order | Next release |
| Low | Cosmetic | Label truncated | When convenient |

A defect report has the requirement ID, runner, versions (console, extension, companion), steps, expected and actual
results, and the trace ID. It never includes secrets or customer data.

## 8. Metrics

- Requirement coverage: share of `Must` requirements with a passing test.
- Runner parity: share of contract cases passing per runner.
- Import parity: share of the corpus where Newman and the CLI agree.
- Escaped defects per release, and their level of origin.
- Flaky tests: any test that failed and then passed unchanged is quarantined and fixed within one week.

## 9. What is not automated

- Real customer OAuth providers and corporate networks (checked by hand in the pilot, with the customer).
- Visual review of new screens: screenshots in each pull request.
- Exploratory sessions before each release: 1 hour per persona, notes attached to the release report.

## Manual checks for Console Send

Run these in Chrome with an unpacked build made with `WXT_WORKBENCH_BRIDGE=1` and `WXT_ADMIN_URL` set, because the
extension window and the worker lifetime cannot be tested in Vitest.

- The approval window opens on the first send to a new address, and closing it counts as a denial.
- **Allow** is remembered after restarting Chrome; **Remove** under Approved API destinations asks again.
- Stop the worker in `chrome://serviceworker-internals` during the approval and during a slow response: the Console
  shows that the extension stopped, and nothing is resent.
- A 90-second response completes.
- Targets on `localhost` and on a LAN address work, or show Chrome's local network prompt.
- Reloading the Console during a send cancels the request.
- The approval page cannot be opened inside a frame on another site.
