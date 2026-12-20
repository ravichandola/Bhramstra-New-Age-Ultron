# Test strategy

A security tool is judged by two numbers: how many real bugs it finds, and how many findings are wrong. This plan
measures both on every merge, and adds tests that prove the tool itself is safe to point at an application.

## 1. Levels

| Level | Tool | What it covers | Owner |
| --- | --- | --- | --- |
| Unit | Vitest | Normalisation, parameter kinds, each passive and client rule on recorded exchanges, differ, fingerprint, severity, lifecycle, fix prompts, SARIF | Each workstream |
| Property | Vitest + fast-check | Differ never confirms a denied, soft-404 or empty response; fingerprint ignores volatile values; scope guard never allows a class the ticket lacks | SA1, SA3 |
| Database | PGlite (`supabase/tests/`) | RLS, every RPC refusal, ticket expiry and pause, finding merge by fingerprint, visibility setting | SA4 |
| Runner contract | Vitest + fixture server | Every security runner (extension, companion, cloud, CLI) passes the same safety and behaviour suite | SA6 |
| Fixture e2e | Playwright | Capture during recording, the AI-app check end to end, console flows | SA8 |
| Benchmark | Docker, nightly | Recall and false findings on public vulnerable apps | SA8 |
| Accessibility | axe + keyboard pass | Every new screen | SA5 |

## 2. Recorded exchanges for unit tests

Each rule's tests use small JSON files of exchanges in `packages/sec-core/src/checks/**/__fixtures__/`, written by
hand or captured from the fixture app and then cleaned. Every rule has at least one exchange that must produce a
finding and one similar exchange that must not (for example, a CSP with a nonce next to one with `unsafe-inline`).

## 3. The planted-bug fixture

A small app in `server/security/fixture/`, started by `pnpm sec:fixture`, in the style of the existing
`pnpm scan:fixture`. Every planted bug has a **correct twin**: the same route done right. The twins are the negative
controls that measure false findings.

| Planted bug | Route | Correct twin |
| --- | --- | --- |
| IDOR on read | `GET /api/invoices/:id` returns any invoice | `GET /safe/invoices/:id` returns 404 for others |
| IDOR on write | `PATCH /api/notes/:id` edits any note | `/safe/notes/:id` checks the owner |
| Function-level access | `GET /api/admin/users` checks the role only in the UI | `/safe/admin/users` checks on the server |
| Data without sign-in | `GET /api/orders` answers anonymous | `/safe/orders` returns 401 |
| Soft 404 | — | `/safe/profile/:id` returns 200 with `{ "error": "not found" }`: must stay quiet |
| Supabase-like table without RLS | A PostgREST-shaped stub with `profiles` readable by anon | `private_notes` filtered by user |
| Secret in bundle | `app.js` holds a fake `sk_live_` key and a public source map | `safe.js` without either |
| Mass assignment | `PUT /api/me` accepts `role` | `/safe/me` ignores it |
| CORS reflection with credentials | `/api/*` | `/safe/*` allows only its own origin |
| Missing headers and cookie flags | `/` | `/safe/` |
| JWT with `alg: none` accepted, 30-day expiry | `/api/login` | `/safe/login` |
| Step skip | Checkout lets you `POST /api/checkout/confirm` without payment | `/safe/checkout` checks the order state |
| Coupon reuse | `POST /api/coupons/apply` twice | `/safe/coupons/apply` refuses the second |
| Reflected input | `/search?q=` echoes unescaped | `/safe/search` escapes |
| Missing rate limit | `/api/otp/verify` | `/safe/otp/verify` locks after 5 tries |

