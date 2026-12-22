# Security controls and evidence

This is a partial foundation for the supplied security implementation brief. SEC-01–SEC-11 and T01–T22 are not complete. Source inspection, offline contracts, database simulation and deployed verification are distinct evidence levels. No production migration, identity provider activation or customer deletion was performed.

## Current release status

The gateway executable remains unwired and unavailable. The new SQL migration blocks cloud enqueue, claims and lease renewal, unbound hosted secret resolution, and unsafe metadata-first retention cleanup. Production execution, enterprise SSO enforcement and arbitrary hosted scripts are unavailable. Existing local execution remains available; these changes do not establish compliance of every local/legacy route.

Secret changes remain closed after AAL2 until server-confirmed action-bound challenge support exists. Refreshing a token is not a fresh challenge. Security Center enrollment/verification uses the supported Auth API, but live provider validation remains pending.

Membership removal, role changes, ownership transfer and new CI/MCP credential issuance are also deliberately unavailable without a fresh proof. Existing invitations, settings and approval mutations still have legacy role checks and require further MFA integration. Local job revocation checks are incomplete. The Security Center does not activate those missing controls.

## Permission mapping

| Checkout role | Mapping and limit |
| --- | --- |
| Owner | Single owner; administration gives no production or secret-reveal grant |
| Admin | Existing delegated administration; no ownership transfer or self-promotion |
| Reviewer | Existing editing/approval role; not an independent production execution grant |
| Tester | Existing combined editor/runner; not equivalent to a restricted Executor |
| Editor / Executor / Viewer / Auditor | Separate scoped actions/grants still required; not new aliases of tester |
| CI | Existing verifier tokens; expiry and narrow execution policy still required |

Canonical action names live in `packages/api-contracts/src/security.ts` and the additive SQL policy. Unknown actions deny; non-null resources are denied until a scoped loader exists. Browser permission displays cannot mint authority. Existing legacy mutation boundaries still need comprehensive integration with the new contract; the decision endpoint alone does not protect every operation.

## Threat model and inventory

| Boundary/store | Threat and required evidence |
| --- | --- |
| Browser → Auth/SQL | Forged identity/role/tenant; verify session server-side and derive membership from storage |
| Console → extension/companion | Forged runner/destination; authenticated pairing and single-use bound tickets pending |
| SQL → worker | Revocation after enqueue; immutable durable job exists, current actor/worker checks per step pending |
| Worker → Vault/target | Confused deputy, credential forwarding, SSRF; approved template/output binding and egress deployment evidence pending |
| Target → evidence | Credential echo, arbitrary extraction; output allowlists and bounded trusted assertions pending |
| Recorder → Dexie/local/sync | Sensitive DOM/screenshots persist; pre-write capture review and universal allowlists pending |
| Storage → reports/exports | Cross-tenant/expired/bearer access; authenticated download gateway and expiry gates pending |
| Imports → AI/scripts | Prompt/script injection; untrusted data cannot authorize tools; retained blocked dependencies still required |
| Cleanup → DB/objects/backups | Lost deletion intent; ledger, holds, retry and restore replay pending; old cleanup closed |

Provider encryption has not been verified. Inventory includes Supabase Auth, PostgreSQL, private Storage, Vault, backups, Chrome storage/Dexie, OS keychain, worker memory/temp/cookies, exports, caches, logs, traces and dead letters. For each hosted store obtain TLS/encryption settings, key owner/access/rotation/recovery, backup expiry and disposable restore evidence. Login passwords stay with Auth. Device/offline/exported copies cannot be promised immediate deletion. Use supported libraries and provider key management; no custom cryptography.

