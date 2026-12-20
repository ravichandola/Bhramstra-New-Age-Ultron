# Low-level design

## 1. Packages and folders

```
packages/sec-contracts/src/
  target.ts identity.ts exchange.ts endpoint.ts check.ts finding.ts ticket.ts run.ts events.ts
packages/sec-core/src/
  scope/        ScopeGuard, deny list, safety-class policy
  inventory/    normalise paths, classify parameters, merge sources (traffic, OpenAPI, Workbench, bundle)
  client/       bundle/ (parse, secrets, endpoints, role checks, libraries), dom/, storage/, thirdparty/,
                hooks/ (sink hook module for the platform loader, C4), probes/ (injection builders), detect/ (marker detectors)
  checks/       registry.ts, passive/*, client/*, authz/*, baas/*, probe/*, journey/*
  authz/        planner.ts, differ.ts, markers.ts
  findings/     fingerprint.ts, severity.ts, confidence.ts, lifecycle.ts, merge.ts
  evidence/     excerpt.ts, redact.ts (wraps Workbench redact)
  report/       markdown.ts, html.ts, json.ts, sarif.ts, coverage.ts
  fix/          prompt.ts, templates/*
  run/          orchestrator.ts (pure state machine over ports)
packages/sec-node/src/
  governor.ts ticketVerify.ts oast.ts race.ts engines/{zap,nuclei}.ts
src/security/
  capture/      cdpCapture.ts, pageSignals.ts (page world), bundleFetch.ts, exchangeStore.ts
  run/          browserSecRunner.ts, sessionStore.ts, dnrCookie.ts (spike SP2)
server/security/
  routes.ts (/v1/sec/*), worker/handler.ts, cli/command.ts, engines/manager.ts,
  browser/ (controlled browser on the C3 journey driver, loopback test origin), fixture/
src/shared/cdp/          debugger broker (C1) and capture core (C2): shared platform, not security code
src/shared/pagehooks/    page hook loader (C4): shared platform
server/scan/journey/     step-level journey driver (C3): shared platform
web/src/features/security/
  targets/ identities/ inventory/ runs/ findings/ coverage/ settings/
```

The same open/closed registries as the Workbench: checks, engines, report formats and fix templates are each one
file plus one registry line.

## 2. Core types (`sec-contracts`)

```ts
type SafetyClass = 'observe' | 'replay_read' | 'replay_write' | 'probe' | 'stress';
type EnvKind = 'local' | 'development' | 'test' | 'staging' | 'production';

interface Target {
  id: string; name: string; criticality: 'low' | 'medium' | 'high';
  hosts: { pattern: string; verified: 'dns' | 'file' | 'allowlist' | 'loopback' | 'private_ack' | 'none' }[];
  environments: { id: string; apiEnvironmentId?: string; kind: EnvKind; disposable: boolean }[];
  scope: { include: string[]; exclude: string[]; deny: string[] };            // path globs
}

interface Identity {
  id: string; targetId: string; label: string; roles: string[];
  auth: AuthProfileRef | { kind: 'browser_session' };                        // Workbench auth profile (W1)
  markers: { kind: 'user_id' | 'email' | 'object_id' | 'text'; value: string; learned: boolean }[];
}
const ANONYMOUS = 'anonymous' as const;

interface Exchange {
  id: string; captureId: string; stepId?: string; identityId?: string; at: number;
  request: { method: string; url: string; headers: [string, string][]; body?: Body };
  response?: { status: number; headers: [string, string][]; body?: Body; mime?: string };
  source: 'recording' | 'workbench' | 'replay' | 'engine';
  truncated: boolean;
}
type Body = { encoding: 'utf8' | 'base64'; data: string; bytes: number };

interface Endpoint {
  id: string; targetId: string; method: string; host: string; template: string;   // /api/invoices/{id}
  params: Param[]; seenBy: string[]; declared: boolean; operationId?: string;
}
interface Param {
  name: string; in: 'path' | 'query' | 'header' | 'cookie' | 'body';
  pointer?: string;                                                         // JSON pointer for body fields
  kind: 'identifier' | 'number' | 'money' | 'enum' | 'free_text' | 'secret_like' | 'unknown';
}

interface CheckSpec {
  id: string; version: number; title: string; safety: SafetyClass;
  category: 'access_control' | 'exposure' | 'config' | 'client' | 'input' | 'logic' | 'session';
  cwe: number[]; refs: { asvs?: string[]; wstg?: string[]; apiTop10?: string[] };   // only what it truly verifies
  needs: { identities?: number; disposable?: boolean; capabilities?: (keyof SecCapabilities)[] };
  cvss: string;                                                             // CVSS 4.0 base vector
}

type Confidence = 'confirmed' | 'likely' | 'suspected';
type FindingStatus = 'new' | 'triaged' | 'confirmed' | 'fixed' | 'reopened' | 'false_positive' | 'accepted_risk';
type Source = 'native' | 'deep_scan' | 'zap' | 'nuclei' | 'manual' | 'import';

interface FindingDraft {                                                    // what a check emits
  checkId: string; checkVersion: number; endpointId?: string; location: string;   // param, header or script URL
  identities?: { owner?: string; actor: string };
  confidence: Confidence; title: string; observed: string; expected: string;
  evidence: EvidenceExcerpt[]; reproduction?: ReproductionRef; source: Source;
}
interface EvidenceExcerpt {
  label: string; exchangeId?: string; text: string;                         // redacted, ≤ 4 KB
  sha256: string;                                                           // of the full redacted exchange
}
interface ReproductionRef { definition: RequestDefinition; identityId: string; expect: SecurityAssertion }
```

