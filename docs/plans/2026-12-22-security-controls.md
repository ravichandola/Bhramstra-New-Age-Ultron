# Security controls: design and implementation plan

Size L. Branch: `feature/security-controls-sec-01-11`. Separate read-only architecture and code reviews performed. Status: partial foundation, no pilot release approval.

The supplied SEC-01–SEC-11 specification requires a stricter boundary than the current Workbench. Reuse Supabase Auth, durable PostgreSQL jobs, immutable revisions, Vault doors and the existing pinned transport. Do not introduce another identity database, Redis or a script runtime. Preserve offline/local behavior and the single-owner workspace model. Organizations and new role labels are not implemented by aliasing existing roles.

## Traced paths

Request: `web/src/features/api-workbench/useWorkbenchSend.ts` → application connection → `web/src/infrastructure/workbench/chromeConnection.ts` / `chromeExecution.ts` → extension/companion. Shared suite: `apiRunRepository.ts` → `api_run_start` → `private.api_run_create` → `private.api_jobs` → `api_cloud_job_claim` → `server/api/worker/worker.ts` → `suiteRunHandler.ts` → core suite runner.

Artifact: `src/backend/recordSync.ts:uploadScreenshots` → `SyncClient.upload` → private workspace Storage → regression results `remotePath` → `web/src/infrastructure/supabase/reportRepository.ts` → signed URL or cached text. These last two download paths still need replacement; no immediate-revocation claim is justified.

## Slices

1. Additive SQL foundation: safe action decisions and audit, scoped status, close unbound secret resolution and cloud dispatch, guard sensitive secret changes, serialize ownership operations. Tests cover ordinary identities and upgrade of preexisting data.
2. Gateway: supported Auth verification and caller-scoped policy adapter; exact browser-origin rejection; authorization checks before/after DNS and each redirect. Executable retains unavailable ports; the adapter is contract-tested, not activated.
3. Security Center: server-reported gates and supported TOTP enrollment/verification through existing Auth, with loading, retry and unavailable states. No organization configuration or recovery success is simulated.
4. Remaining safe-execution implementation: scoped grants, approved destination/output binding, assigned workers, actor revocation per step, CI expiry, universal scanning, recorder allowlists, authenticated evidence gateway and durable cleanup ledger. These are required before shared execution can open.
5. Enterprise: verified provider/subject organization binding, provisioning and SSO-only enforcement after recovery and live federation/offboarding tests. Remains unavailable.

## Validation and risks

Use synthetic fixtures, PGlite ordinary identities and disposable pre-migration upgrade fixtures. Historical success suites explicitly load the previous schema; they are compatibility evidence, not proof the restricted current schema allows those operations. Current-schema tests separately exercise closure. Run targeted tests, `pnpm verify --dry-run`, `pnpm verify`, `pnpm verify --full`, browser tests where feasible, and independent review. PGlite Auth/Storage stubs cannot establish deployed enforcement or real transaction races.

Closing incomplete paths intentionally removes hosted execution and hosted secret mutations until genuine policy/challenge adapters exist. Local execution remains available and has not been certified against every requirement. Missing provider configuration blocks release activation, not independent implementation. Audit decisions are durable only when their RPC commits; denials in unrelated rolled-back RPCs still need a durable outbox or separate recorder.

Apply migrations to disposable data before deployment. No production changes are authorized. Roll back clients without reopening the old secret resolver, cloud dispatch or unsafe cleanup. Retain restrictive SQL and audit records. See [control evidence and runbooks](../security-controls.md).
