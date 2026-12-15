> **Original proposal, kept unchanged for traceability.** The numbered documents in this folder supersede it. [The review](./01-review-and-corrections.md) lists every change and why.

# Bhramstra API Workbench
## Product plan, high-level design, low-level design and SaaS deployment

**Decision:** Build a standalone, Postman-class API client inside Bhramstra's existing web console. A developer can import, edit, authenticate, execute, debug, share and automate API requests without recording a browser journey. A QA engineer can also link a browser step to a reproducible API test and compare the evidence. Keep the HTTP engine and runner in Node.js/TypeScript. Use Docker throughout, PostgreSQL dispatch for the first pilot, and managed Kubernetes plus Redis/BullMQ for public SaaS. Retain Supabase for PostgreSQL, Auth and private Storage. Treat HTTP compatibility, response fidelity and safe execution as release gates.

**Example:** A tester opens an order in the Chrome recorder. The modal is slow. Bhramstra links the recorded browser step to the candidate `GET /orders/{id}` operation, shows why they were matched, and lets the tester create a draft API request using a test order ID. The tester runs it independently and sees HTTP timings, status and assertion results. A browser journey can still be slow when the standalone request is fast. Display the two measurements separately, with environment and timing context. A temporal match is candidate evidence rather than causal proof.

## 1. Repo assessment and integration points

