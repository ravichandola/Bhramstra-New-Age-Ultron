# High-level design

## 1. Context

```mermaid
flowchart LR
  Dev["Developer / QA"] --> Console["Admin Console<br/>(web, static)"]
  Dev --> Ext["Chrome extension"]
  CI["CI pipeline"] --> CLI["bhramastra-api CLI"]
  Console --> Supa["Supabase<br/>Auth, Postgres, Storage, Vault"]
  Console --> GW["Workbench gateway<br/>(Node, hosted)"]
  Console <-->|"externally_connectable<br/>same computer"| Ext
  Ext <--> Comp["Companion<br/>(Node, same computer)"]
  GW --> Supa
  Worker["Suite workers<br/>(Node, hosted)"] --> Supa
  GW --> Public["Public APIs"]
  Worker --> Public
  Ext --> Private["Local / VPN / public APIs"]
  Comp --> Private
  CLI --> Any["APIs reachable from CI"]
  CLI -.->|"CI token, optional"| Supa
```

## 2. Building blocks

| Block | What it is | Where the code lives |
| --- | --- | --- |
| **Contracts** | Types and Zod schemas shared by every block: definitions, events, results, capabilities, protocol messages. No runtime dependencies besides Zod. | `packages/api-contracts/` |
| **Engine** | Compiles a request, resolves variables, runs auth, assertions and extraction, and runs suites. It only sees ports (interfaces), so the same code runs in the browser and in Node. | `packages/api-core/` |
| **Node adapters** | Undici transport, destination guard, cookie jar, secrets, timing. | `packages/api-node/` |
| **Browser adapters** | Fetch transport, `chrome.storage.session` secrets. | `src/apiWorkbench/` (extension) |
| **Gateway** | Fastify service: interactive cloud sends, run creation, run events, imports. | `server/api/gateway/` |
| **Worker** | Claims a run from PostgreSQL and runs it with the engine. | `server/api/worker/` |
| **CLI** | Runs a Git pack or an approved suite; writes JUnit and JSON. | `server/api/cli/` |
| **Companion capability** | Versioned `/v1/api/*` routes on the existing companion. | `server/scan/` (routes) using `packages/api-node` |
| **Extension bridge** | Accepts console requests through `externally_connectable` and runs them in the extension runner. | `src/apiWorkbench/bridge/` |
| **Workbench UI** | Collections, editor, response, environments, imports, suites, runs, evidence. | `web/src/features/api-workbench/` |
| **Database** | Tables, RLS, RPCs, Storage policies. | `supabase/migrations/` |

## 3. Runners and what each can do

The same engine runs everywhere. A runner is the engine plus a transport and the adapters of one place. Each runner
publishes a capability list, and the UI compares it with the request before sending.

| Capability | Browser (extension) | Computer (companion) | Cloud | CI (CLI) |
| --- | --- | --- | --- | --- |
| Install needed | Extension only | Extension + companion | None | Node 22 |
| localhost and VPN hosts | Yes | Yes | No | Hosts reachable from the agent |
| Bodies stay on the user's computer | Yes | Yes | No | Yes |
| Forbidden headers (`Cookie`, `Host`, `Origin`, `Content-Length`) | No | Yes | Yes | Yes |
| Read each redirect hop | No (fetch gives an opaque redirect) | Yes | Yes | Yes |
| Own cookie jar | No (S3: Option B) | Yes | Yes | Yes |
| DNS / TCP / TLS timing | No (only with `Timing-Allow-Origin`) | Yes | Yes | Yes |
| HTTP/2 | Browser decides | Yes (`allowH2`) | Yes | Yes |
| HTTP/3 | Browser decides | No | No | No |
| Client certificate, custom CA, proxy | OS and browser settings only | R4 | R4 | R4 |
| Bodies larger than 50 MB | No | Yes (streamed to disk) | Bounded by plan | Yes |
| Schedules | No | No | Yes | CI's own scheduler |

The default is **Browser**. When a request needs something the chosen runner lacks, for example a `Cookie` header,
the editor says so before Send and offers a runner that can do it.

## 4. Main flows

### Interactive send on this computer

```mermaid
sequenceDiagram
  actor U as User
  participant C as Console (page)
  participant E as Extension worker
  participant API as Target API
  U->>C: Send
  C->>E: runtime.connect(extId) → execute {executionId, request revision or draft, environment id}
  E->>E: check origin, same user, destination approved
  E->>E: resolve secrets from session memory, compile
  E->>API: fetch
  API-->>E: status, headers, body stream
  E-->>C: events: accepted, headers, preview_chunk…, timing, completed
  C->>C: show; save history locally
```

No Bhramastra server takes part. If the extension is missing, or signed in as someone else, the console says so and
offers Cloud for public hosts.

### Interactive send in the cloud

```mermaid
sequenceDiagram
  participant C as Console
  participant G as Gateway
  participant DB as Supabase
  participant Guard as Destination guard
  participant API as Target API
  C->>G: POST /v1/workspaces/:id/executions (JWT)
  G->>DB: role, Workbench on, environment, quotas
  G->>Guard: resolve and check host, pin IP
  G->>API: undici, connected to the checked IP
  API-->>G: response stream
  G-->>C: NDJSON events
  G->>DB: usage record (no body)
```

### Suite run

```mermaid
sequenceDiagram
  participant C as Console / schedule
  participant DB as Postgres
  participant W as Worker
  participant API as Target API
  C->>DB: create_api_run (one transaction: run + job, idempotency key)
  W->>DB: claim (FOR UPDATE SKIP LOCKED), lease
  loop each step
    W->>API: request
    W->>DB: step result, events (seq), heartbeat
  end
  W->>DB: verdict, release
  C->>DB: run events after cursor (poll)
```

