# Low-level design

## 1. Packages and the dependency rule

```mermaid
flowchart BT
  Contracts["packages/api-contracts<br/>types + zod"]
  Core["packages/api-core<br/>engine, ports only"] --> Contracts
  Node["packages/api-node<br/>undici, guard, keyring"] --> Core
  Browser["src/apiWorkbench<br/>fetch, local secrets, bridge"] --> Core
  GW["server/api/gateway"] --> Node
  WK["server/api/worker"] --> Node
  CLI["server/api/cli"] --> Node
  CompR["server/scan (routes)"] --> Node
  UI["web/src/features/api-workbench"] --> Contracts
```

Rules, enforced by an architecture test like `web/src/__tests__/architecture.test.ts`:

- `api-contracts` imports only `zod`.
- `api-core` imports only `api-contracts`. It has no `fetch`, no `node:*`, no `chrome.*`, no Supabase and no React.
- Nothing imports `server/*` or `src/*` from a package.
- The web UI uses `api-contracts` types and talks to runners only through its application ports. It never imports
  `api-core`, so the console bundle carries no engine.

## 2. SOLID applied

| Principle | How it shows up here |
| --- | --- |
| **Single responsibility** | One module per job: `compile` (definition → wire request), `resolve` (variables), `auth/*` (one strategy per file), `assert/*` (one assertion type per file), `extract`, `redact`, `runSuite`, `report/*`. The transport only moves bytes; it does not know about assertions. |
| **Open/closed** | Registries for auth strategies, assertions, importers, exporters, reporters and runners. A new auth type is a new file and one registry line; no existing `switch` changes. |
| **Liskov substitution** | Every `Transport` and every `Runner` passes the same contract test suite (§4). A runner that cannot do something says so in `capabilities()` instead of throwing at random. |
| **Interface segregation** | Small ports: `Transport`, `SecretResolver`, `CookieStore`, `Clock`, `EventSink`, `IdSource`, `DestinationGuard`. The engine for a single send needs only three of them. |
| **Dependency inversion** | The engine depends on the ports. Node, browser and test adapters implement them and are injected at the edge: gateway, worker, CLI, companion, extension. |

## 3. Core types (in `api-contracts`)

```ts
type KV = { key: string; value: string; enabled: boolean };        // ordered, repeated keys allowed

interface RequestDefinition {
  id: string; revision: number;
  method: string; url: string;                                       // may contain {{vars}}
  query: KV[]; headers: KV[];
  auth: AuthConfig;                                                  // { type, values } — values are refs or plain
  body: { kind: 'none' } | { kind: 'raw'; mime: string; text: string }
      | { kind: 'urlencoded'; fields: KV[] } | { kind: 'multipart'; parts: Part[] }
      | { kind: 'binary'; fileRef: string };
  settings: { followRedirects: boolean; maxRedirects: number; timeouts: Timeouts };
  assertions: AssertionSpec[]; extractions: ExtractionSpec[];
  source?: { kind: 'postman' | 'openapi' | 'curl' | 'manual'; ref?: string; scripts?: ScriptBlock[] };
}

interface CompiledRequest {
  method: string; url: string; headers: [string, string][];
  auth: AuthConfig; body?: BodySource; settings: RequestDefinition['settings'];
}

type SecretRef = { secret: string };                                 // never the value

interface Capabilities {
  runner: 'browser' | 'companion' | 'cloud' | 'cli'; protocol: number;
  forbiddenHeaders: boolean; redirectHops: boolean; cookieJar: boolean;
  phaseTiming: boolean; http2: boolean; maxBodyBytes: number; privateNetwork: boolean;
}

interface ExecutionEvent {
  executionId: string; seq: number;
  type: 'accepted' | 'warning' | 'redirect' | 'headers' | 'preview_chunk' | 'timing' | 'assertion' | 'completed' | 'error';
  data: unknown;                                                     // typed per event type with zod
}
```

## 4. Ports (in `api-core`)