Source inspection found that `src/apiWorkbench/secretStore.ts` persists device secret values in trusted-context Chrome local storage, not an OS keychain. That existing behavior is not compliant with the requested keychain/ephemeral-input control and remains a release gap. `src/entrypoints/content.ts` and `src/backend/redactForUpload.ts` include field-sensitive masking, but that is not evidence for every sink. `src/ai/sessionSummarizer.ts` redacts action outlines while retaining other context; `src/ai/bugReportDrafter.ts` builds prompts from failure facts. Full prompt allowlisting is pending. `src/services/exportService.ts` and `server/api/cli/publish.ts` are additional export/publication boundaries. CI publication now requires a clean HTTPS origin, rejects redirects and has a deadline; its summary still requires comprehensive content-policy review.

## Sanitized settings example

Documentation only; these are not enabling switches or activated deletion periods.

```json
{
  "sharedExecution": "disabled_pending_validation",
  "productionExecution": "disabled",
  "enterpriseSso": "unavailable_until_verified",
  "untrustedHostedScripts": "disabled",
  "rawPayloadPersistence": false,
  "secretProvider": "unconfigured",
  "approvedHostedOrigins": [],
  "retentionProposalDays": { "metadata": 30, "artifacts": 7, "audit": 90 },
  "deletionActivation": "pending_agreements_and_backup_review"
}
```

## Test evidence and limits

`supabase/tests/securityFoundation.test.ts` tests current schema and disposable upgrades. `apiRuns.test.ts` and `apiHostedSecrets.test.ts` explicitly test the historical schema; they do not count as current-schema permission successes. Gateway tests use fake DNS/transport; identity and MFA adapters use simulated provider contracts. None establishes live federation, Vault, Storage, Realtime, encrypted restore or staging egress.

Validation recorded on 2026-12-22:

| Command | Result |
| --- | --- |
| `pnpm exec vitest run --maxWorkers=1 supabase/tests/securityFoundation.test.ts supabase/tests/workspaces.test.ts supabase/tests/connectors.test.ts supabase/tests/metricsAndCi.test.ts supabase/tests/dataSets.test.ts supabase/tests/apiCiPublish.test.ts` | 64 passed; workspace ownership suite is explicitly historical; current public privileged endpoints covered separately |
| `pnpm exec vitest run server/api/gateway/server.test.ts server/api/gateway/guardedTransport.test.ts server/api/gateway/supabaseAuthorizer.test.ts --maxWorkers=1` | 42 passed with local HTTP port permission; subsequent HTTPS/downgrade addition passed all 9 guarded-transport tests; fake DNS/transport/provider |
| `pnpm exec vitest run server/api/cli/publish.test.ts server/api/cli/main.test.ts --maxWorkers=1` | 28 passed; synthetic CI token destinations, no redirects, bounded publication |
| `pnpm exec vitest run packages/api-node/src/tlsPolicy.test.ts --maxWorkers=1` | 1 passed; disposable self-signed HTTPS server receives no application input; explicit certificate verification in connector |
| `pnpm exec vitest run src/backend/__tests__/workspaces.test.ts --maxWorkers=1` | 4 passed; includes readable security prerequisite errors |
| UI, accountSecurity and web architecture focused Vitest run | 17 passed; simulated services |
| `pnpm verify --dry-run` | Check selection inspected; typed declarations and route/service registration lack adjacent tests but are exercised by typecheck, architecture and UI tests |
| `pnpm verify` and initial `pnpm verify --full` | Interrupted duplicate runs after resource contention; not passes |
| `VITEST_MAX_FORKS=2 VITEST_MIN_FORKS=1 pnpm verify --full` | 5,204 passed / 2 failed; one source snapshot changed during run, focused latest mapper tests pass; default-browser deep scan failed |
| `BHRAMASTRA_BROWSER_CHANNEL=chrome pnpm exec vitest run server/scan/__tests__/deepAccess.test.ts --maxWorkers=1` | 2 passed with installed Chrome; no production scan |
| `pnpm typecheck`, `pnpm build`, `pnpm admin:build` | Passed after final source edits; console build has existing large-chunk warning |
| `BHRAMASTRA_BROWSER_CHANNEL=chrome VITEST_MAX_FORKS=2 VITEST_MIN_FORKS=1 pnpm verify --full` | Passed: 497 files / 5,212 tests, workflow/design lint, typecheck, extension build and console build. TLS fixture added afterward passed separately; its types are covered by the completed build |
| `pnpm test:e2e -c tests/security-ui/playwright.config.ts --project=installed-chrome --workers=1` | 2 passed: offline member navigation/keyboard enrollment and unconfigured-provider states; disposable Chrome contexts, no live identity or workspace service |
| `pnpm exec tsc -p tests/security-ui/tsconfig.json --noEmit` | Passed; isolated browser fixture and imported application types |
| CI workflow YAML parsing; `git diff --check` | Passed |
| Real Supabase/PostgreSQL, Storage, federation, restore and rollback deployment | Pending; not executed |