A run started from the console with runner **Computer** or **Browser** follows the same pattern as
[web runs](../web-runs-design.md): the job is for that person only, and their own extension claims it. It gets its
own job kind, so a browser-suite runner never claims an API job.

### CI

The CLI reads a Git pack (or downloads an approved revision with a CI token), runs it with the Node adapters, writes
JUnit and JSON, sets the exit code and, if asked, publishes a summary with the CI token.

## 5. Data classification and where it lives

| Data | Class | Stored where | Never stored in |
| --- | --- | --- | --- |
| Request definitions, collections, suites | Internal | Postgres (revisions), Git packs | — |
| Environment values that are not secrets | Internal | Postgres | — |
| Secret values (tokens, passwords, keys) | Secret | Extension session memory, companion keyring, Supabase Vault, CI variables | Postgres tables, Storage, logs, traces, events, exports, Git |
| Response bodies | Confidential (may hold personal data) | Browser memory; kept only when policy allows, in private Storage with expiry | Logs, traces, usage records |
| Run results and timings | Internal | Postgres | — |
| Recorded browser evidence | Confidential | Existing local Dexie store; shared only by the user's action | — |

Redaction runs before anything is written or emitted. It masks known secret values, `Authorization`,
`Cookie`/`Set-Cookie`, `Proxy-Authorization` and values whose names look like credentials.

## 6. Security: threat model and SSRF

### Trust boundaries

1. The console page and the extension: separate origins on the same computer.
2. The console and the gateway, across the internet.
3. The gateway or worker and target APIs: untrusted networks, untrusted responses.
4. Imported files: untrusted content.

### STRIDE

| Threat | Example | Control |
| --- | --- | --- |
| Spoofing | Another page drives the extension bridge | `externally_connectable` allows only console origins. The bridge checks `sender.origin`, that the console's user ID equals the extension's, and that the person approved the destination once, shown in the extension's own UI. |
| Spoofing | A CI token used outside its workspace | Existing hashed CI tokens, limited to one workspace and to publishing results |
| Tampering | A suite is changed after approval | Approval pins an immutable revision; runs record the revision and its content hash |
| Repudiation | "I never ran that against production" | Activity log for runs, approvals, secret references and host changes |
| Information disclosure | Secrets in logs; bodies in shared history | Redaction before output; secrets only as references; body retention off by default |
| Information disclosure | Cloud runner reads internal metadata (SSRF) | Destination guard plus egress firewall, below |
| Information disclosure | HTML response runs script in the console | No HTML rendering on the console origin; sandboxed `iframe` without scripts |
| Denial of service | Huge or never-ending response | Byte caps per stage, deadlines, streaming |
| Denial of service | Tenant floods a third-party host through Bhramastra | Per-workspace and per-host rate limits; proof of domain control above 5 requests per second; terms of service |
| Elevation of privilege | Imported script escapes | Scripts are not run before R4; then only in a gVisor or Firecracker sandbox with brokered network |
| Elevation of privilege | `$ref` reads server files or internal URLs | External references are refused and listed |

### Destination guard (cloud runner)

1. Only `http` and `https`. Ports optionally limited per plan.
2. Resolve the host once (A and AAAA records).
3. Refuse if **any** address is in a blocked range:
   `0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24,
   192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4`, and
   `::/128, ::1/128, ::ffff:0:0/96` (check the IPv4 address inside), `64:ff9b::/96, 100::/64, 2001:db8::/32,
   fc00::/7, fe80::/10, ff00::/8`.
4. Connect to the checked address. The `Host` header and TLS SNI keep the name.
5. Check again for every redirect hop.
6. Ignore `HTTP_PROXY` and similar environment variables.
7. Second layer: the worker network has no route to private ranges or the metadata endpoint, enforced by a firewall
   outside the process.

## 7. Capacity estimate

Assumptions for the first year of hosted use: 100 active workspaces, each with a 2,000-step nightly suite, 300 ms per
step, 20 steps at a time per run.

- One suite: 2,000 × 0.3 s ÷ 20 ≈ 30 s of wall time.
- All nightly suites in a 1-hour window: 200,000 requests ≈ 56 requests per second across workers.
- Queue claims: 100 per night, plus schedules and console runs. PostgreSQL handles this easily, which is why there
  is no Redis ([ADR-004](./09-decision-log.md)).
- Result rows: 200,000 step rows per night. Partition `api_run_steps` by month once it passes about 50 million rows.
- Interactive sends do not use the queue. Size the gateway on concurrent streams: about 200 per instance as a
  starting figure, to confirm by load test.

## 8. Failure modes

| Failure | Effect | Handling |
| --- | --- | --- |
| Worker dies mid-run | Lease expires | Another worker takes the run and continues from the last finished step. An unfinished write becomes "outcome unknown". |
| Gateway restarts during a send | Stream ends | The console shows "connection to Bhramastra lost" (a tool error) and does not resend by itself |
| Extension not installed or signed out | Bridge does not answer within 1 s | Console offers Cloud for public hosts, or install steps |
| Companion and extension versions differ | Capability mismatch | Capability negotiation; the console asks for an update |
| Target API slow | Deadlines | Separate connect, headers, body and total deadlines; reported as a timeout, not as a failure of the API |
| Supabase unavailable | No saves, no hosted runs | Drafts stay in IndexedDB; the extension runner keeps working with local definitions |