## 3. Ports (`sec-core`)

`sec-core` uses the Workbench `Runner` to send, and adds four ports of its own:

```ts
interface ExchangeSource { list(filter: ExchangeFilter): AsyncIterable<Exchange> }       // Dexie or run memory
interface SessionProvider { sessionFor(identityId: string): Promise<SessionHandle | 'failed'> } // signs in, refreshes
interface FindingSink { emit(f: FindingDraft): void; coverage(c: CoverageEvent): void }
interface Governor { acquire(host: string, cls: SafetyClass, signal: AbortSignal): Promise<void> } // throws on budget end

interface SecurityRunner {
  capabilities(): SecCapabilities;                                          // Workbench caps + capture, stress, oast, engines
  run(input: SecRunInput, sink: FindingSink, signal: AbortSignal): Promise<SecRunResult>;
}
```

Every send goes through one function, so no check can skip the guards:

```ts
async function send(ctx: RunCtx, req: RequestDefinition, as: string, cls: SafetyClass): Promise<Exchange> {
  ctx.scope.assertAllowed(req, cls);          // ticket hosts and classes, scope, deny list; throws ScopeRefusal
  await ctx.governor.acquire(hostOf(req), cls, ctx.signal);
  const session = await ctx.sessions.sessionFor(as);
  const result = await ctx.runner.execute(
    { definition: req, authOverride: session.auth, headers: [['X-Bhramastra-Run', ctx.runId]] },  // W2
    ctx.events, ctx.signal);
  ctx.redactor.learn(session.secrets);        // W9: tokens never reach evidence
  return toExchange(result, 'replay', as);    // W3: full exchange
}
```

A `ScopeRefusal` is recorded as coverage ("not run: outside scope"), never as an error that stops the run.

## 4. Capture in the extension

Capture is built on the shared platform: the debugger broker (C1) owns `chrome.debugger.attach`, and the capture core
(C2) streams exchanges and scripts. Security turns the core on for a recording and reads what it stores. The client
side (scripts, hooks, DOM, storage) is in [client-side security testing](./07-client-side.md).

**Attach.** When a recording starts with Security capture on, the worker asks the broker for a client on each bound
tab (the broker attaches with protocol `1.3` if no other client holds the tab) and enables `Network` with `maxPostDataSize: 65536`. Chrome shows its "is debugging this
browser" bar; the panel explains it before the first capture. Related tabs enrolled by the recorder are attached too.

**Events used.**

| CDP event | Used for |
| --- | --- |
| `Network.requestWillBeSent` | Method, URL, headers, post data, initiator, redirects |
| `Network.requestWillBeSentExtraInfo` | Headers as really sent, including `Cookie` |
| `Network.responseReceived` | Status, headers, MIME type |
| `Network.responseReceivedExtraInfo` | `Set-Cookie` and blocked cookies |
| `Network.loadingFinished` → `Network.getResponseBody` | Body, only for `document`, `xhr`, `fetch`, `script` and JSON-like MIME types, capped at 256 KB (scripts 5 MB, for bundle checks) |
| `Network.webSocketFrameSent/Received` | Counted for coverage only until S4 |

