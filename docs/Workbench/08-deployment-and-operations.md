# Deployment and operations

## 1. What gets deployed where

| Part | How it ships | Where |
| --- | --- | --- |
| Admin Console with the Workbench | Static build (`pnpm admin:build`) | Netlify or Vercel, as today |
| Extension (browser runner, bridge) | Chrome Web Store release | Users' browsers |
| Companion (API routes) | Existing installer packages | Users' computers |
| Gateway | Container image `bhramastra/api-gateway` | Managed containers |
| Worker | Container image `bhramastra/api-worker` (same code base, different entry) | Managed containers, separate network rules |
| CLI | npm package or a single `.mjs` file from `pnpm build:server` | CI agents |
| Database, Auth, Storage, Vault | Migrations, applied by a person | Supabase |

## 2. Stages and when to move on

```mermaid
flowchart LR
  L["Local<br/>compose + local Supabase"] --> P["Pilot<br/>managed containers, Postgres queue"] --> V["Public v1<br/>same, more replicas, 2 zones"] --> K["Scale<br/>Kubernetes and/or Redis, only on triggers"]
```

| Stage | Hosting | Queue | Move to the next stage when |
| --- | --- | --- | --- |
| Local | `compose.yaml`: gateway, worker, fixture server; `pnpm db:start` for Supabase | Postgres | R1 gates pass |
| Pilot | Azure Container Apps (reference): one environment with its own network; gateway and worker as separate apps; egress through Azure Firewall that blocks private ranges and the metadata endpoint | Postgres | R2 gates pass and the pilot is measured |
| Public v1 | Same, at least 2 replicas of the gateway across zones, worker autoscaling on queue depth (KEDA-based scaler in Container Apps) | Postgres | — |
| Scale | Kubernetes (AKS) if needed: NetworkPolicies, per-tenant node pools, more control over egress | Postgres, or Redis + BullMQ behind the same `JobQueue` port | Triggers below |

**Triggers for Redis:** sustained claim rate over 50 per second, queue queries above 10% of database CPU, or a need
for delayed and rate-limited jobs that Postgres handles badly.

**Triggers for Kubernetes:** per-tenant isolation that the container platform cannot give, more than 30 services, or
a customer contract that requires it.

## 3. Images

- Multi-stage Dockerfile: build with pnpm on the pinned Node 22 image, copy only the bundle and production
  dependencies into a distroless or slim image, and run as a non-root user with a read-only root file system.
- No secrets in images. Configuration comes from the environment and the platform's secret store.
- CI builds once, scans (Trivy or the registry's scanner), produces an SBOM and signs the image. The same digest is
  promoted from staging to production.

## 4. Configuration

| Variable | Used by | Notes |
| --- | --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Gateway | The gateway acts as the calling user (forwards the JWT) |
| `SUPABASE_SERVICE_ROLE_KEY` | Worker | Only in the worker; RPCs still check the workspace on each call |
| `WB_ALLOWED_ORIGINS` | Gateway | Exact console origins for CORS |
| `WB_LIMITS_*` | Gateway, worker | Defaults from [LLD §6](./04-design-lld.md#6-execution-pipeline) |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Both | Traces and metrics |

The console gets the gateway address at build time, as it does the Supabase address today, and `web/csp.ts` adds it
to `connect-src`.

## 5. Observability

- Each execution and run ID is a trace ID. The UI shows it on errors.
- Metrics: active streams, gateway overhead (total time minus upstream time), queue age and depth, lease expiries,
  outcome-unknown count, guard refusals by reason, usage per workspace, bytes kept.
- Logs are JSON, run through the same redaction as results, with no bodies and no header values except a short
  list of safe ones.
- Alerts: queue age over 60 s for 5 minutes; gateway 5xx over 1%; any guard bypass test failing in the synthetic
  probe; lease expiries above normal.

## 6. Service levels (proposed, confirmed in the pilot)

| Service level objective | Target |
| --- | --- |
| Hosted send and run availability | 99.9% per month |
| Gateway overhead, small requests, p95 | < 200 ms |
| Queued cloud run start, p95 | < 30 s |
| Database recovery point / recovery time | ≤ 15 min / ≤ 4 h (Supabase plan with point-in-time recovery) |

## 7. Backup and recovery

- Database: Supabase point-in-time recovery; a restore drill each quarter into a scratch project.
- Storage objects (kept bodies, artifacts): not covered by the database backup. Copy them nightly to a second bucket
  with its own retention, or treat them as disposable, which is the default since bodies are not kept.
- Queue: it is in Postgres, so it is restored with the database. Runs that were running at the restore point become
  "outcome unknown" for their unfinished step.

## 8. Runbooks to write before public v1

| Runbook | First steps |
| --- | --- |
| Suspected SSRF or abuse | Turn the cloud runner off for the workspace; keep logs; check guard refusals and destinations |
| Queue backed up | Check worker health and leases; scale workers; check database load |
| Secret exposure | Rotate; find where it appeared with the canary scanner; purge logs; inform the customer |
| Gateway errors | Roll back to the previous image digest |
| Supabase outage | Status page; hosted runs wait; the extension runner keeps working locally |

## 9. Cost

- Fixed: two gateway replicas, minimum worker capacity, the firewall, logs and metrics, and the Supabase plan.
- Variable: worker CPU time, outbound traffic and kept bytes.
- From R2, report the cost per hosted run on the pilot's real suites before any plan limit is set
  ([NFR-COST-01](./02-requirements.md#4-non-functional-requirements)).