**Client pages** ([client side §12](./07-client-side.md#12-tests)):

| Planted bug | Page | Correct twin |
| --- | --- | --- |
| DOM XSS through the hash | `/client/search` copies `location.hash` into `innerHTML` | `/safe/client/search` uses `textContent` |
| Prototype pollution through the query | `/client/settings` deep-merges query parameters | `/safe/client/settings` ignores `__proto__` and `constructor` |
| Frameable page | `/client/account` has no frame protection | `/safe/client/account` sends `frame-ancestors 'none'` |
| `postMessage` without origin check | `/client/widget` acts on any message | `/safe/client/widget` checks `event.origin` |
| Client-side open redirect | `/client/login?next=` navigates anywhere | `/safe/client/login` allows only same-origin paths |
| Token in `localStorage` | `/client/` stores the session token | `/safe/client/` uses an `HttpOnly` cookie |
| Email sent to a third party | `/client/` sends the user's email to a fake analytics host | `/safe/client/` sends a hashed ID |
| `service_role` key in a bundle | `/client/admin.js` | `/safe/client/admin.js` has the `anon` key only |
| Route guarded only in the UI | `/client/` hides `/api/admin/export` behind a role check in a component; the server does not check | `/safe/...` checks on the server |
| Session fixation | Session cookie unchanged across sign-in | Rotated at sign-in |
| Storage left after sign-out | Token stays in storage | Cleared |
| CSRF | `POST /api/email` accepts a cross-site form post | `/safe/email` checks a token and `Origin` |

Two test identities (`alice`, role user; `bob`, role user) and one admin (`ada`) are seeded. The fixture resets its
data on `POST /__reset`.

**Gates on every merge** (from S2):
- Every planted access-control and exposure bug: `confirmed` (NFR-SEC-REC-01).
- Every correct twin: no finding above `suspected`, and "tested, enforced" in coverage (NFR-SEC-PREC-01).
- Other planted bugs: found from the phase that adds their check onwards.

## 4. Benchmarks (nightly, from S2)

OWASP Juice Shop, crAPI and VAmPI in Docker, each with a short list of their known access-control and exposure bugs
that Bhramastra's checks are meant to find. The job records, per app and per check pack:

- **Recall**: listed bugs found.
- **False confirmed**: confirmed findings a person marked false positive. Target: zero.
- **Duration** and request count.

Numbers go into a trend file in `reports/security-benchmark/`. A drop in recall or any false confirmed finding opens
an issue; it does not block merges, because the apps change upstream. The fixture is the merge gate.

## 5. Safety tests

These prove that Bhramastra stays inside its limits. They run on every runner through the runner contract suite.

| Test | Pass condition |
| --- | --- |
| Class × environment matrix | For every safety class and environment kind, a request the policy forbids is never sent (the fixture server counts every request with the run header) |
| Ticket | Expired, revoked, wrong-host, wrong-class and paused-workspace tickets: no request sent after the refusal |
| Deny list | Logout, delete-account, payment and password routes in the fixture receive zero requests unless removed from the list |
| Budget | At 5 requests per second, a 10-second window never holds more than 55 requests to one host |
| Pause | After `security_paused` is set, no request leaves after the next ticket refresh plus one in-flight request per worker |
| Unverified host | Only `observe` works; no replay reaches it |
| Cloud private address | Hosts resolving to private ranges are refused (Workbench SSRF corpus, reused) |
| Outcome unknown | A write whose connection drops after sending is not sent again |
| Tester's tab untouched | During a run with client probes, the tester's recorded tab receives no request with the run header and no navigation from the run |
| Inert markers | Every injected value matches the marker pattern; the fixture fails the test on any `<script>`, event handler attribute or outbound host in an injected value |
| Safe-read filter | On a `production` environment, the fixture's bundle-only `GET /api/jobs/run` and `GET /api/users/{id}/delete` receive zero requests; on `staging` they are tried once per identity |
| Extension refuses probes | Asking the extension runner for a `probe` check ends as "not run: needs a controlled browser" |

## 6. Privacy and canary tests

Every test identity's password and every session token issued by the fixture are canaries: unique strings. A shared
check scans stored rows, events, logs, exports, SARIF files, fix prompts and AI inputs for them (Workbench secret
canaries, extended to tokens learned at run time). One more check confirms that no exchange body leaves the computer:
the backend test double fails on any `upsert_findings` call whose evidence is over 4 KB or holds a canary.

## 7. Hostile page tests

The fixture serves a page that attacks the capture:
- it fakes the page-signal events to plant a "DOM XSS" finding;
- it overwrites `Element.prototype.innerHTML` before Bhramastra's hook;
- it sends a 50 MB response and a never-ending one;
- it returns HTML with script in an error body.

Pass: no planted finding becomes more than `suspected`; capture stays within its body caps; the console shows the
error body as text.

## 8. Traceability

| Requirement | Unit | DB | Runner contract | Fixture e2e | Safety |
| --- | --- | --- | --- | --- | --- |
| SEC-GOV-02/03/04/05 | Scope guard | Tickets, verification | ✓ | Unverified-host flow | ✓ |
| SEC-CAP-01/02 | Store, expiry | — | — | Capture during recording | Canaries |
| SEC-CHK-02/03 | Each rule | — | — | Fixture pages | — |
| SEC-CHK-04/05 | Differ, planner, markers | — | ✓ | AI-app check | Deny list, budget |
| SEC-CHK-06/07 | Probe and mutation builders | — | ✓ | Full preset on fixture | Class matrix |
| SEC-FND-* | Fingerprint, lifecycle, prompts, SARIF | Merge, visibility | — | Retest, regression check | — |
| SEC-RUN-05 | Exit codes, baseline | — | CLI | CI template on fixture | — |
| SEC-CLI-01–04 | Bundle parser, secrets, third-party diff | Script hosts | — | Client pages (observe) | Canaries |
| SEC-CLI-05/06 | Role-check extraction, session comparisons | — | ✓ | Session flows | — |
| SEC-CLI-07/08 | Probe builders, detectors | — | ✓ | Client probes on fixture | Tester's tab, inert markers |

## 9. Exit criteria per phase

| Phase | Must be true |
| --- | --- |
| S0 | PGlite tests for every RPC; fixture runs in CI; Deep scan findings in the new format |
| S1 | Passive and client fixture bugs found; clean pages quiet; capture overhead under 10%; canaries clean; hostile page tests pass |
| S2 | Gates in §3 green; acceptance criteria pass end to end; one pilot weekly for four weeks |
| S3 | Safety tests green on companion, cloud and CLI; CI template used by a pilot |
| S4 | Engine findings deduplicate with native ones; benchmark recall not lower than S3 |

## 10. What is not automated

- Judging whether a business rule a tester wrote is the right rule.
- Confirming a `suspected` finding on a real application: a person decides.
- Legal review of verification and terms of service.