**Store.** The capture core writes exchanges and scripts to its Dexie tables `capturedExchanges` and
`capturedScripts` with `expiresAt`, and removes expired rows on worker start
([browser platform §6](../BrowserPlatform/README.md#6-c2-capture-core)). Security reads them; it adds no table of its own. Each exchange carries the current step ID from the recorder's binding, so a
journey knows which endpoints it calls.

**Page signals.** The hook library (C4, [client side §4](./07-client-side.md#4-page-hooks)) runs in the page world only while capture is on. It wraps `innerHTML`, `outerHTML`,
`insertAdjacentHTML`, `document.write`, `eval`, `Function`, string `setTimeout`, and location assignments, and
reports when a value that came from `location`, `document.referrer` or `postMessage` reaches one of them. It
records `addEventListener('message')` handlers and whether the handler reads `event.origin`, and storage writes of
token-like values. Like the network tracker, it never throws and uses a DOM `CustomEvent`. Its reports are
`suspected` until a check confirms them by a page load with a harmless marker (a `probe`, disposable only).

## 5. Inventory

**Path normalisation.** A segment becomes a parameter when it is a number, a UUID, a hex or base64-like token of 16
or more characters, an email, or when two or more captures differ only in that segment and the OpenAPI operation (if
any) says so. Known words (`me`, `new`, `edit`, `settings`) stay literal. Declared OpenAPI templates win over learned
ones.

**Parameter kinds.** `identifier` for path parameters above and body or query fields named `id`, `*Id`, `*_id`,
`uuid` or holding UUIDs; `money` for `price`, `amount`, `total`, `cost`; `secret_like` for names matching the
Workbench credential pattern; `number`, `enum` (few distinct values), `free_text` otherwise.

**Merge.** Sources are recordings, Workbench sends and runs, and OpenAPI operations. An endpoint records which
identities called it and whether it ever answered without sign-in.

## 6. Checks

### Interface

```ts
interface Check {
  spec: CheckSpec;
  applies(e: Endpoint, ctx: PlanCtx): boolean;
  run(ctx: CheckCtx): AsyncIterable<FindingDraft | CoverageEvent>;
}
```

### First rule set

| Pack | Checks (examples) | Class | Phase |
| --- | --- | --- | --- |
| `passive.headers` | CSP missing or unsafe (`unsafe-inline` scripts, `*` sources), HSTS, `X-Content-Type-Options`, frame protection, `Referrer-Policy` | observe | S1 |
| `passive.cookies` | Session cookie without `HttpOnly`, `Secure`, `SameSite` | observe | S1 |
| `passive.cors` | `Access-Control-Allow-Origin: *` with credentials, reflected origin seen in traffic | observe | S1 |
| `passive.leaks` | Stack traces, SQL errors, framework debug pages, internal IPs, tokens in URLs, personal data patterns in responses to anonymous | observe | S1 |
| `passive.jwt` | `alg: none` or HS256 with a weak key from a short list, missing `exp`, lifetime over 24 h, sensitive claims | observe | S1 |
| `client.*` (observe) | Secrets and `service_role` keys in bundles, source maps, OSV libraries, hidden endpoints, storage tokens, third-party inventory and leaks, CSP quality, forms, URL data reaching sinks (suspected) | observe | S1 |
| `client.session.*` | Fixation, sign-out, cache, in the controlled browser | replay_read | S2 |
| `client.*` (probes) | DOM XSS, prototype pollution, clickjacking, `postMessage`, open redirect, CSRF, confirmed by markers | probe / replay_write | S3 |
| `authz.object` | Another identity reads or changes an object it does not own | replay_read / replay_write | S2 / S3 |
| `authz.function` | A lower role calls an endpoint only a higher role was seen calling | replay_read / replay_write | S2 / S3 |
| `authz.anonymous` | An endpoint seen only with sign-in answers without it | replay_read | S2 |
| `baas.supabase` | PostgREST tables readable with the public anon key, or by another identity, beyond its own rows | replay_read | S2 |
| `baas.firebase` | Firestore or Realtime Database paths readable without matching rules | replay_read | S2 |
| `probe.reflect` | A harmless marker in a parameter comes back unescaped in HTML | probe | S3 |
| `probe.redirect`, `probe.cors` | Open redirect; CORS reflecting an attacker origin with credentials | probe | S3 |
| `probe.mass_assign` | Own update with `role`, `isAdmin`, `ownerId` added; read back | replay_write | S3 |
| `stress.ratelimit` | 30 wrong sign-ins or codes in a minute are all accepted for checking | stress | S3 |
| `journey.*` | Skip, reorder, repeat, tamper (rules stated by the tester) | replay_write | S3 |

### Access-control planner and differ

**Bundle-only endpoints.** An endpoint known only from a bundle has no captured exchange. The planner builds a `GET`
from its template and the owner's identifiers, and on production includes it only if it passes the safe-read filter
([client side §5](./07-client-side.md#5-bundle-analysis)).

**Plan.** For each endpoint with an `identifier` parameter or seen only with sign-in, pick the newest captured
exchange by its owner identity. Skip methods above the run's classes. Skip deny-listed paths. Order by risk: writes
before reads, endpoints with personal-data fields first.

**Send.** Owner (fresh baseline), each other identity, anonymous. Each through `send()` above.

**Decide.**

```ts
function decide(owner: Exchange, other: Exchange, markers: Marker[]): Verdict {
  if (!ok2xx(owner)) return 'inconclusive';                              // baseline broken
  if (denied(other)) return 'enforced';                                   // 401, 403, 404, or an error body
  const leaked = markers.filter((m) => contains(other.response, m.value));
  const similar = structureSimilarity(owner.response, other.response);     // JSON key paths, 0–1
  if (leaked.length > 0 && similar > 0.8) return 'confirmed';
  if (similar > 0.9 && sameLength(owner, other, 0.05)) return 'likely';   // same data, no marker to prove it
  if (ok2xx(other)) return 'suspected';                                    // 200, but different content
  return 'enforced';
}
```

`denied` also reads 200 responses whose body is an error, an empty list or a sign-in page, so a soft "not found"
is not a leak. A write is replayed only on a disposable environment, against a canary object the run created as the
owner, and the owner reads it afterwards to see whether it changed.

**Markers.** Learned from the owner's own responses during capture: its user ID and email from a "me"-style
endpoint, and identifiers in objects it created (responses to its own `POST`). Shown on the identity page, editable.

### Backend-as-a-service checks

When exchanges show `*.supabase.co/rest/v1/` with an `apikey` header, the check reads the PostgREST OpenAPI document
at `/rest/v1/` with that anon key to list exposed tables, then reads one row per table (`limit=1`) as anonymous and as
each identity. A table that returns rows to anonymous, or returns another identity's rows (owner markers), is a
finding. It never reads more than one row and never writes. Firebase follows the same pattern with REST reads.

### Journey mutations

The recorded journey is a list of steps with their exchanges. The mutator builds variants: without step *n*,
steps *n* and *n+1* swapped, step *n* sent twice, a `money` or `number` field changed to `-1`, `0` or `10^9`. The
tester writes the rule as a Workbench assertion on a later step ("order total equals the sum of items", "second
coupon use is refused"). A variant that passes the step and breaks the rule is a confirmed finding.

## 7. Findings

### Fingerprint

```ts
fingerprint = sha256([checkId, targetId, endpoint?.method, endpoint?.template, location,
                      identities ? `${role(owner)}→${role(actor)}` : '', source === 'import' ? externalId : ''].join('\u241f'))
```

Values that change between runs (IDs, timestamps, tokens) are not part of it. Roles, not identity IDs, so a new test
account does not create a new finding.

### Severity

Each check has a CVSS 4.0 base vector. The environmental adjustment raises the confidentiality and integrity
requirements for a high-criticality target and lowers them for low. The score maps to Critical (9.0+), High (7.0+),
Medium (4.0+), Low (0.1+), Info. Confidence never changes severity; it changes where the finding is shown.

### Lifecycle

```mermaid
stateDiagram-v2
  [*] --> new
  new --> triaged
  new --> false_positive: reason
  triaged --> confirmed
  triaged --> false_positive: reason
  confirmed --> accepted_risk: reason, reviewer, expiry
  confirmed --> fixed: retest passes, or not seen in a run that tested it
  fixed --> reopened: seen again
  reopened --> fixed
  accepted_risk --> confirmed: expiry
```

A finding moves to `fixed` automatically only when a later run **tested** the same endpoint and check and did not see
it. "Not tested" never closes a finding.

### Fix prompt

Built from a template per check. Every prompt has the same four parts:

```
What happens: Bob (role: user) can read invoices that belong to Alice by changing the id in
GET /api/invoices/{id}. The response contained Alice's email.
What should happen: The server returns 404 unless the invoice belongs to the signed-in user, or the user is an admin.
Where to change it: The handler for GET /api/invoices/:id, and every query that loads an invoice by id. Check
ownership on the server; hiding the link in the UI is not enough.
How to check: Run the Bhramastra regression check "Invoices: other user is refused", or:
  curl -H "Authorization: Bearer $BOB_TOKEN" https://staging.example.com/api/invoices/$ALICE_INVOICE_ID  → 404
```

Placeholders replace tokens and real IDs. Hints from response headers (`X-Powered-By`, Supabase, Firebase, Next.js)
pick a framework-specific line where one exists. If the admin allows it, Chrome's built-in AI may reword the prompt
on the device; the input is the template output, never raw evidence.

### SARIF

One `run` per Bhramastra run, `tool.driver.rules` from check specs (ID, CWE tags, help text), one `result` per open
finding with `partialFingerprints.bhramastra/v1` set to the fingerprint, `level` from severity, and a logical location
(`GET /api/invoices/{id}`) instead of a file path. Code-scanning dashboards then track findings across builds.

## 8. Engines (S4)

```ts
interface EngineAdapter {
  id: 'zap' | 'nuclei'; version: string;
  available(): Promise<boolean>;
  run(input: { inventory: Endpoint[]; openapi?: string; har?: string; ticket: Ticket; policy: EnginePolicy },
      signal: AbortSignal): AsyncIterable<FindingDraft | CoverageEvent>;
}
```

- **ZAP.** Started by the companion in daemon mode on a random loopback port with an API key. Fed an OpenAPI
  document generated from the inventory (no spider), a context per identity with its session, the scope and the deny
  list as excludes, and a scan policy limited to the ticket's classes. ZAP's alerts map to findings with
  `confidence` from ZAP's confidence (High → likely, Medium/Low → suspected; confirmed only after Bhramastra's own
  reproduction passes).
- **Nuclei.** Run with a pinned template set filtered by tags (`exposure`, `misconfig`, `cve`), a rate limit from the
  ticket, and the target list from the inventory. Results map by template ID.
- Both run only from the companion or CLI, with pinned versions and checksums. Neither is required for S1–S3.

## 9. Database

Additive migrations. All tables in `private`, reached through `security definer` RPCs that begin with
`private.require_role(...)` and the setting checks, as the Workbench does.

```sql
alter table public.workspace_settings
  add column security_testing boolean not null default false,
  add column security_paused boolean not null default false,
  add column security_findings_visibility text not null default 'reviewers'
    check (security_findings_visibility in ('members', 'reviewers'));

private.sec_targets       (workspace_id, id, name, criticality, scope jsonb, created_by, created_at)
private.sec_target_hosts  (workspace_id, target_id, host_pattern,
                           verification text check (verification in ('dns','file','allowlist','loopback','private_ack','none')),
                           token_hash, verified_at, checked_at, allowlist_reason, expires_at, acknowledged_by,
                           primary key (workspace_id, target_id, host_pattern))
private.sec_script_hosts  (workspace_id, target_id, host, has_integrity boolean, first_seen, last_seen,
                           primary key (workspace_id, target_id, host))
private.sec_target_envs   (workspace_id, target_id, id, api_environment_id null, kind, disposable boolean)
private.sec_identities    (workspace_id, id, target_id, label, roles text[], auth jsonb /* refs only */, markers jsonb)
private.sec_endpoints     (workspace_id, id, target_id, method, host, template, params jsonb, seen_by text[],
                           declared boolean, operation_id null, first_seen, last_seen,
                           unique (workspace_id, target_id, method, host, template))
private.sec_runs          (workspace_id, id, target_id, env_id, preset, classes text[], identities uuid[], runner,
                           runner_version, check_versions jsonb, engine_versions jsonb, budget jsonb, state,
                           stop_reason, coverage jsonb, created_by, created_at, finished_at)
private.sec_tickets       (workspace_id, id, run_id, claims jsonb, issued_at, expires_at, revoked_at)
private.sec_findings      (workspace_id, id, target_id, fingerprint, check_id, category, cwe int[], severity,
                           cvss_vector, confidence, status, endpoint_id null, location, title, observed, expected,
                           first_run, last_run, first_seen, last_seen, assignee null, regression_suite_id null,
                           unique (workspace_id, target_id, fingerprint))
private.sec_finding_occurrences (workspace_id, finding_id, run_id, source, check_version, evidence jsonb,
                           evidence_sha256, created_at)
private.sec_finding_events (workspace_id, finding_id, seq, type, data jsonb, actor, at,
                           primary key (workspace_id, finding_id, seq))
private.sec_suppressions  (workspace_id, id, target_id, match jsonb, reason, approved_by, expires_at, created_by)
```

**RPCs.** `create_target`, `start_host_verification` (returns a token), `check_host_verification` (the gateway does
the DNS or HTTPS fetch, through the destination guard), `allowlist_host` (owner or admin, reason required, one-year
expiry, logged), `save_identity`, `create_security_run` (checks everything in
HLD §6 and returns the run and its first ticket), `refresh_security_ticket`, `report_security_progress`,
`upsert_findings` (merges by fingerprint, appends an occurrence, applies suppressions), `set_finding_status`,
`create_suppression`, `list_findings` (applies the visibility setting: with `reviewers`, a tester gets only findings
with an occurrence in a run they started), `report_script_hosts`.

**Ticket signing.** `pgsodium` or an Edge Function holds the Ed25519 private key from Vault and signs claims; the
public key is served by an RPC. Tests use a fixed test key.

**Jobs.** `sec_cloud` and `sec_local` kinds on `private.api_jobs` (W6). Local jobs are claimed by `owner =
auth.uid()`, as web runs are.

## 10. Console

```
web/src/features/security/
  SecurityPage.tsx       route shell, lazy-loaded
  targets/               list, hosts with verification steps, environments and kinds, scope and deny list
  identities/            accounts per target, roles, sign-in method, markers, "check sign-in"
  inventory/             endpoints table (seen by, declared, tested), journey → endpoints
  runs/                  start (preset, env, identities), live progress, coverage
  findings/              list (severity, confidence, status filters), detail: evidence, fix prompt, retest,
                         keep as regression check, history
  settings/              enable, pause, visibility, retention, engines, AI polish
web/src/application/     ports: SecurityRepository, SecurityRunGateway (extension | companion | cloud)
web/src/infrastructure/  supabase repositories; the run gateway reuses the Workbench extensionBridge and gatewayClient
```

The layers follow [the architecture test](../../web/src/__tests__/architecture.test.ts). Colours for severity are
new tokens in `packages/ui/src/tokens.css` for all four themes, always next to a text label.

## 11. CLI

```bash
bhramastra-api security run --target staging --preset ai-app \
  --identities alice,bob --baseline .bhramastra/security-baseline.json \
  --suppressions .bhramastra/suppressions.yaml --fail-on high \
  --out-sarif reports/security.sarif --out-junit reports/security.xml
```

Identities come from CI secret variables named in the pack. With a CI token, the CLI asks the backend for a ticket;
without one it runs only `observe` and loopback `replay_read`. Exit codes are in SEC-RUN-05. "New" means a
fingerprint not in the baseline and not suppressed.

## 12. Versions

- Every check records `id@version` in the occurrence, so a changed rule can be told apart from a changed app.
- Messages between console, extension and companion add a `sec` protocol number next to the Workbench `protocol`.
- Engine versions and template commits are recorded per run.

## 13. Testing hooks for this design

| Design element | Test |
| --- | --- |
| One `send()` for every check | Architecture test: no import of `Runner.execute` in `checks/*` |
| Scope and safety classes | Table test of every class × environment kind × ticket; a mock runner that fails the test on any refused request |
| Differ | Property tests: denied, soft-404 and empty list are never `confirmed`; marker plus similar structure always is |
| Fingerprint | Same weakness with new IDs and tokens gives the same fingerprint; different role pair gives a different one |
| Redaction | Session tokens learned during a run never appear in evidence, SARIF or prompts (canaries) |
| Lifecycle | Not-tested never closes; tested-and-absent closes; seen-again reopens |
| Ticket | PGlite: expired, revoked, paused workspace, wrong host, wrong class all refused |