```ts
interface Transport {
  capabilities(): Capabilities;
  send(req: TransportRequest, opts: { signal: AbortSignal; deadlines: Timeouts; onSent(): void }): Promise<TransportResult>;
}
type TransportRequest = Omit<CompiledRequest, 'auth'>;
interface SecretResolver { resolve(ref: Readonly<SecretRef>, signal: AbortSignal): Promise<string | undefined> }
interface CookieStore { read(url: URL): Promise<readonly StoredCookie[]>; apply(url: URL, setCookieHeaders: readonly string[]): Promise<void> }
interface DestinationGuard { check(url: string): Promise<{ ok: true; pinned?: string } | { ok: false; reason: string }> }
interface EventSink { emit(e: ExecutionEvent): void }
interface Clock { now(): number }

interface Runner {                                                    // engine + one set of adapters
  capabilities(): Capabilities;
  execute(input: ExecuteInput, sink: EventSink, signal: AbortSignal): Promise<ExecutionResult>;
}
```

**Runner contract suite** (`packages/api-testing/src/runnerContract.ts`): one exported function that takes a runner
factory and the fixture server's address, and checks repeated headers, query order, each body kind, redirect rules,
cancel before and after sending, deadlines, truncation, redaction and that every unsupported capability is refused
cleanly. Every runner's tests call it. This is how Liskov substitution is tested, not just promised.

## 5. Variables and precedence

Two profiles, stored on the collection:

| Profile | Highest to lowest |
| --- | --- |
| `postman` | run-local (set by extraction or script) > data row > environment > collection > workspace (Postman's "global") |
| `native` | run-local > data row > environment > collection > workspace |

They differ in what a missing variable does. In `native`, `{{x}}` with no value stops the send with a configuration
error. In `postman`, an unapproved draft sends the literal text and shows a warning (as Postman does); an approved
suite stops, like `native`.

Dynamic variables (`{{$guid}}`, `{{$timestamp}}`, `{{$randomInt}}`, and a documented subset of `{{$random*}}`) come
from a registry. An unknown one is a configuration error. The `Clock` and `IdSource` ports make them deterministic in
tests.

The compiler accepts an explicit dynamic registry. Templates resolve in one pass. An empty value in a higher
scope wins, and substituted values keep any template syntax they contain.

## 6. Execution pipeline

```mermaid
flowchart LR
  A["Definition + environment"] --> B["resolve variables"] --> E["compile"]
  E --> G["destination guard"] --> C["resolve secrets"] --> D["auth strategy"]
  D --> F["capability check"] --> H["transport.send"]
  H --> I["redirect policy"] --> J["capture with caps"] --> K["extract"] --> L["assert"] --> M["redact"] --> N["result + events"]
```

Compilation requires an absolute HTTP(S) URL. Use an environment variable for the base URL. The compiler rejects
credentials in the URL and unresolved host templates, strips the fragment, preserves existing inline query encoding,
and appends enabled query rows in order. Templates in the URL field substitute as URL text. To percent-encode an
individual query parameter, put its template in a query row. The runner resolves auth secrets and file references
before transport.

`materializeAuth` prepares API-key, Bearer and Basic credentials after destination approval. A runner injects its
secret resolver and cancellation signal. Materialization rejects an occupied credential slot before lookup. It
compares header names case-insensitively and checks the decoded query key. API-key headers cannot occupy routing,
framing or proxy control fields. A missing secret names its reference. Resolver errors omit the provider's message
and credential values. Keep the credential-bearing transport request in runner memory and apply redaction before
publishing any preview, event or log.

In the browser runner the resolver is [secretStore.ts](../../src/apiWorkbench/secretStore.ts): it reads the extension's
local storage when asked and answers only for the account, workspace and destination origin of this execution, so a
name set for another address is not found. The saved definition and the bridge carry `{secret: name}` only
([ADR-016](09-decision-log.md#adr-016-secrets-live-in-the-extension-of-each-person)).

OAuth 2.0 ([ADR-017](09-decision-log.md#adr-017-oauth-20-runs-in-the-extension-and-tokens-stay-in-memory)) adds a token
provider the runner calls after the destination check. The protocol helpers are pure
([oauth.ts](../../packages/api-core/src/oauth.ts)); the extension's
[provider](../../src/apiWorkbench/oauthProvider.ts) makes the token calls and keeps tokens in
[session storage](../../src/apiWorkbench/oauthTokens.ts), and the
[bridge](../../src/apiWorkbench/oauthBridge.ts) answers the Console's status, start and clear questions and finishes the
authorization-code sign-in started in an extension window. The runner adds `Authorization: Bearer`, and on a 401 renews
the token and sends again once.

The [single-request runner](../../packages/api-core/src/runner.ts) uses an injected destination check, secret
resolver, transport, optional cookie store and event sink. The destination check runs before secret lookup. The
transport makes a single HTTP hop and marks when request bytes may have left. When `transport.capabilities().redirectHops`
is `true`, the runner follows 3xx hops using [redirects.ts](../../packages/api-core/src/redirects.ts) with RFC 9110
method transitions, cross-origin credential stripping, sticky cross-site `SameSite` tainting, and per-hop destination
approval. When `cookies` is injected and `cookieJar` is `true`, the runner reads/applies cookies via
[cookieJar.ts](../../packages/api-core/src/cookieJar.ts) and redacts cookie values from events and response previews.
The browser runner keeps `redirectHops: false` and `cookieJar: false` (Spike S3, Option B: no extra Chrome permission
added). The injected check approves the URL. A future hosted transport still needs its own DNS pinning and egress
controls.

The total deadline covers destination approval, credential lookup, the send and preview capture. The runner emits
warnings for missing variables in a Postman draft before dispatch. It emits sequenced headers, then one bounded
body preview after capture and redaction. Redaction covers credential headers and their known values, including
matches spanning response chunks. Body capture is capped at 2 MiB.

The [browser runner](../../src/apiWorkbench/browserRunner.ts) snapshots the approved canonical HTTP(S) origins.
Its [Fetch adapter](../../src/apiWorkbench/browserTransport.ts) checks that same approval before giving a request
to Fetch. It omits ambient browser credentials and uses the Workbench's configured auth. It supports empty, raw
and URL-encoded bodies up to 2 MiB. Multipart and file bodies are pending. A header deadline covers the time from
Fetch handoff to response headers. The adapter also measures this header wait. The browser exposes no separate
connect deadline or detailed network phase timings here. Cancellation remains active during the body read.

Browser redirects stay manual and are never followed. When Fetch hides the status and headers, the result is
`response_unavailable` with reason `opaque_redirect`. The sent indicator records handoff to Fetch because
the browser does not expose when the first request byte leaves. A network failure after handing a write to Fetch
has an unknown outcome. Visible headers retain the browser's filtering and merging behavior.
[Fetch response types](https://developer.mozilla.org/en-US/docs/Web/API/Response/type)

### Execution states

```mermaid
stateDiagram-v2
  [*] --> accepted
  accepted --> config_error: missing var or secret, guard refused, capability missing
  accepted --> sending
  sending --> cancelled_before_send: cancel before bytes left
  sending --> awaiting_response
  awaiting_response --> receiving: headers
  awaiting_response --> timeout
  awaiting_response --> outcome_unknown: connection lost after send
  receiving --> completed
  receiving --> cancelled_after_send
  completed --> [*]
```

### Error taxonomy

Every result has exactly one `outcome`, and a target status only when a response arrived:

| `outcome` | Meaning | Shown as |
| --- | --- | --- |
| `response` | The API answered (any status, also 500) | The status; the tests decide pass or fail |
| `config_error` | Bhramastra refused before sending | What to fix |
| `response_unavailable` | The browser filtered the response after dispatch | The reason the response is hidden |
| `transport_error` | DNS, connect, TLS, reset before a response | Network problem, with the phase |
| `timeout` | A deadline passed | Which deadline |
| `cancelled` | User or system stop; `sent: boolean` | Whether the request left |
| `outcome_unknown` | Sent, then the connection was lost | Not retried; needs a person |
| `tool_error` | Bhramastra itself failed | Our fault, with the trace ID |

Assertion verdicts are separate: `passed`, `failed`, `not_checked` (could not run). A step passes only if the
outcome is `response` and every assertion passed.

### Timing

The companion and cloud runners measure through a custom undici `connect` (DNS lookup and socket timing) and
`diagnostics_channel` (`undici:client:connected`, `undici:request:headers`). A phase on a reused connection is
reported as `reused`. The browser runner reports `wait` from Fetch handoff to visible response headers. It does not
measure DNS, TCP, TLS, time to first byte, or body transfer separately. The Console shows unreported phases as
unavailable and displays its own elapsed time separately, restarting that clock when destination approval is given.

### Default limits

| Limit | Default | Configurable by |
| --- | --- | --- |
| Preview bytes sent to the UI | 2 MB | — |
| Captured bytes for assertions | 10 MB | Plan |
| Decompressed size | 50 MB (stop on decompression bomb) | Plan |
| Kept body | Off; 10 MB when on | Workspace policy |
| Redirect hops | 10 | Request |
| Deadlines: connect / headers / total | 10 s / 30 s / 120 s | Request, capped by plan |

## 7. Destination guard (SSRF)

```ts
// packages/api-node/src/guard.ts — sketch
export function createGuard(dns: Lookup, policy: GuardPolicy): DestinationGuard {
  return {
    async check(raw) {
      const url = new URL(raw);
      if (!['http:', 'https:'].includes(url.protocol)) return { ok: false, reason: 'scheme' };
      const addrs = await dns.lookupAll(url.hostname);             // A + AAAA, one resolution
      const bad = addrs.find((a) => isBlocked(a));                 // ranges in HLD §6, IPv4-in-IPv6 unwrapped
      if (bad || addrs.length === 0) return { ok: false, reason: `blocked ${bad ?? 'no address'}` };
      return { ok: true, pinned: addrs[0] };                       // transport connects to this, keeps Host/SNI
    },
  };
}
```

The undici `Agent` gets a `connect` function that uses only the pinned address. The redirect policy calls `check`
again for each hop. The tests (§13) cover decimal, octal and hex IPv4 forms, IPv6 brackets, `localhost.` with a
trailing dot, and a DNS server that answers differently on the second lookup.

## 8. Importers

| Importer | Library | Notes |
| --- | --- | --- |
| Postman v2.1 collection and environment | `postman-collection` (Apache-2.0) | Folders, auth inheritance, disabled items, variables, examples. Scripts are kept, read-only. |
| OpenAPI 3.0 / 3.1, Swagger 2.0 | `@scalar/openapi-parser` | Uses a resolver that refuses external `$ref` and lists each in the report. Ajv for 3.0 (`nullable`), Ajv2020 for 3.1. |
| cURL | Own small parser | `-X`, `-H`, `-d`, `--data-*`, `-F`, `-u`, `--compressed`, `-L`. Anything else is reported. |

Every importer returns `ImportPlan { add, update, unchanged, conflicts, report[] }` and writes nothing. Identity
for re-import: Postman item ID if present, else `method + normalized path + folder path`; OpenAPI uses
`operationId` if present, else `method + path template`. A renamed or ambiguous item becomes a conflict for the person
to decide.

Generated drafts from a schema use only what the file says: required fields, types, formats, limits, enums and
examples. They never invent an ID, an error message or a response field. Anything else becomes a "needs review" note.

## 9. HTTP API of the gateway

All routes take a Supabase JWT, check the workspace role and that the Workbench is on, and answer `application/json`,
or `application/x-ndjson` for streams.

| Route | Purpose |
| --- | --- |
| `POST /v1/workspaces/:ws/executions` | Cloud send; NDJSON `ExecutionEvent` stream. Body: `{ executionId, requestRef \| draft, environmentId }` |
| `POST /v1/workspaces/:ws/executions/:id/cancel` | Cancel a cloud send |
| `POST /v1/workspaces/:ws/runs` | Create a run; `Idempotency-Key` header; `202 { runId }` |
| `GET /v1/workspaces/:ws/runs/:id/events?after=<seq>` | NDJSON of stored events after a cursor; held open up to 25 s for new events |
| `POST /v1/workspaces/:ws/runs/:id/cancel` | Ask for a stop; the worker stops between steps and aborts I/O |
| `POST /v1/workspaces/:ws/imports` | Parse in the gateway (large files) and return an `ImportPlan`; nothing is saved |

CRUD for collections, requests, environments and suites goes through Supabase RPCs from the console, as the rest of
the console does. The gateway exists only for what needs Node: sending, long imports and run events.

## 10. Web console

```
web/src/features/api-workbench/
  WorkbenchPage.tsx           route shell, lazy-loaded
  collections/                tree, drag to reorder
  editor/                     request tabs, params, headers, auth, body (CodeMirror, lazy)
  response/                   body (pretty, raw, sandboxed HTML), headers, cookies, timing, tests
  environments/
  imports/                    preview, conflicts, report
  suites/  runs/  evidence/
web/src/application/          ports: WorkbenchRepository, RunnerGateway (browser | cloud | companion)
web/src/infrastructure/       supabase repositories, gatewayClient (fetch + NDJSON), extensionBridge
```

The `RunnerGateway` port hides where a request runs. `extensionBridge` uses `chrome.runtime.connect(extensionId)`
when the extension answers a `hello` with a matching user and protocol version. `web/csp.ts` gains the gateway origin
in `connect-src` and `frame-src 'self' blob:` for the sandboxed HTML preview. The Workbench is a separate route chunk,
and CodeMirror loads with the editor.

The implemented connection check uses one `runtime.sendMessage` call with a five-second Console timeout. The
manifest enables web messaging for the configured Console host and port when the build opts in. The worker checks the sender's exact
origin and top frame before accepting a versioned hello. It checks the extension's current account with Supabase,
then checks workspace membership, sign-in eligibility, and the Workbench switch. The response contains a status.

This result is a readiness diagnostic. Console-supplied account and workspace IDs are claims to compare with the
extension session.

Sending uses a second bridge: one `runtime.connect` port per execution, named `bhramastra-workbench-execute`
([src/apiWorkbench/executeBridge.ts](../../src/apiWorkbench/executeBridge.ts)). The Console sends `EXECUTE` (a
definition limited to `auth: none` and none, raw or urlencoded bodies, plus draft variables), then `PING` and
`CANCEL`. The extension answers with `STATE`, `EVENT` (the runner's redacted events) and `REFUSED`. The schemas are in
[workbenchBridge.ts](../../packages/api-contracts/src/workbenchBridge.ts). At dispatch the extension checks the
sender, the version, the account, the workspace and the Workbench switch, and checks again after any approval wait.
A destination the person has not approved opens an extension popup
([approvalPrompt.ts](../../src/apiWorkbench/approvalPrompt.ts)); approvals are stored per account and origin
([destinationApprovals.ts](../../src/apiWorkbench/destinationApprovals.ts)). No secret or credential crosses this
boundary. An execution lives in the worker's memory and ends with its port.

## 11. Database

Additive migrations, all tables in `private` and reached through `security definer` RPCs, like the existing
`run_requests`.

```sql
alter table public.workspace_settings add column api_workbench boolean not null default false;

-- definitions
-- built: see the saved requests design (docs/plans/2026-12-21-workbench-saved-requests.md)
private.api_collections   (workspace_id, id, parent_id null for a collection, name, deleted_at, created_by, ...)   -- collections and folders, depth 6
private.api_requests      (workspace_id, id, collection_id (the folder it is in), name, head_revision int, deleted_at, ...)  -- soft delete
private.api_request_revisions (workspace_id, request_id, revision, content jsonb, content_hash, bytes, created_by, created_at,
                               primary key (workspace_id, request_id, revision))     -- immutable: a trigger refuses updates
-- Saving takes expected_revision and returns saved, unchanged or conflict (with the head) as data. No lock_version column.
private.api_environments  (workspace_id, id, name, runner, allowed_hosts text[], head_revision)
private.api_environment_revisions (..., values jsonb /* plain values and {secret} refs only */)
private.api_secret_refs   (workspace_id, environment_id, key, vault_secret_id uuid null, scope text)  -- value lives in Vault
-- specs and suites
private.api_spec_revisions (workspace_id, id, source_hash, format, report jsonb)
private.api_operations    (workspace_id, spec_id, method, path_template, operation_id)
private.api_suites        (workspace_id, id, name, approved_revision int null)
private.api_suite_revisions (workspace_id, suite_id, revision, steps jsonb, data_ref text, approved_by, approved_at)
-- runs
private.api_runs          (workspace_id, id, suite_id, suite_revision, environment_revision, runner, runner_version,
                           git_commit, state, verdict, idempotency_key, created_by, created_at,
                           unique (workspace_id, created_by, idempotency_key))
private.api_run_steps     (workspace_id, run_id, step, attempt, outcome, status int, timings jsonb, verdict,
                           primary key (workspace_id, run_id, step, attempt))
private.api_assertion_results (..., run_id, step, attempt, index, verdict, expected jsonb, actual jsonb)
private.api_run_events    (workspace_id, run_id, seq bigint, type, data jsonb, primary key (workspace_id, run_id, seq))
private.api_artifacts     (workspace_id, id, run_id, object_key, media_type, sha256, bytes, expires_at, redacted bool)
private.api_jobs          (id, workspace_id, run_id, kind text check (kind in ('cloud','local')), owner uuid null,
                           state, available_at, lease_until, attempt, error_class)
private.api_evidence_links (workspace_id, id, recording_ref, step_ref, operation_id, request_id, run_id,
                           source, confidence numeric, reason text, reviewed_by)
private.api_usage         (workspace_id, day date, sends int, run_seconds int, stored_bytes bigint)
```

Indexes: `api_runs (workspace_id, created_at desc)`, `api_run_steps (workspace_id, run_id)`,
`api_jobs (kind, state, available_at) where state = 'queued'`.

**Claim** (worker, cloud jobs):

```sql
update private.api_jobs set state = 'running', lease_until = now() + interval '60 seconds', attempt = attempt + 1
 where id = (select id from private.api_jobs
              where kind = 'cloud' and state = 'queued' and available_at <= now()
              order by available_at for update skip locked limit 1)
returning *;
```

Writes from a worker check `lease_until > now()` and the attempt number (a fencing token), so a worker whose lease
expired cannot overwrite the next one. Local jobs (`kind = 'local'`) are claimed only by `owner = auth.uid()`, as web
runs are today.

Every RPC begins with `private.require_role(...)` and a check of `workspace_settings.api_workbench`.

## 12. Versions and compatibility

- Every message between console, extension and companion carries `protocol: <integer>`. Each side states the
  range it accepts. Outside the range, the console shows "update the extension" or "update the companion".
- Capabilities, not version numbers, decide features.
- The Git pack has `manifestVersion`. The CLI reads versions N and N−1.
- Database changes follow expand, then migrate, then contract, across at least one release.

## 13. Testing hooks for this design

| Design element | Test |
| --- | --- |
| Dependency rule | Architecture test fails on a forbidden import |
| Runners interchangeable | Runner contract suite (§4) for browser, companion, cloud and CLI |
| Guard | Table test over the blocked ranges, encodings and a rebinding DNS fake |
| Precedence | Property test: for random scopes, the value comes from the highest scope that has it |
| Redaction | Secret canary values must not appear in any stored row, log line or event |
| Claim and lease | Two workers, killed mid-step, in PGlite; no double write, no lost run |