Reviewed the public [main branch](https://github.com/ravichandola/Bhramstra-New-Age-Ultron) via GitHub. Notes below are based on the README, package manifest, directory listings, architecture and companion docs, the web runs design and the run request migration. This was a read-only design review. No runtime or production configuration was tested.

| Observed in main | Reuse for API Workbench |
|---|---|
| [Root manifest](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/blob/main/package.json) uses pnpm, ESM, TypeScript, React, WXT, Vite, Dexie, Zustand, Supabase JS, React Virtual, esbuild, Playwright and Vitest | Adopt the same build and test conventions. Add execution dependencies to Node packages. Keep server dependencies out of extension and web bundles. |
| [Web console](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/tree/main/web/src) already has app, application, domain, infrastructure and features layers | Add the API Workbench as a workspace feature with its own application/data adapters and shared visual components from `packages/ui`. |
| [Node companion](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/blob/main/docs/companion.md) ships a native messaging host and loopback service; [server/scan](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/tree/main/server/scan) contains Node and Playwright entry points | Add a versioned API capability to the companion. Consume it via the extension for an interactive private request. Reuse pairing and distribution. Keep API transport independent of browser scanning and Playwright. |
| [Supabase migrations](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/tree/main/supabase/migrations) cover workspace, cases, revisions, suites/runs, CI, data sets and run options | Keep existing auth, membership, role and CI identity. Add API-specific schema and scoped permissions. Publish a summary to the existing run/report surfaces via a deliberate adapter. |
| [Web Runs design](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/blob/main/docs/web-runs-design.md) and [run requests SQL](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/blob/main/supabase/migrations/20261219090000_run_requests.sql) use private tables, RPCs, a claim and heartbeat, and the same person's extension and companion | Keep that trust boundary for local execution. Use a separate API job lifecycle or explicit typed dispatch. A managed cloud worker must have its own role, execution pool and destination policy. |
| [Architecture](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/blob/main/docs/architecture.md) documents Dexie/IndexedDB as local recording storage, optional team sync and private Supabase Storage | Keep recorder privacy defaults. Link sanitized operation metadata and stable evidence IDs. User supplies request templates, environment credentials and approved fixtures independently. |

## 2. HLD

```mermaid
flowchart TD
    Web["Web API Workbench"] --> Supa["Supabase Auth + workspace data"]
    Web --> Cloud["Node HTTP gateway"]
    Web --> Relay["Same-user execution relay"]
    Relay --> Local["Extension + Node companion"]
    Cloud --> Public["Approved public API"]
    Local --> Private["Approved local or VPN API"]
    Web --> Jobs["PostgreSQL runs and job intent"]
    CLI["Git / Azure DevOps CLI"] --> Engine["Shared Node engine"]
    Local --> Engine
    Cloud --> Engine
    Jobs --> Dispatch["PostgreSQL pilot or BullMQ delivery"]
    Dispatch --> Worker["Cloud suite worker"]
    Worker --> Engine
    Worker --> Results["Run results + private artifacts"]
    Local --> Results
    Cloud --> Results
    CLI --> Results
    Recorder["Chrome journey recorder"] --> Web
```

- **Web control plane:** Keep React/Vite console and existing workspace identity. It owns collections, environments, inventory, cases, run views and import review. Start a Node gateway/worker as separate process roles from the same repo, containerized outside the static Vite deployment.
- **Execution plane:** Share one TypeScript runtime across the cloud gateway, worker, local companion and CLI. Public test endpoints run on a restricted cloud gateway. Private endpoints run on the paired companion or trusted CI runner inside that network. The relay carries bounded messages for the initiating user, with a short-lived execution ticket and explicit destination scope. Companion pairing credentials stay with the native host and extension. A paired web run can relay the bounded preview through Bhramstra's authenticated service, so show that data route visibly and support policies that suppress body relay. Local execution can stay entirely on-device when using extension or CLI and local files.
- **Suite plane:** Approved immutable suites run from the same manifest in CLI, cloud or local mode, subject to runner capability differences. Suites keep iteration state, acquired cookies and extracted variables in the run context. Separate ad hoc traffic from heavy suites, import parsing and generated drafts through independent capacity limits.
- **Evidence:** PostgreSQL tracks revisions and results. Private Storage keeps approved large artifacts. Browser and API runs can be joined by explicit IDs and match confidence. Performance thresholds and comparisons distinguish runner location, connection reuse and environment.
- **Deployment:** Feature flag per workspace; use additive Supabase migrations. Keep the static site responsible for UI delivery, with an explicit CSP entry for the gateway and approved Supabase endpoints. Run independently scaled gateway and worker Deployments on managed Kubernetes for public SaaS. See section 10. Instrument gateway latency, upstream TTFB, queue age, worker saturation, artifact volume and per-workspace quotas.

## 3. Components and Node packages

Names below are proposed dependencies. Pin versions after verifying the repo's Node build, package licenses and packaged companion compatibility.

| Component | Library | What it builds |
|---|---|---|
| Interactive gateway | `fastify`, `@fastify/cors` only if UI/API have different origins | Authenticated request execution, limits, cancellation and streaming routes. Use exact approved web origins. |
| HTTP transport | `undici`, built-in `node:stream`, `AbortController`, `node:perf_hooks` | Pooled HTTP connections, bounded uploads/downloads, response stream, deadlines and timings. Track protocol capabilities explicitly. |
| Request/runner contracts | `zod` | Validate definitions, messages, import drafts, run events and compatible protocol versions. |
| Cookies and auth | `tough-cookie`, `openid-client` when OAuth lands, built-in `node:crypto` | Per-environment/per-run cookie state, OAuth flows where supported, API key/Bearer/Basic adapters and auth ownership. Certificates and signing are separate adapters. |
| Imports | `postman-collection`, `@scalar/openapi-parser`, `yaml` | Postman v2.1 import/export and Swagger/OpenAPI inventory with source locations and compatibility warnings. Disable unrestricted remote reference fetching. |
| Assertions and data | `ajv`, `ajv-formats`, `csv-parse` | JSON Schema, CSV iterations and deterministic built-in assertions. Use the correct OpenAPI schema dialect and explicit size/complexity limits. |
| Git and CI | `commander`, `xmlbuilder2`, existing esbuild | CLI for immutable packs, structured JSON and JUnit, execution exit codes, local runs and Azure DevOps publishing. |
| Persistence | Existing `@supabase/supabase-js`. Add `pg` only for a direct SQL worker if needed. | Auth, workspace operations, RPC claims, metadata and private evidence. For API work, prefer scoped RPCs and a dedicated worker identity. |
| Logging and traces | Fastify's Pino integration, `@opentelemetry/api` and Node SDK as deployment needs them | Trace IDs, elapsed timings and queue metrics. Redact before emitting logs. |
| Compatibility tests | Existing Vitest and Playwright, Node fixture server, `newman` in isolated parity checks | Verify requests and imported suites against expected behavior. Keep Newman available as a compatibility benchmark. Import scripts with preserved content and visible support state. |
| Protocol extensions | `graphql`, `ws`, `@grpc/grpc-js` + `@grpc/proto-loader`, `mqtt` as each protocol ships | GraphQL introspection/error-aware assertions, WebSocket sessions, gRPC unary/streaming and MQTT messaging. SSE gets a bounded streaming viewer. |
| SaaS cloud queue | `bullmq` + supported Redis client such as `ioredis` | Managed Redis-backed job dispatch and worker lifecycle in SaaS production. |

Use the existing React/Zustand/UI stack for layout. Lazy-load `@codemirror/state`, `@codemirror/view`, `@codemirror/lang-json` if the request/response editor needs richer editing. Reuse `@tanstack/react-virtual` for large collections and result lists. Keep raw response rendering inert.

## 4. Data model and storage

| Store | Contents and behavior |
|---|---|
| **Supabase PostgreSQL** | Durable shared source of truth. Scope every API entity by workspace ID. Store searchable fields as columns and variable-shaped request bodies, assertions and timings as JSONB. Establish RLS and workspace-aware foreign keys. |
| **Supabase Storage** | Private bucket for opt-in full bodies, binary attachments, uploaded specs and report artifacts. Durable record holds object key, media type, digest, size, expiry and redaction state. Give authorized users a short-lived link after permission checks. Enforce expiry and reconcile missing/orphaned objects. |
| **Dexie/IndexedDB** | Existing recorder data. Also suitable for local web drafts, preferences, unsent changes and an explicit offline workspace cache. Browser origin and extension origin have separate databases. Exchange via explicit export/import or authenticated sync. Runtime secrets live in an approved provider, OS keychain where wired or ephemeral memory. |
| **Neon PostgreSQL** | An optional preview/CI database or alternative Postgres host after a migration decision. Supabase remains authoritative for production. |
| **Git files** | Portable deterministic test pack. One request/case per text file, stable IDs, manifest version, schema checks and environment templates with secret references. Git-pinned runs record commit and content hash. |
| **Redis** | SaaS production queue delivery and short-lived coordination. Use Redis for BullMQ job state and distributed rate counters where measured. Keep durable results, permissions, payloads and secret values in their actual owners. Use a dedicated persistent no-eviction instance for queues and separate any evictable cache. |

Suggested schema names, all new unless marked as a reference:

- `api_projects`, `api_collections`, `api_folders`, `api_requests`, `api_request_revisions`. Workspace/project/folder relationships are relational, while request definitions are immutable versioned JSONB. Ordered key-value arrays keep repeated headers and query keys.
- `api_environments`, `api_environment_revisions`, `api_secret_refs`. Environment revision captures base URL, non-sensitive values or reference keys, execution profile and allowlist. Secret values come from runtime lookup and are excluded from revision, Git and run manifest.
- `api_spec_revisions`, `api_operations`, `api_test_cases`, `api_case_revisions`, `api_suites`, `api_suite_revisions`. Canonical operation identity uses project, spec identity, method and normalized path. Spec revisions track source hash and optional operationId. Use explicit review for renamed/ambiguous operations.
- `api_runs`, `api_run_steps`, `api_assertion_results`, `api_artifacts`, `api_run_events`. A run stores request/suite revisions, environment revision, optional Git commit, runner version/location and redaction policy. Steps store timings, target status, verdict and attempt. Events are ordered by sequence for reconnect.
- `api_evidence_links`. Link workspace-visible recording/step/evidence ID to operation, case or run with match source, confidence and reviewer. The local-only bridge keeps a portable reference until the user shares it.
- `private.api_jobs`. Queue row with run ID, principal, routing class, runner capability, state, priority, available time, lease/heartbeat, attempt and error class. Separate `private.api_schedules` for recurring work and `private.api_outbox` for durable publish intent.

Use unique keys on (workspace, operation identity, revision), (run, step, attempt) and (run, event sequence), plus a caller-scoped idempotency key on run creation. Index workspace history by (workspace, created time descending), steps by run, and claimable jobs by routing/state/availability. Use optimistic locking for editable drafts and additive migrations with backfill only where required. Review RLS for UI, worker and machine identities separately. Confirm restore and retention for metadata and artifacts.

## 5. Queue and Redis decisions

**Use PostgreSQL dispatch for the pilot and managed Redis/BullMQ in SaaS staging and production.** Bhramstra already has a same-person queue, authenticated claim and heartbeat. Extract a reusable pattern or keep a separate typed API job table using the same conventions. Share the UI for run status. Keep browser and API claims distinct so one runner cannot claim the other's work. Review adding `pg-boss` only if the existing SQL path grows enough to justify a library. Keep one owner per job.

| Action | Path |
|---|---|
| Send one public request | Fastify gateway executes immediately using the core. No background suite queue in the click path. |
| Send one local request | Paired extension/companion via a low-latency same-user relay. Keep it out of the bulk queue; wait for an explicit runner ack. |
| Run collection / nightly / CI | Durable job and worker for web-managed runs. CLI can run directly on the CI agent and publish status/evidence. |
| Import big specs or generate suggestions | Background tasks with independent limits so API runs and interactive sends stay responsive. |

A transaction creates run + job. Worker claims an eligible row atomically, records lease, heartbeats and writes results under the current lease. Progress emits increasing sequence numbers. Expose queued, waiting for agent, running, cancelling, cancelled, completed and infrastructure-error states with separate test verdicts. Worker shutdown releases untouched work or leaves recoverable leases. If execution was sent and outcome is unknown, preserve the attempt as **outcome unknown**; never automatically replay an ambiguous write. Network retries are opt-in per safe/idempotent operation with a bounded deadline. A client idempotency key prevents duplicate Bhramstra runs, while duplicate effects on the target API require that target's own contract.

Measure queue age, throughput, claim contention and PostgreSQL resource headroom against the pilot SLOs. Build the SaaS adapter with a transactional outbox, IDs-only payload, deterministic job identity and Postgres as the durable run authority. BullMQ can redeliver work after a stalled lease, so maintain the same business-side guarantees. Use bounded retries and monitor stalled, failed and delayed jobs.

## 6. LLD: requests, responses and execution

### Proposed source layout

- `packages/api-contracts/` holds browser-safe domain types and schemas. `packages/api-core/` holds Node-only compilation, transport, auth, extraction, assertions and runner.
- `server/api/` holds Fastify entry point, worker, execution policy and adapters. Add API messages to the existing companion under `server/scan/` only at its integration boundary. Build the CLI/worker/gateway with the existing esbuild approach.
- `web/src/features/api-workbench/` holds request editor, collection tree, environments, import review, scenarios, run history and evidence. Integrate with existing application/infrastructure layers.
- `supabase/migrations/` holds API tables, RLS, private job and artifact policies. `src/` gains a small recorder-to-evidence adapter and extension-side API relay integration.

### Interactive execution contract

1. User chooses an environment and runner. UI validates obvious fields and shows the resolved destination with secrets masked. UI creates one execution ID per explicit send. Gateway authorizes workspace membership and binds the tool request to that user's approved target policy.
2. Load saved immutable definition or validated draft. Compile URL, multivalue headers, query args, auth and body. Proposed native precedence for highest to lowest: explicit run override after extraction, iteration data, environment, collection, workspace. Compatibility imports use the documented source behavior where implemented. A missing `{{value}}` fails before dispatch.
3. Apply explicit redirect settings, cookie scope and transport policy. Support 301/302/303 vs 307/308 behavior via fixtures, per-hop checks, a max hop count and cross-origin credential rules. In cloud, limit to authorized destinations and public resolved IPs through an isolated egress path. Keep certificate verification on. For corporate CA, proxy or mTLS, use runner-specific settings with marked capability. Revalidate every redirect.
4. Undici dispatches the request. Manage bounded per-origin pools, upload/download backpressure and separate connection/headers/body/total deadlines. Keep the binary path streaming. Cancel propagates via AbortSignal and records whether dispatch already happened. Resolve HTTP status separately from engine errors.
5. Return tool lifecycle events such as `accepted`, `headers`, `preview_chunk`, `timing`, `completed`, `error` via authenticated fetch with NDJSON in the interactive stream. Browser gets target status as metadata even when that status is 404 or 500. Display tool wait, upstream elapsed, TTFB and transfer separately, plus DNS/TCP/TLS when measured. Expose encoded vs received sizes with units where known. On pooled connections or missing instrumentation, mark phases reused or unavailable. Preserve multiheaders and cookies internally, but redact sensitive values in evidence.
6. Use separate caps for preview bytes, captured bytes, expanded bytes and assertion-body processing. Stream a preview immediately after headers when eligible. Mark truncation and let the tester download explicitly retained bytes. Use safe text/JSON views. Keep the response body outside shared history by default unless evidence policy allows it. Never turn a capped/skipped assertion into a pass.
7. Run deterministic extraction and approved assertions. Return actual value versus expected, related location and test verdict. Record redacted evidence and metadata. Persist enough to distinguish target response, transport error, configuration error, selection/approval restriction, assertion failure and tool infrastructure failure.

Proposed API surface:

| Contract | Behaviour |
|---|---|
| `POST /v1/workspaces/:id/executions` | Fast interactive send. Streams event envelope with `executionId`, `seq`, `eventType`, bounded data. |
| `POST /v1/workspaces/:id/runs` | Creates durable run from immutable refs and returns `202 + runId`. |
| `GET /v1/workspaces/:id/runs/:runId` | Latest durable snapshot and authorized evidence links. |
| `GET /v1/workspaces/:id/runs/:runId/events?after=...` | Authenticated SSE or paged polling with persisted cursor. Reconnect resumes view and leaves target execution alone. |
| `POST /v1/workspaces/:id/runs/:runId/cancel` | Checks permissions and marks cancel request. Worker cooperates between steps and aborts active I/O. |
| `POST /v1/workspaces/:id/imports` | Parses to preview, records coverage of imported features and blocks unsupported assertions from silently passing. |

For first scripted compatibility, preserve and label unsupported Postman scripts. After fixtures, run allowed scripts inside a separate hardened process/container sandbox with bounded compute, no ambient credentials/filesystem access and outbound calls brokered through the same execution rules. Declare the supported subset of `pm.*`; arbitrary JS passthrough is outside the hosted baseline. Native typed assertions and extraction are available from day one. Large scripts, nested requests, binary, TLS and streaming get dedicated parity fixtures.

## 7. Web experience

| User goal | Web flow |
|---|---|
| Send one request | Open **API Workbench**. Left collection tree, center request editor, response to the right or bottom. Pin environment and **Cloud / Local / CI** route. Keep key shortcuts, request tabs and draft recovery. Show auth/setup issues beside the relevant input. |
| Move an existing team | Drop Postman collection and environment or OpenAPI file. See count, missing secrets, supported scripts and items requiring attention. Preview changes, map environments, then save. Export without a paid runtime dependency for CLI use. |
| Debug an endpoint | Start feedback immediately. Show queued only for suite jobs, then connection/headers/body stages. Tabs for Body, Headers, Cookies, Timing, Tests and Request summary. Large body gets progressive bounded preview and authorized download. |
| Create a regression suite | Promote a successful request to a case, edit expected result, feed data rows, link values to subsequent steps and review. **Run now**, **Run on agent** or **Copy CI command**. |
| Explain a failure | Filter by setup failure, transport failure, target status or assertion failure. Compare with last comparable good run. Copy a sanitized reproduction and attach a report with permission checks. Reopen a long run after tab refresh. |
| Start from Bhramstra | In journey evidence click **Open in API Workbench**. See candidates, timing confidence and why they matched. Choose an approved environment and fixture. Save an independent regression test with the origin step attached. |
| Work offline | Keep existing extension recording local. Open/run versioned files with the local CLI/companion. Ship explicit local-only web drafts, offline service-worker asset caching and user-controlled import progressively. Stored local data and cloud synchronization must be visibly distinguished. |

## 8. Product parity and differentiation

| Benchmark | Capabilities to match | Proposed Bhramstra edge |
|---|---|---|
| **Postman** | Reliable HTTP with cancellation, response fidelity, auth, environments, cookies, proxy and certificates, bulk runner, migration, scripts, CI, mocks, docs and later protocol breadth. Postman already has agent modes and browser capture tools. | Link one reviewed browser journey step to the API definition, independent API run, CI history and evidence. Test whether this makes diagnosis faster on real team workflows. |
| **Apidog** | Spec-first workflow, design/debug views, example/mock responses, docs, test scenarios, spec sync and CI. Apidog already generates tests with AI and offers Git-linked spec workflows. | Show what each test covers, why it was suggested, affected tests on spec changes, and which expectations still require confirmation. Keep approved test revisions stable when the spec changes. Compare speed and evidence quality. |
| **Bruno** | Human-readable Git assets, local runner, portable collections, full CLI flow, no mandatory cloud login for local CLI. | Offer the same approved pack to CLI and web team flows. Git-connected projects use commit-based review and publish pinned revisions to the console; cloud-managed projects export a pack. Avoid two writable sources for the same suite. |

Bhramstra should generate schema-derived drafts from required fields, types and documented limits. A recorded example can suggest usable fixtures, but observation alone does not define expected behavior. Mark ambiguous business rules as requiring review, then run the approved rules deterministically. Track documented-operation coverage, assertion coverage by category and evidence lineage. Keep transport timing separate from formal load testing; integrate existing k6/JMeter workflows as a later opt-in runtime if required.

### Maintain a public compatibility matrix

| Area | Release baseline | Expansion and verification |
|---|---|---|
| Request fidelity | HTTP verbs, raw/form/multipart/binary, multivalue query/header, auth, cookies, redirects and streaming | Compare cookie, proxy, OAuth refresh, client certificates, custom CA, HTTP protocol negotiation, compressed bodies and large files on each supported runner. |
| Import and portability | Postman v2.1 and supported Swagger/OpenAPI ranges, environment templates, cURL import/export, side-by-side preview | Test auth inheritance, disabled params, examples, variable scopes, scripts, dynamic variables and imported file references. Record outcomes per item as supported, converted with warning, or requires manual migration. Add Bruno folder import/export only after identifying supported format versions and preserving useful diffs. |
| API lifecycle | Editable collections and versioned specs with operation inventory, validation and change report | Add spec editing and deterministic mock responses from approved examples, then docs preview and publishing. Validate documented examples and keep mocks separate from regression targets. |
| Regression and team | Versioned scenarios, datasets, runner, shared histories and CLI | Add data flow, branching and controlled parallelism as explicit primitives. Include scheduled monitoring, notifications, RBAC, audit, retention, artifact permissions and self-hosted runners. |
| Other protocols | Transparent unsupported state until each adapter ships | Publish separate protocol behaviour for GraphQL, WebSocket, SSE, gRPC and MQTT, including sessions or streaming when appropriate. Build with fixtures for each feature, not a single checklist item. |

## 9. Delivery plan and acceptance gates

| Release | Deliverables | Gate |
|---|---|---|
| **0. Repo alignment and harness** | Lock supported families and test fixtures. Verify current run queue, companion protocol, exact auth, memberships and storage policies. Add flag and baseline existing workflows. | Existing extension recording, scans, console suites and CI regression suite still pass. Mark runtime parity boundaries explicitly. |
| **1. Reliable HTTP client** | Standalone API Workbench, raw requests, auth foundation, environments, Postman v2.1 and Swagger/OpenAPI imports, portable collection export, public and private interactive sends, history and response fidelity. | Golden migration suite imports and executes supported requests; each unsupported feature is visible. Verify repeated query/headers, redirects, cookie jar, chunking, binary, timeout, cancel, reconnect behavior and secret retention. |
| **2. Regression runner and Git** | Chaining, datasets, deterministic assertions, durable queue, local CLI and Azure DevOps JUnit, scheduling, short-lived artifacts and evidence comparison. | Same approved pack produces equivalent functional verdicts in cloud/local/CI for compatible endpoints. Access and failure tests cover separate workspaces, worker restart, duplicate clicks and ambiguous sends. |
| **3. Bhramstra evidence workflow** | Journey links, operation match review, coverage, source-linked test suggestions, spec diffs, diagnosis views. | Pilot uses one real QA suite. Switch QA from failed UI step to reproducible API evidence; measure median triage time against the team's existing flow. |
| **4. Full platform parity** | OAuth variants and TLS/proxy matrix, isolated script compatibility, Git branch flow, spec editing, mocks and docs, WebSockets/GraphQL/gRPC/SSE/MQTT, monitoring and enterprise controls. Publish protocol- and plan-level support per release. | Per-feature parity matrix with actual observed results. Benchmark private targets, cert configs, bytes, restart/cancel and larger suites. |

Proposed pilot targets, to calibrate with real usage: UI feedback within 100 ms on the benchmark device; p95 gateway overhead below 200 ms for small requests with warm infrastructure and measured upstream time excluded; at least 95% successful import/execution on the declared-supported corpus; 100% unsupported features visibly reported; zero secret exposure and zero false-pass outcomes across controlled parity fixtures; materially lower median time from failing browser step to a reproducible API report in a paired pilot. Queue depth and p95 start delay measured separately for cloud-capable jobs and waiting local agents.

## 10. SaaS production architecture

Use managed Kubernetes for application workloads, managed Supabase and Redis outside the cluster, and a CDN for the Vite UI. Start with one production region and spread user-facing replicas across zones supported by the provider. Use isolated staging data, credentials, queue and buckets. Assess a second region against measured latency, contractual recovery objectives and data residency. The current release remains a design, so component sizes and provider choices require staging verification.

### 10.1 Production topology

```mermaid
flowchart TD
    U["Browser and CLI"] --> Edge["CDN, WAF and TLS"]
    Edge --> UI["React web console"]
    Edge --> GW["Kubernetes gateway"]
    GW --> API["Fastify control API"]
    GW --> Send["Interactive gateway"]
    API --> PG["Supabase PostgreSQL"]
    PG --> Pub["Outbox dispatcher"]
    Pub --> Redis["Managed Redis + BullMQ"]
    Redis --> Workers["Suite and task workers"]
    Workers --> PG
    Workers --> Store["Private evidence storage"]
    Workers --> Egress["Restricted outbound gateway"]
    Send --> Egress
    Egress --> Target["Approved public APIs"]
```

A **single Send** goes straight to the interactive gateway. A **collection run** creates a PostgreSQL run and job intent, then a cloud worker consumes it from BullMQ. A **localhost or VPN run** goes through the paired Node companion, organization-managed runner or existing CI agent. The agent connects out over TLS to the authenticated relay, advertises capabilities and reconnects by execution ID. Local/private execution requires an explicitly selected and authorized runner. The local browser suite queue remains separate from cloud API job ownership.

| Layer | Deployment and responsibility |
|---|---|
| Internet edge | DNS, TLS, WAF, CDN for compiled static assets and edge rate limits. Separate hosts/routes for UI, API and relay. Validate actual controller behavior on request/idle timeouts and streaming. Disable intermediary buffering and automatic POST retry on execution routes. |
| Kubernetes application plane | Fastify control API, interactive HTTP gateway, agent relay, cloud suite workers, import/evidence workers, outbox publisher and scheduler. Use service accounts with separate permissions. |
| Managed data plane | Supabase PostgreSQL/Auth/Storage, Redis, secret manager and artifact policies. Use private connectivity where supported, otherwise scoped access with TLS and restricted networking. Co-locate the DB and execution region where supported. |
| Execution isolation | Isolate cloud executors and force approved public destinations through a restricted outbound path. Enforce policy at connection and redirect and restrict access to the SaaS internal network and infrastructure endpoints. Use a hardened isolated runtime before allowing hosted scripts, with brokered approved API calls and no ambient credentials. |
| Edge and agent auth | Keep existing workspace login. Issue short-lived scoped credentials to workers and agents. Bind local tasks to initiating principal or an authorized organization runner pool. Support rotation, revocation, pairing audit and version/capability checks. |

### 10.2 Docker, Kubernetes and delivery

| Component | How it runs and scales |
|---|---|
| Web | Build in a Docker stage and publish versioned Vite assets to CDN/static hosting. Optional static-server image supports self-hosting. Keep versioned API contracts compatible across rolls. |
| Control API and interactive gateway | Separate Kubernetes Deployments and Services, optionally same Node image with different entry points. Start user-facing processes at two replicas and spread across zones. Tune Horizontal Pod Autoscaler on CPU and measured request/stream metrics. Set readiness, startup/liveness probes, resource budgets and graceful drain. |
| Relay | Independent Deployment; scale on active connections and utilization. Reconnect may land on any replica. Store durable ticket metadata outside pods, route live messages to a lease owner and expire abandoned sessions. |
| Worker pools | Separate suite and import/evidence Deployments with bounded per-tenant and per-target concurrency. KEDA scales from Prometheus exporter metrics for runnable BullMQ jobs and queue age. Use distinct caps, warm minima and cooldowns; one autoscaler owns each Deployment. Keep waiting-for-agent work out of cloud scaling metrics. |
| Outbox publisher and schedules | Small Deployment roles with PostgreSQL leasing and unique schedule occurrence keys. Use Kubernetes CronJobs for eligible cleanup and restore verification. Keep user schedules in PostgreSQL so schedules survive worker/Redis interruptions. |
| Database migrations | One controlled Azure DevOps stage or Kubernetes Job, with an advisory lock and explicit destination. Use expand/contract schema changes, migrate before rollout when backward-compatible, and require a forward fix if an image rollback cannot reverse data changes. |
| Observability | OpenTelemetry Collector plus a metrics, logs and traces backend. Track active streams, upstream versus tool latency, queue age, outbox lag, worker saturation, DB pool usage, Redis memory, artifact bytes and agent health. Correlate by execution ID without exporting secrets or raw bodies. |

**Build and release:** Multi-stage Dockerfiles, pinned Node/base image and pnpm lockfile, non-root runtime, bounded temp storage and no secrets baked into images. Docker Compose runs the gateway, worker and optional Redis profile locally with the repo's local Supabase workflow. CI typechecks, runs parity and regression tests, builds OCI images, produces SBOM, scans and signs images, then promotes the same digest. Terraform creates environment infrastructure. Helm ships Deployments, Services, HTTPRoutes, NetworkPolicies, resource quotas, probes, disruption budgets, HPA/KEDA and migration Job definitions. Azure DevOps can apply Helm directly or submit reviewed changes for Argo CD to reconcile. Choose one deployment writer.

**Reference Azure deployment:** Azure Front Door or equivalent edge, AKS, Azure Container Registry, Azure Managed Redis, and Key Vault with workload identity. Use existing Azure DevOps pipelines. Supabase remains the application database/auth/storage platform. Validate outbound policy support in the CNI and gateway, private-network availability, region proximity and Redis compatibility/persistence before provisioning. The same responsibilities map to other managed-cloud platforms.

**Release verification:** Use separate service identities and health probes; drain gateway/worker processes on termination; canary the gateway and exercise rollback. Serve interactive streaming with bounded deadlines and body sizes, and keep run progress reconnectable. Test the real CDN/WAF/gateway path, including large responses and long run-event streams.

### 10.3 Production queue lifecycle and Redis recovery

1. Authorize workspace/runner and evaluate quota. A PostgreSQL transaction creates the run, job intent and outbox record with a caller-scoped idempotency key. Respond with the durable run ID.
2. Outbox publisher leases pending intents and submits a deterministic job ID to BullMQ over Redis. Queue payload holds IDs and routing refs. Store publication state separately from execution state.
3. Worker rechecks tenant/runner permissions and atomically acquires a fenced lease in PostgreSQL before executing. Queue delivery may occur multiple times. Check persistent run/step state before retry; a previous ambiguous write remains outcome unknown unless the target supports a confirmed idempotency mechanism and policy permits replay.
4. Report progress and final states in PostgreSQL, with ordered events and artifact pointers. Browser reconnect resumes viewing by cursor. On cancellation, abort active I/O where possible and record whether dispatch already occurred.
5. Use dedicated Redis with TLS, access controls, persistence/HA supported by the chosen tier, no-eviction and memory alarms. Redis carries delivery state. A reconciler compares uncompleted job intents with valid leases and safely republishes after loss/outage. Establish failure queues for inspection and controlled redrive. Separate evictable caches from queue Redis.
6. Cut over pilot cloud dispatch by stopping new Postgres claims, draining or expiring leases, then enabling BullMQ for eligible jobs. Reconcile only unclaimed or safely retryable work. Roll back incoming work with the reverse ownership handoff. Never let two dispatchers own the same routing class simultaneously. Keep same-user companion dispatch explicit.

### 10.4 Data, multi-tenancy and SaaS capabilities

| Capability | Production decision |
|---|---|
| Tenant identity | Reuse the existing workspace isolation boundary. Add organizations/billing accounts when customers need multiple workspaces. Define owner/admin/editor/viewer/execution privileges and scoped CI tokens, with environment, agent-pool and artifact access enforced server-side and by database policy. |
| DB and scale | One primary Supabase PostgreSQL authority for workspace assets, revisions, results, run events and billing/usage. Use pooled connections, tenant indexes, retention and aggregate views. Add partitions or read replicas against measured history query load. Neon is an optional isolated preview/CI database, or an alternative Postgres hosting choice after an explicit migration. |
| Artifacts | Private Supabase Storage with metadata in PostgreSQL. Apply per-plan retention, permission checks, signed links, deletion and reconciliation. Storage bytes require their own backup/restore plan separate from PostgreSQL metadata. |
| Secrets | Use a provider secret manager with workload identity for hosted credentials. Keep secrets out of job payloads, telemetry and Git. Resolve approved environment references immediately before dispatch. Keep device-only secrets with the local runner where required. |
| Usage and subscriptions | Use durable billing accounts, subscriptions, entitlements, usage events and rollups. Meter hosted executions, concurrency, artifact volume and retention with idempotent usage records. Check entitlements before run creation and reconcile on completion. Show usage and limits in the web console. |
| Billing boundary | Select hosted checkout and payment provider once markets and selling model are decided. Treat provider webhooks as signed, idempotent inputs and reconcile subscription states. Keep billing integration separable from execution. |
| Enterprise | Offer SSO, organization audit, private runner pools and policy-controlled evidence retention as separate release capabilities. Keep target limits per workspace and per origin so large tenants cannot consume all runner capacity. |
| Support | Provide dashboards, incident runbooks, status updates, audit events, user export and deletion paths. Cover overloaded queue, lost agent, cloud provider outage, secret exposure, tenant isolation and restore. |

### 10.5 Rollout and readiness gates

This is the infrastructure track for the product releases in section 9. Gate public SaaS on both tracks, including the supported Postman compatibility matrix and the infrastructure verification below.

| Stage | Deploy | Verify before promotion |
|---|---|---|
| Local development | Docker Compose, local Supabase, fixture APIs and optional Redis profile. Existing extension development flow. | HTTP fidelity, authentication, artifact redaction, Postman import and companion tests. Both queue adapters covered by the same run contracts. |
| Private pilot | Containerized cloud gateway/worker and isolated Supabase. PostgreSQL dispatch. | One real team suite, reproducible failures, no cross-tenant access, queue restart and unknown-write tests. Measure wait and throughput. |
| Production-shaped staging | Managed Kubernetes, managed Redis/BullMQ, edge, KEDA, IaC, secret manager, metrics, backups and billing sandbox if charging. | Real ingress streaming, worker autoscaling, mixed load, release rollback, Redis outage/recovery, DB and artifact restore, runner disconnect and entitlements. |
| Public SaaS | Promote validated topology and configure quotas, retention, alerting, support, billing where enabled and public feature compatibility. | Approve SLOs and runbooks from staging evidence. Test onboarding/export/deletion, upgrades, long responses, rolling deploys and job recovery. |
| Enterprise | Customer-managed runners, SSO, contracted residency/retention and additional failure domains. | Verify private routes, organization role isolation, credential rotation and offering-specific recovery. |

**Proposed starting targets:** 99.9% monthly platform availability, p95 warmed-gateway overhead under 200 ms for small requests, and p95 runnable cloud-job start below 30 s under a calibrated pilot workload. Track target outages and waiting-for-agent separately. Propose database RPO ≤ 15 minutes and RTO ≤ 4 hours, subject to plan capabilities and restore drill; define separate object recovery targets. Benchmark a representative 2,000-case nightly run alongside interactive Sends. Size by simultaneous suites, per-test duration, streamed bytes, DB connections and network limits; case count alone is insufficient.

**Cost and capacity ownership:** Baseline monthly cost includes the cluster, minimum replica/node capacity, managed Supabase/Redis, edge and telemetry. Variable cost comes from worker CPU/time, network egress and stored/retained evidence. Record per-environment budgets and cost alerts. Report approximate cost per hosted suite with representative payloads before setting paid limits. Default to compact metadata and bounded previews so evidence bytes and telemetry cannot dominate cost. Track pool utilisation, queue start delay and interactive latency when changing minimum node or replica counts.

**Proposed repo additions:** infra/docker, compose.yaml, infra/helm/api-workbench, infra/terraform and infra/observability plus Azure DevOps templates. Preserve existing server/scan companion, Supabase migrations and Web Console integration points. The document proposes these components and acceptance gates; runtime code, images and infrastructure are implementation deliverables.

## References

- [Current Bhramstra architecture](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/blob/main/docs/architecture.md)
- [Current Bhramstra web run design](https://github.com/ravichandola/Bhramstra-New-Age-Ultron/blob/main/docs/web-runs-design.md)
- [Postman collection runner](https://learning.postman.com/docs/tests-and-scripts/running-collections/intro-to-collection-runs/intro-to-collection-runs-overview/) and [agent modes](https://learning.postman.com/docs/getting-started/basics/about-postman-agent/)
- [Postman test scripts](https://learning.postman.com/docs/tests-and-scripts/write-scripts/test-scripts) and [browser tooling](https://learning.postman.com/docs/use/capturing-request-data/browser-tool/agent-mode-web-apps/)
- [Apidog spec-first mode](https://docs.apidog.com/en/spec-first-mode-beta-2058268m0), [test generation](https://docs.apidog.com/generating-test-cases-1624860m0) and [mocking](https://docs.apidog.com/overview-617869m0)
- [Bruno Git and offline model](https://github.com/usebruno/bruno) and [CLI](https://docs.usebruno.com/bru-cli/overview)
- [Undici dispatcher](https://undici.nodejs.org/api/Dispatcher), [BullMQ production](https://docs.bullmq.io/guide/going-to-production), [pg-boss](https://github.com/timgit/pg-boss) and [Azure Pipelines JUnit publish](https://learn.microsoft.com/en-us/azure/devops/pipelines/tasks/reference/publish-test-results-v2?view=azure-pipelines)

- [Docker multi-stage builds](https://docs.docker.com/build/building/multi-stage/) and [Docker build best practices](https://docs.docker.com/build/building/best-practices/)
- [Kubernetes autoscaling](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/), [network policies](https://kubernetes.io/docs/concepts/services-networking/network-policies/) and [Gateway API HTTPRoute](https://gateway-api.sigs.k8s.io/reference/api-types/httproute/)
- [KEDA Prometheus scaling](https://keda.sh/docs/latest/scalers/prometheus/) and [OpenTelemetry Kubernetes Collector](https://opentelemetry.io/docs/platforms/kubernetes/collector/components/)
- [Supabase backup scope](https://supabase.com/docs/guides/platform/backups), [Supabase Queues](https://supabase.com/docs/guides/queues) and [Neon branching](https://neon.com/branching)