Existing CI `unit` job runs `pnpm test`, typecheck and both builds, including the new Vitest tests. A named offline Security Center browser step selects the installed Playwright `chromium` project. Local browser evidence used the separate `installed-chrome` project. Hosted CI has not been triggered by this local work.

Verification's adjacent-test warning concerns shared type declarations, page/service registration and the intentionally unavailable gateway executable. They are covered by typecheck, web architecture/UI tests and gateway contract tests rather than duplicate tests of declarations or startup wiring. Separate architecture and code reviews found two major issues (cancellation and direct membership mutation enforcement); both were fixed and covered before the final passing run.

| IDs | Evidence in this change | Remaining acceptance evidence |
| --- | --- | --- |
| T01–T02 | Foundation denies shared enqueue; upgrades block existing cloud claims; ownership safeguards | Restricted Executor success, Viewer surfaces, real concurrent owner operations, revoked expiring CI |
| T03–T04 | Explicit unavailable SSO UI | Provider adapter, verified federation, SSO-only sessions and offboarding |
| T05–T06 | Secret writes deny AAL1 and remain closed without freshness; TOTP contracts | Successful action-bound proof, expiry/replay, recovery/removal audit |
| T07–T08 | Unbound service-role secret resolution closed | Approved synthetic credential delivery, echo suppression and rotation |
| T09–T10 | HTTPS identity/CLI/hosted target policy and local untrusted-TLS rejection fixture | Hosted transport wiring and configured encrypted restore/rotation |
| T11–T12 | Safe correlated decision events, scoped reads, denied event mutations, audit outage denial | Transactional actual privileged changes and denials outside rollbacks |
| T13–T14 | Existing redaction/assertion modules inspected | All sinks/recorder/AI/export marker inspection, malformed/oversized/binary omission |
| T15–T16 | Ordinary-identity audit/policy scoping; resource decisions closed | Real DB/Storage/events/export mixed roles, composite parents, download/dispatch revocation |
| T17–T18 | Existing Native Git detector inspected | Universal client/server persistence/import/export policy and marker inspection |
| T19–T20 | Unsafe old cleanup disabled | Expiry read gates, holds, retryable ledger, object outage, restore replay |
| T21–T22 | Gateway fake DNS destination/redirect and revocation tests | Deployed restricted egress, script-dependent blocking, ticket replay and per-run cleanup |

## Operational runbooks

**Leaked credentials:** stop affected runs; revoke at provider; rotate through a protected write route once available. Find affected opaque run/revision IDs without copying values into issues. Invalidate changed bindings. Exported/offline copies require customer follow-up.

**User removal:** revoke membership and scoped machine credentials/sessions. Check next claim, dispatch and sensitive download using a synthetic case. Cancel active work and close streams. Delivered requests cannot be undone. Use a trusted maintenance route if the privileged challenge adapter is unavailable; never reopen broad client access.

**Suspected tenant exposure:** close the affected execution/download paths; preserve scoped safe audit evidence; identify affected workspaces. Reproduce with isolated synthetic tenants and verify direct SQL/RPC/Storage boundaries before reopening.

