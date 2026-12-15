# Review of the original proposal

The [original proposal](./00-original-proposal.md) is a sound direction. A shared TypeScript engine, runners for
cloud, local and CI, a deterministic CLI, evidence that links a browser step to an API test, and safe execution as a
release gate all stay. This review lists what had to change before the team builds on it, and what it left out.

The review checked the proposal against `main` at commit `3791b71` (16 December 2026): `package.json`,
`wxt.config.ts`, `web/csp.ts`, `netlify.toml`, `docs/companion.md`, `docs/web-runs-design.md`,
`supabase/migrations/` and `.github/workflows/`.

Severity:
- **Blocker:** building as written would create a security hole or a design that has to be torn down.
- **Major:** it would work, but cost much more or perform worse than needed.
- **Minor:** wording, precision or a missing detail.

## Corrections

| # | The original says | Problem | Correction | Severity | Now in |
| --- | --- | --- | --- | --- | --- |
| C1 | A request to a private or local API travels web → Bhramastra relay → extension → companion. | The relay sends private request and response bodies through Bhramastra servers. The relay is a new stateful service, and the existing queue checks only every 5 seconds, far from the 100 ms target. Chrome already lets a web page talk to an extension directly through the `externally_connectable` manifest key. | The console talks straight to the extension on the same computer through `chrome.runtime.connect`. The server relay is kept only as a fallback, when the console is open in a browser without the extension. | Blocker | [HLD §3](./03-architecture-hld.md#3-runners-and-what-each-can-do), [ADR-002](./09-decision-log.md) |
| C2 | Private requests need the companion. | The extension already has `host_permissions: http://*/* https://*/*`, so its own pages can call any API, including localhost and a VPN, without CORS. Requiring the companion forces every user through a native install. | Two local runners. The **extension runner** needs no install and covers most requests. The **companion runner** is for what a browser cannot do: forbidden headers such as `Cookie` and `Host`, reading redirects, client certificates, proxies and full timing. Each runner declares what it can do, and the UI shows it. | Major | [HLD §3](./03-architecture-hld.md#3-runners-and-what-each-can-do) |
| C3 | "Limit to authorized destinations and public resolved IPs." | Too vague to build safely. Checking the IP and then letting the HTTP client resolve the name again is open to DNS rebinding. The blocked ranges are not listed, and IPv6 and NAT64 are missed. | Resolve the name once, check every returned address against a fixed list of blocked ranges, connect to the checked address, and check again on every redirect. A network egress firewall is a second, separate layer. | Blocker | [HLD §6](./03-architecture-hld.md#6-security-threat-model-and-ssrf), [LLD §7](./04-design-lld.md#7-destination-guard-ssrf) |
| C4 | The public cloud gateway sends requests to any approved public API. | Nothing stops a tenant using Bhramastra as a free proxy, or as a load generator against a site they do not own. | Quotas per workspace and per destination host. Suites above a small rate need **proof of domain control** (DNS TXT record or a `/.well-known` file). Terms of service forbid testing hosts you do not control. | Blocker | [Requirements WB-ADM-04](./02-requirements.md), [HLD §6](./03-architecture-hld.md#6-security-threat-model-and-ssrf) |
| C5 | Run events are streamed over "authenticated SSE". | The browser's `EventSource` cannot send an `Authorization` header. Putting the token in the URL leaks it into logs. | Use `fetch` with a streamed body (NDJSON) for both interactive sends and run events, with a resumable cursor. | Major | [LLD §9](./04-design-lld.md#9-http-api-of-the-gateway) |
| C6 | Managed Redis + BullMQ for public SaaS, with an outbox and a reconciler. | A job is one run, not one request. A 2,000-case nightly suite is one claim. At 100 workspaces that is a few thousand claims a day, which PostgreSQL handles with `FOR UPDATE SKIP LOCKED`. Redis adds a second source of truth, and the outbox and reconciler exist only to keep the two in step. | PostgreSQL stays the only queue for pilot and public v1, behind a `JobQueue` port. Switching to Redis waits for measured triggers. | Major | [ADR-004](./09-decision-log.md), [Deployment §3](./08-deployment-and-operations.md) |
| C7 | Managed Kubernetes for public SaaS. | Heavy for the current team. The one thing that needs network control is egress isolation, which managed container platforms with a private network and firewall also provide. | Pilot and v1 run on a managed container platform; Azure Container Apps is the reference, to match Azure DevOps. Move to Kubernetes on stated triggers. | Major | [Deployment §2](./08-deployment-and-operations.md) |
| C8 | Hosted scripts run in a "hardened process/container sandbox". | Node's `vm` module is not a security boundary, and the doc does not say which sandbox. | Imported scripts are stored and shown, never run, until R4. Then they run in a separate gVisor or Firecracker sandbox, with no network except through the destination guard, plus CPU, memory and time limits. Local runners use the same sandbox design and never run a script in the companion's own process. | Blocker | [ADR-007](./09-decision-log.md) |
| C9 | Undici gives DNS, TCP and TLS timing. | Undici has no per-phase timing API. The companion can measure through its own `connect` function and `diagnostics_channel`. A browser fetch exposes phases only when the server sends `Timing-Allow-Origin`. | Timing is a capability. Each phase is reported as measured, reused (a pooled connection) or unavailable, never as zero. | Minor | [LLD §6](./04-design-lld.md#6-execution-pipeline) |
| C10 | The native variable order puts workspace last. Imports use "documented source behaviour where implemented". | A collection imported from Postman that resolves variables in a different order silently sends different requests. | Two named resolution profiles: `postman` (local > data > environment > collection > global, as Postman documents) and `native`. An imported collection keeps the `postman` profile until someone switches it. | Major | [LLD §5](./04-design-lld.md#5-variables-and-precedence) |
| C11 | "A missing `{{value}}` fails before dispatch." | Correct for native suites, but Postman sends the literal `{{value}}` text. An imported suite would change behaviour. | Native mode fails before sending. Postman mode warns during import review and fails before sending once the suite is approved. | Minor | [LLD §5](./04-design-lld.md#5-variables-and-precedence) |
| C12 | `@scalar/openapi-parser` for OpenAPI import, with remote references "restricted". | Dereferencing must not reach the network or the file system on the server: that is SSRF through `$ref`. OpenAPI 3.0 and 3.1 also use different JSON Schema dialects. | Pass the parser a resolver that refuses every external `$ref` and lists each one in the import report. Ajv validates OpenAPI 3.0 (draft-04 style, with `nullable`), and Ajv2020 validates OpenAPI 3.1. | Major | [LLD §8](./04-design-lld.md#8-importers) |
| C13 | Raw responses are rendered "inert". | Not defined. An HTML response rendered on the console's origin would run in the signed-in session. | Text and JSON views only. An HTML preview goes in an `iframe` with `sandbox=""` (no scripts, unique origin) and `srcdoc`, allowed by a `frame-src` rule added to `web/csp.ts`. | Blocker | [LLD §10](./04-design-lld.md#10-web-console) |
| C14 | "OS keychain where wired" for local secrets. | `keytar` is archived. | The companion uses a maintained keyring library, to be chosen in spike S5. The extension keeps secrets in `chrome.storage.session`, gone when Chrome closes. Hosted secrets use Supabase Vault. | Minor | [HLD §5](./03-architecture-hld.md#5-data-classification-and-where-it-lives) |
| C15 | Neon as an optional preview or CI database. | Nothing needs it. CI already applies every migration to PGlite (`supabase/tests/db.ts`), and the backend end-to-end tests use local Supabase. | Removed. | Minor | — |
| C16 | Billing, subscriptions and payment providers are part of the SaaS design. | They do not affect architecture before the product is proven, and they add scope to every release. | Billing moves out of scope. Usage is metered from v1 so pricing can be set later. | Minor | [Requirements §6](./02-requirements.md#6-out-of-scope) |
| C17 | The feature is enabled with a feature flag per workspace. | There is no flag mechanism yet, and hiding a page does not stop calls to the API. | `workspace_settings.api_workbench` (boolean), checked by every Workbench RPC and gateway route on the server. | Major | [LLD §11](./04-design-lld.md#11-database) |
| C18 | Interactive sends get "a short-lived execution ticket and explicit destination scope". | The ticket's issuer, contents and lifetime are not specified. | The gateway checks the Supabase JWT and the workspace role on every call. The extension bridge checks the calling origin, that the console's user is the extension's user, and that the person approved the destination once. | Major | [HLD §6](./03-architecture-hld.md#6-security-threat-model-and-ssrf) |
| C19 | Undici handles HTTP versions ("protocol capabilities explicitly"). | HTTP/2 in undici is opt-in (`allowH2`), and HTTP/3 is not supported. | Capability matrix: HTTP/1.1 everywhere, HTTP/2 on the companion and cloud runners, HTTP/3 on none. | Minor | [HLD §3](./03-architecture-hld.md#3-runners-and-what-each-can-do) |
| C20 | Large editor libraries are "lazy-loaded if needed". | The console's main chunk is already 714 kB, and Vite warns about it. | The Workbench is its own route chunk, and CodeMirror loads with the request editor. Budget: under 250 kB gzipped for the Workbench route. | Minor | [Requirements NFR-PERF-05](./02-requirements.md) |

## Gaps it did not cover, now filled

| Gap | Where it is now |
| --- | --- |
| Personas, numbered functional requirements, priorities, acceptance criteria | [Requirements](./02-requirements.md) |
| Non-functional requirements as testable numbers, including accessibility (the repo has [UX rules](../ux-rules.md) and a design-token lint) | [Requirements §4](./02-requirements.md#4-non-functional-requirements) |
| Threat model (STRIDE) and a data classification | [HLD §5–6](./03-architecture-hld.md#5-data-classification-and-where-it-lives) |
| SOLID applied to concrete interfaces, and a contract test every runner must pass | [LLD §2–4](./04-design-lld.md#2-solid-applied) |
| State machines for an execution and a run, and an error taxonomy that keeps a tool failure from looking like an API failure | [LLD §6](./04-design-lld.md#6-execution-pipeline) |
| Version skew between console, extension and companion | [LLD §12](./04-design-lld.md#12-versions-and-compatibility) |
| SDLC: definition of ready and done, branching, migration rules, release and rollback, risk register | [SDLC](./05-sdlc.md) |
| STLC: phases with entry and exit criteria, levels, fixtures, traceability, defects | [Test strategy](./06-test-strategy-stlc.md) |
| How to split the work across several agents without collisions | [Agent work plan](./07-agent-work-plan.md) |
| Capacity estimates behind the queue and hosting choices | [HLD §7](./03-architecture-hld.md#7-capacity-estimate) |
| Spikes to settle unknowns before code depends on them | [Agent work plan, wave 0](./07-agent-work-plan.md#4-waves) |

## Kept as it was

The shared engine and its runners, immutable request and suite revisions, the redaction rules and "never a false
pass", outcome-unknown for interrupted writes, evidence links with a confidence and a reason, Git packs for CI, the
compatibility matrix, and the release gates. They are carried into the documents that follow.