**Provider failure:** keep dependent actions unavailable. Do not substitute cached authority, plaintext secrets, fake MFA or another runner. Record safe correlation IDs; retry after configuration and contract checks recover.

**Failed deletion:** keep expired content inaccessible; preserve pending cleanup markers and holds. Retry scoped idempotent work across rows/bytes/indexes/caches/temp files. Record pending stores and last success. Replay deletions after restore before reopening. Current cleanup remains unavailable until this ledger is implemented.

## Rollout and rollback

Apply the additive migration before its callers, first on disposable data. Verify ordinary-role grants and upgrade behavior. Do not apply to production automatically. Rolling back clients must keep restrictions closed; do not restore the unbound secret resolver or count-only cleanup. Live encryption, recovery, egress, Storage and federation evidence is required before the corresponding release gate opens.

## Official guidance

- [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [MFA](https://supabase.com/docs/guides/auth/auth-mfa), [SAML](https://supabase.com/docs/guides/auth/enterprise-sso/auth-sso-saml), [Storage access](https://supabase.com/docs/guides/storage/security/access-control)
- [OWASP Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), [Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html), [Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html), [SSRF](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [Node VM security warning](https://nodejs.org/api/vm.html): use versioned runtime guidance when implementing adapters; a VM context is not an untrusted-code security boundary.

## Control delivery table

All controls remain blocked for shared pilot or production release until live staging/deployment evidence is collected. Results below reflect verified local code, PGlite ordinary-role database tests, and offline contract tests on branch `feature/security-controls-sec-01-11`.

**Release gates:**
- **Shared execution:** Disabled (`shared_execution_enabled = false`)
- **Production execution:** Disabled (`production_execution_enabled = false`)
- **Enterprise SSO:** Unavailable until live customer tenant federation/offboarding verified (`sso_enabled = false`)
- **Untrusted hosted scripts:** Disabled (`untrusted_scripts_enabled = false`)

| Control | Changed / verified paths | Test IDs | Result | External evidence needed | Release |
| --- | --- | --- | --- | --- | --- |
| SEC-01 | `packages/api-contracts/src/security.ts`, `20270110090000_security_foundation.sql`, `20270112090000_security_execution_policy.sql`, `securityFoundation.test.ts`, `securityExecutionPolicy.test.ts` | T01–T02 | Verified in PGlite: explicit Executor grant required, Viewer/ungranted denied, ownership safeguards | Real PostgreSQL concurrency test and expiring CI service account rollout | Blocked |
| SEC-02 | `packages/api-contracts/src/ssoPolicy.ts`, `20270115090000_security_enterprise_sso.sql`, `ssoPolicy.test.ts`, `securityEnterpriseSso.test.ts`, `SecurityPage.tsx` | T03–T04 | Verified offline/PGlite: `(provider, subject)` binding, no domain-only join, password blocked under SSO-only, recovery gate before enforcement, deprovisioning blocks access | Live customer SAML/OIDC federation, recovery drill, and offboarding test | Blocked |
| SEC-03 | `20270111090000_security_action_proofs.sql`, `supabase/functions/security-challenge/`, `supabase/functions/_shared/securityChallenge*.ts`, `accountSecurity.ts`, `SecurityPage.tsx` | T05–T06 | Verified offline/PGlite: action-bound challenge intents, single-use proof consumption, session revocation check, AAL2 != fresh proof | Live Supabase TOTP verification, factor removal, and audited recovery drill | Blocked |
| SEC-04 | `packages/api-contracts/src/executionPolicy.ts`, `20270112090000_security_execution_policy.sql`, `server/api/security/executionBroker.ts`, `executionRpc.ts` | T07–T08 | Verified offline/PGlite: unbound resolver closed, immutable template/environment binding, finite output allowlist, echo suppression, revocation check before dispatch | Live Vault provider identity, staging fixture rotation, and OS keychain replacement for Chrome local storage (`src/apiWorkbench/secretStore.ts`) | Blocked |
| SEC-05 | `supabaseAuthorizer.ts`, `guardedTransport.ts`, `server/api/cli/publish.ts`, `packages/api-node/src/connect.ts`, `tlsPolicy.test.ts` | T09–T10 | HTTPS and local untrusted-TLS refusal tested | Hosted transport wiring, provider encryption verification, KMS key rotation, and encrypted restore rehearsal | Blocked |
| SEC-06 | `20270110090000_security_foundation.sql`, `20270111090000_security_action_proofs.sql`, `securityFoundation.test.ts` | T11–T12 | Verified in PGlite: append-only safe event schema, scoped reads, mutations denied, audit write failure blocks allow decision | Transactional coverage for all legacy RPCs and durable outbox for rolled-back denials | Blocked |
| SEC-07 | `packages/api-core/src/evidence/safety.ts`, `safety.test.ts`, `packages/api-core/src/responseRedaction.ts`, `src/backend/redactForUpload.ts` | T13–T14 | Verified offline: mixed-case headers, cookies, nested JSON, URLs, form bodies masked; raw body off by default; malformed/oversized/binary omitted; skipped/truncated/blocked required checks never pass; AI untrusted-data framing | Full sink inspection across recorder storage, exports, traces, support bundles, and Jira/AI flows | Blocked |
| SEC-08 | `20270113090000_security_evidence_lifecycle.sql`, `supabase/functions/security-download/`, `web/src/infrastructure/supabase/reportRepository.ts` | T15–T16 | Verified offline/PGlite: server-derived path, restrictive Storage policies, no signed URLs, double-checked authorization around download, cross-tenant denial | Live Supabase Storage/Realtime/RLS verification across mixed-role users | Blocked |
| SEC-09 | `packages/api-contracts/src/secretScanner.ts`, `20270114090000_security_secret_findings.sql`, `secretScanner.test.ts`, `securitySecretScanning.test.ts` | T17–T18 | Verified offline/PGlite: blocks high-confidence vendor keys/JWT/Bearer/private keys/URL userinfo, allows `{{secret.NAME}}` placeholders, warns on uncertain assignments, expiring exceptions, SQL triggers on request/environment/suite revisions, zero raw values in errors/findings | Wire scanner into every client autosave, sync, export, and AI draft entrypoint | Blocked |
| SEC-10 | `20270113090000_security_evidence_lifecycle.sql`, `server/api/security/evidenceCleanup.ts`, `securityEvidenceLifecycle.test.ts`, `evidenceCleanup.test.ts` | T19–T20 | Verified offline/PGlite: fake UTC clock expiry blocks reads before purge, holds remain inaccessible, multi-store cleanup ledger fences retries across outages | Customer retention agreement, provider backup expiry windows, and live restore deletion replay | Blocked |
| SEC-11 | `packages/api-contracts/src/agentTicket.ts`, `server/api/security/executionNetwork.ts`, `guardedTransport.ts`, `agentTicket.test.ts`, `executionNetwork.test.ts` | T21–T22 | Verified offline: pinned DNS destination guard, redirects disabled, single-use actor/workspace/revision/runner tickets, no cloud fallback, imported scripts classified disabled/blocked | Deployed network egress controls, ephemeral isolation runtime (if scripts ever enabled), and cookie/temp cleanup verification | Blocked |

## Additional verification on 2026-12-22 (vertical slices)

| Commit / check | Result |
| --- | --- |
| `b86f0c2c` Action-bound MFA proofs (`securityActionProofs.test.ts`, `securityChallenge*.test.ts`) | Passed (8 DB + 11 function tests) |
| `d7d3c377` Managed execution policy & broker (`securityExecutionPolicy.test.ts`, `executionBroker.test.ts`, `executionNetwork.test.ts`) | Passed (4 DB + 7 broker/network tests; null expiry guard fixed) |
| `81c455fe` Evidence download gateway & retention ledger (`securityEvidenceLifecycle.test.ts`, `securityDownload.test.ts`, `evidenceCleanup.test.ts`, `reportRepository.test.ts`) | Passed (3 DB + 5 function/cleanup/repo tests) |
| `fde900a5` Universal secret scanning (`secretScanner.test.ts`, `securitySecretScanning.test.ts`) | Passed (5 unit + 2 DB tests) |
| `9b52f2f0` Enterprise SSO binding & policy (`ssoPolicy.test.ts`, `securityEnterpriseSso.test.ts`) | Passed (3 unit + 1 DB test) |
| `a1b621d9` Single-use agent tickets & script blocking (`agentTicket.test.ts`) | Passed (2 unit tests) |
| `c7ba343a` Evidence payload sanitizer & verdict guards (`safety.test.ts`) | Passed (4 unit tests) |
| Security Center UI (`SecurityPage.test.tsx`, `architecture.test.ts`, `pnpm lint:design`, `pnpm admin:build`) | Passed (12 tests, 0 new hard-coded colours, console build green) |
| `c2abf663` MFA QR code SVG data URI normalization (`SecurityPage.test.tsx`, `pnpm admin:build`) | Passed (6 tests; prevents double-prefixing and `#` fragment truncation) |
| `32616793` Pre-save secret scan on saved requests & environments (`savedRequestRepository.test.ts`, `environmentRepository.test.ts`, `architecture.test.ts`, `pnpm typecheck`) | Passed (18 tests) |
| `5dab5540` AI prompt secret redaction & `<untrusted_data>` framing (`src/ai/__tests__/`) | Passed (27 tests across 7 files, `pnpm typecheck`) |
| `8e340dc5` Pre-save secret scan on API suites & data sets (`apiSuiteRepository.test.ts`, `architecture.test.ts`, `pnpm build`, `pnpm admin:build`) | Passed (13 tests, both builds green) |
| `96a63cfe` Defense-in-depth JSON/CSV export redaction (`exportService.security.test.ts`, `plan.test.ts`, `pnpm typecheck`) | Passed (9 tests) |
| Live local Supabase PostgreSQL (`127.0.0.1:54322`) migration upgrade (`supabase migration up --local`) | Passed: `20270109090000` through `20270115090000` applied cleanly |
| Live local PostgreSQL & PostgREST probes (rolled-back synthetic Alpha/Beta transactions + `pg_roles` + `curl`) | Passed: `T01` gates closed, `T03`/`T04` SSO binding & SSO-only check constraint, `T05` AAL1 step-up & AAL2 != fresh proof, `T08` `api_secret_resolve` closed to `service_role`, `T12` audit immutable, `T15` cross-tenant audit & secret findings isolated, `T17`/`T18` SQL secret trigger safe error & placeholder pass, unauthenticated RPCs return `401`, non-bypass roles confirmed (`security_verifier`, `bhramastra_retention_maintenance` have `rolsuper=f, rolbypassrls=f`). **Gap:** `storage.objects` is absent in this local DB container, so live Storage restrictive policy remains unverified |
| Security Center browser E2E (`tests/security-ui/playwright.config.ts --project=installed-chrome --workers=1`) | Passed (2 tests, offline contract) |
| Ephemeral device secret store (`src/apiWorkbench/secretStore.ts`, `secretStore.test.ts`) | Added `createEphemeralSecretStorage()` (`storageKind: 'ephemeral_memory'`) and labeled legacy `chrome.storage.local` explicitly as `chrome_local_unencrypted`; OS keychain integration remains pending |
| Reproducible live Postgres script (`scripts/security/verify-live-postgres.sql`) | Verified `T01`, `T02`, `T03`/`T04`, `T05`, `T08`, `T12`, `T15`, `T16` (composite FK + evidence parent trigger), `T17`/`T18`, `T20` (maintenance role fencing) in rolled-back transaction |
