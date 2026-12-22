# Security controls and evidence

This page explains how security works across Bhramastra on branch `feature/security-controls-sec-01-11` (`PR #140`). It is written in plain language so anyone on the team can understand what is built, what is tested, and what still needs staging proof before turning features on.

> **Short summary:** All risky features stay **off by default** (fail-closed) until live staging checks pass. Code tests, local PostgreSQL checks, and live production/staging checks are tracked separately.

## Current release status

| Feature | Status | Why |
| --- | --- | --- |
| Shared hosted execution | **Disabled** | Waiting for live staging proof of Storage, Realtime, Vault, and egress rules |
| Production execution | **Disabled** | Needs independent approval, production grants, and live MFA drills |
| Enterprise SSO (`SAML` / `OIDC`) | **Unavailable** | Policy and DB schema are ready; customer tenant login and offboarding are not tested live yet |
| Untrusted hosted scripts | **Disabled** | Imported scripts are stored as disabled text only and never run |
| Local Chrome / companion execution | **Available** | Existing local flow stays usable; `chrome.storage.local` is labeled `chrome_local_unencrypted` alongside the new in-memory ephemeral store |

## Big picture: trust boundaries

Every user request passes through server-side checks. The browser can show permissions, but it never decides them.

```mermaid
flowchart LR
  UI["Admin Console / Extension"] --> Auth["Supabase Auth (JWT + MFA)"]
  UI --> Scan["Local Secret Scanner"]
  Scan --> DB["PostgreSQL (RLS + Policies)"]
  DB --> Audit["Append-only Security Audit"]
  DB --> Jobs["Durable Job Queue"]
  Jobs --> Broker["Managed Execution Broker"]
  Broker --> Vault["Secret Vault (Approved Template Only)"]
  Broker --> Guard["DNS-pinned HTTPS Guard (No Redirects)"]
  UI --> Download["security-download Gateway"]
  Download --> DB
  Download --> Storage["Private Storage (No Signed URLs)"]
```

## How key security flows work

### 1. Fresh MFA check for sensitive actions (`SEC-03`)

Being signed in with MFA (`AAL2`) is not enough for critical changes like rotating a secret or removing a member. Sensitive actions need a fresh, single-use proof tied to the exact session, action, and item.

```mermaid
sequenceDiagram
  actor User
  participant UI as "Security Center"
  participant Edge as "security-challenge"
  participant Auth as "Supabase Auth"
  participant DB as "PostgreSQL"

  User->>UI: Start sensitive action
  UI->>DB: Create short-lived action intent
  UI->>Edge: Send intent and TOTP factor ID
  Edge->>Auth: Create MFA challenge
  Edge->>DB: Bind challenge to intent (security_verifier role)
  User->>UI: Enter 6-digit authenticator code
  UI->>Edge: Submit code for intent
  Edge->>Auth: Verify code and confirm AAL2 session
  Edge->>DB: Mint single-use proof
  UI->>DB: Run action with intent and proof
  DB->>DB: Check proof, expiry, session, and policy; mark proof used
```

### 2. Controlled secret use during a run (`SEC-04`, `SEC-11`)

Testers never see a target API secret. The broker checks permission three times: on claim, before reading the secret, and right before sending the request.

```mermaid
sequenceDiagram
  participant Worker as "Execution Broker"
  participant DB as "PostgreSQL"
  participant DNS as "Destination Guard"
  participant Vault as "Secret Store"
  participant Target as "Approved HTTPS API"

  Worker->>DB: Claim job using opaque job ID
  Worker->>DB: Check current member, approval, and environment
  Worker->>DNS: Confirm public HTTPS and pin resolved IP
  Worker->>DB: Recheck permission before secret lookup
  Worker->>Vault: Read secret for approved binding only
  Worker->>DB: Recheck permission right before send
  Worker->>Target: Send request (redirects disabled)
  Target-->>Worker: Response body (max 64 KB)
  Worker->>Worker: Keep approved output fields only; drop echoed secrets
  Worker->>DB: Save safe verdict and secret version metadata
```

### 3. Secret scanning before save and import (`SEC-09`)

Secrets are checked in the browser first, and checked again inside PostgreSQL triggers. Error messages only show the field location and finding type—never the secret value.

```mermaid
flowchart LR
  Input["Request, Environment, Suite, Import, or cURL"] --> ClientScan["Browser Scanner (scanPayloadForSecrets)"]
  ClientScan -->|"High-confidence secret"| Block1["Block locally (no raw value shown)"]
  ClientScan -->|"Placeholder like {{secret.NAME}}"| Save["Save to PostgreSQL"]
  Save --> DbTrigger["SQL Trigger (security_enforce_no_secrets)"]
  DbTrigger -->|"High-confidence secret"| Block2["Reject save and log metadata only"]
  DbTrigger -->|"Clean"| Stored["Saved revision"]
```

### 4. Evidence downloads and retention cleanup (`SEC-08`, `SEC-10`)

Reviewed evidence is served only through `security-download`. No public links or signed URLs are handed out for sensitive evidence, and expired items are blocked immediately even before cleanup runs.

```mermaid
flowchart LR
  User["Signed-in Member"] --> Gw["security-download Edge Function"]
  Gw --> Check1["Check access, hold, and expiry in DB"]
  Check1 -->|"Allowed"| Fetch["Fetch bytes from private Storage"]
  Fetch --> Check2["Recheck access right before returning bytes"]
  Check2 -->|"Still allowed"| Out["Return with Cache-Control: no-store"]
  Check2 -->|"Revoked or expired"| Deny["Return 404"]
  Expired["Expired, not held"] --> Ledger["Multi-store Cleanup Ledger"]
  Ledger --> Maintenance["bhramastra_retention_maintenance role"]
  Maintenance --> Stores["object, metadata, index, cache, temp"]
```

### 5. Enterprise SSO policy (`SEC-02`)

Matching someone's email domain never grants access to a workspace. Access requires an explicit binding between the verified identity provider, stable user subject, and workspace membership.

```mermaid
flowchart TD
  SignIn["User signs in"] --> Mode{"SSO-only enabled?"}
  Mode -->|"Yes, password session"| DenyPw["Deny (sso_required)"]
  Mode -->|"Yes, recovery unverified"| BlockEnforce["Blocked by DB constraint"]
  Mode -->|"SAML / OIDC"| CheckProv{"Provider matches workspace?"}
  CheckProv -->|"No"| DenyProv["Deny (provider_mismatch)"]
  CheckProv -->|"Yes"| CheckBind{"Active binding and membership?"}
  CheckBind -->|"No"| DenyBind["Deny (binding_missing)"]
  CheckBind -->|"Yes"| Allow["Allow workspace access"]
```

## Roles and permission mapping

| Checkout role | What it allows | Important limit |
| --- | --- | --- |
| Owner | Workspace policy, membership, ownership transfer, audit, retention | No secret reveal; no automatic production execution |
| Admin | Delegated member and settings management | Cannot promote self, transfer ownership, or grant beyond scope |
| Reviewer | Existing edit and approval role | No automatic production execution grant |
| Tester | Existing combined edit/run role | Not equivalent to a restricted Executor |
| Editor / Executor / Viewer / Auditor | Scoped execution policy actions and roles (`security_execution_roles`) | Assigned explicitly; never inferred from legacy roles |
| CI service account | Scoped suite trigger and sanitized summary publish | No interactive login or admin routes |

Canonical action names live in [security.ts](../packages/api-contracts/src/security.ts). Unknown actions and unchecked resource IDs always deny.

## Data stores and protection inventory

| Store | What lives there | Notes |
| --- | --- | --- |
| Supabase Auth | Login credentials, TOTP factors, sessions | Passwords stay in Auth; never stored in app tables |
| PostgreSQL (`public` / `private`) | Memberships, policies, approvals, audit, findings, jobs | Row-level security enabled; private tables revoked from clients |
| Private Storage (`workspace`) | Reviewed evidence and reports | Direct evidence access blocked by restrictive policies; served via `security-download` |
| Supabase Vault | Hosted API target secrets | Unbound `api_secret_resolve` is closed even to `service_role` |
| Chrome local storage / Dexie | Recordings, local device secrets | `src/apiWorkbench/secretStore.ts` marks legacy storage `chrome_local_unencrypted`; `createEphemeralSecretStorage()` keeps secrets in memory only |
| Exports & AI prompts | JSON/CSV exports, AI summaries, bug report drafts | Secrets scrubbed; AI input wrapped inside `<untrusted_data>` tags |
| Backups & offline copies | Provider backups, downloaded files | Cannot promise instant deletion from backups or offline devices |

## Safe settings example

Documentation only. These are not active switches.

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

## Security Center UI and theme updates

- **Shared UI rebuild:** [SecurityPage.tsx](../web/src/features/security/SecurityPage.tsx) now uses `@bhramastra/ui` and shared console layout primitives (`PageHead`, `Card`, `Badge`, `Button`, `Field`, `Input`, `Note`, `Loading`, `ROW`).
- **Clearer layout:** 4 compact stat tiles, equal-height 2-column cards, icon chips (`lucide-react`), a bordered policy-unavailable banner, a 2×2 release-gates grid, and side-by-side MFA QR + setup key enrollment.
- **MFA QR fix (`c2abf663`):** `safeQrImageSrc()` handles Supabase's pre-prefixed `data:image/svg+xml;utf-8,...` data URIs without double-prefixing or breaking on `#` colours, and rejects unsafe schemes (`https:`, `javascript:`).
- **Light and reading theme contrast (`45fbf12e`, `85194138`, `2fa1e9d1`):**
  - `--line` updated in [tokens.css](../packages/ui/src/tokens.css) for `[data-theme='light']`, `[data-app='console'][data-theme='light']` (`#c7cedd`), and `[data-theme='reading']` (`#c9b995`).
  - Inner panels use full `bg-bg` and `border-line` instead of faded opacity.
  - Card hover border uses a stronger orange accent mix (`48%`) in [index.css](../web/src/index.css), and clickable Security Center buttons use orange `variant="primary"`.

## Deployment order and Edge Functions

Apply migrations in order on a **disposable staging database first** (never straight to production):

1. `supabase/migrations/20270110090000_security_foundation.sql`
2. `supabase/migrations/20270111090000_security_action_proofs.sql`
3. `supabase/migrations/20270112090000_security_execution_policy.sql`
4. `supabase/migrations/20270113090000_security_evidence_lifecycle.sql`
5. `supabase/migrations/20270114090000_security_secret_findings.sql`
6. `supabase/migrations/20270115090000_security_enterprise_sso.sql`

Edge Function environment variable **names** (never commit values):

| Function | Variable | Purpose |
| --- | --- | --- |
| `security-challenge` | `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Calls supported Auth APIs for TOTP verification |
| `security-challenge` | `SECURITY_ALLOWED_ORIGINS` | Comma-separated exact HTTPS origins allowed by CORS |
| `security-challenge` | `SECURITY_VERIFIER_TOKEN` | Dedicated non-bypass token for `security_verifier` role (never share with browser/runner) |
| `security-download` | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Checks caller JWT via SQL RPC, then streams private Storage bytes |
| `security-download` | `SECURITY_ALLOWED_ORIGINS` | Comma-separated exact HTTPS origins allowed by CORS |

## How to verify locally

Run the rolled-back synthetic verification script against a local Supabase Postgres container:

```bash
docker exec -i supabase_db_bhramastra psql -v ON_ERROR_STOP=1 -U postgres -d postgres < scripts/security/verify-live-postgres.sql
```

This script creates temporary `Alpha` and `Beta` workspaces, checks the security rules as ordinary roles, and rolls everything back so no test data stays behind.

Run the offline Security Center browser E2E:

```bash
pnpm test:e2e -c tests/security-ui/playwright.config.ts --project=installed-chrome --workers=1
```

## Incident runbooks

- **Leaked credential:** Stop affected runs, revoke at the provider, rotate through the protected write flow, and inspect affected opaque run/revision IDs without copying secret values into tickets. Remind customers about exported or offline copies.
- **User removal:** Revoke membership, SSO binding, and machine tokens. Cancel active work and close streams. Delivered HTTP requests cannot be undone.
- **Suspected cross-tenant exposure:** Keep execution and download paths closed, save safe correlated audit events, and reproduce with isolated synthetic `Alpha`/`Beta` workspaces before reopening.
- **Provider failure:** Keep dependent actions unavailable. Never fall back to cached authority, plaintext secrets, fake MFA, or another runner.
- **Failed deletion:** Keep expired items blocked, preserve cleanup ledger markers and holds, retry idempotently across all stores, and replay deletions after any restore before reopening access.

## Rollback rules

If a client release needs to roll back, keep the stricter SQL guards, closed secret resolver, and append-only audit table in place. Never reopen unbound secret resolution or count-only cleanup during a rollback.

## Control delivery table (`SEC-01`–`SEC-11`, `T01`–`T22`)

All controls remain **Blocked** for shared pilot/production release until the external evidence column is completed.

| Control | Key paths | Test IDs | Verified locally | Still needed on staging | Release |
| --- | --- | --- | --- | --- | --- |
| SEC-01 | `security.ts`, `20270110...`, `20270112...`, `securityFoundation.test.ts`, `securityExecutionPolicy.test.ts` | T01–T02 | PGlite + live Postgres: explicit Executor grant required, last owner denied, gates closed | Parallel two-connection race test and expiring CI token rollout | Blocked |
| SEC-02 | `ssoPolicy.ts`, `20270115...`, `ssoPolicy.test.ts`, `securityEnterpriseSso.test.ts` | T03–T04 | Unit + PGlite + live Postgres: `(provider, subject)` binding, no domain-only join, SSO-only blocks password, recovery required before enforce | Live customer SAML/OIDC federation, recovery drill, and offboarding | Blocked |
| SEC-03 | `20270111...`, `supabase/functions/security-challenge/`, `accountSecurity.ts`, `SecurityPage.tsx` | T05–T06 | Unit + PGlite + live Postgres + browser E2E: AAL1 step-up, AAL2 != fresh proof, single-use proof, QR SVG normalization fix | Live Supabase TOTP verification, factor removal, and recovery audit drill | Blocked |
| SEC-04 | `executionPolicy.ts`, `20270112...`, `executionBroker.ts`, `secretStore.ts` | T07–T08 | Unit + PGlite + live Postgres: unbound resolver closed even to `service_role`, approved template/output binding, echo suppression, ephemeral memory store | Live Vault provider identity, rotation drill, and native OS keychain adapter | Blocked |
| SEC-05 | `supabaseAuthorizer.ts`, `guardedTransport.ts`, `publish.ts`, `connect.ts`, `tlsPolicy.test.ts` | T09–T10 | HTTPS enforcement and untrusted self-signed TLS refusal | Hosted transport wiring, KMS key ownership/rotation, and encrypted restore rehearsal | Blocked |
| SEC-06 | `20270110...`, `20270111...`, `securityFoundation.test.ts` | T11–T12 | PGlite + live Postgres: append-only safe event table, mutations blocked, audit outage fails allow decision | Transactional coverage on all legacy RPCs and durable outbox for rolled-back denials | Blocked |
| SEC-07 | `evidence/safety.ts`, `src/ai/text.ts`, `sessionSummarizer.ts`, `bugReportDrafter.ts`, `exportService.ts` | T13–T14 | Unit tests: headers/cookies/JSON/forms masked, raw body off by default, malformed/oversized/binary omitted, skipped/truncated required checks never pass, AI `<untrusted_data>` framing, JSON/CSV export redaction | Full sink audit across recorder storage, traces, support bundles, and Jira drafts | Blocked |
| SEC-08 | `20270113...`, `supabase/functions/security-download/`, `reportRepository.ts` | T15–T16 | Unit + PGlite + live Postgres: cross-tenant audit & findings isolated, composite FK and parent trigger verified, no signed URLs, double-checked downloads | Live `storage.objects` restrictive policy test (absent in local DB container) and Realtime test | Blocked |
| SEC-09 | `secretScanner.ts`, `20270114...`, `savedRequestRepository.ts`, `environmentRepository.ts`, `apiSuiteRepository.ts` | T17–T18 | Unit + PGlite + live Postgres: blocks synthetic secrets with safe error only, allows `{{secret.NAME}}`, expiring exceptions, client pre-save scan on requests/environments/suites | Wire scanner into remaining local autosave, recorder, and import/export flows | Blocked |
| SEC-10 | `20270113...`, `evidenceCleanup.ts`, `securityEvidenceLifecycle.test.ts` | T19–T20 | Unit + PGlite + live Postgres: UTC clock expiry blocks reads before purge, holds stay blocked, retryable ledger, maintenance role grant fencing verified | Customer retention agreement, backup expiry window, and live restore deletion replay | Blocked |
| SEC-11 | `agentTicket.ts`, `executionNetwork.ts`, `guardedTransport.ts` | T21–T22 | Unit tests: pinned DNS, redirects disabled, single-use actor/workspace/revision/runner tickets, no cloud fallback, imported scripts marked disabled/blocked | Deployed egress network controls, isolated script runtime (if ever enabled), and temp/cookie cleanup check | Blocked |

## Verification recorded on 2026-12-22

| Check | Result |
| --- | --- |
| Foundation & full baseline (`pnpm verify --full`) | Passed prior to later slices: 497 files / 5,212 tests, lints, typecheck, extension & console builds |
| Slice unit + PGlite tests (`b86f0c2c`–`3b56b569`) | Passed (`securityActionProofs`, `securityExecutionPolicy`, `securityEvidenceLifecycle`, `securitySecretScanning`, `securityEnterpriseSso`, `secretScanner`, `ssoPolicy`, `agentTicket`, `evidence/safety`, `savedRequestRepository`, `environmentRepository`, `apiSuiteRepository`, `src/ai/__tests__/`, `exportService.security`, `secretStore`, `secretBridge`, `packages/ui/`, `SecurityPage`, `architecture`) |
| Live local PostgreSQL (`scripts/security/verify-live-postgres.sql`) | Passed: `T01`, `T02`, `T03`/`T04`, `T05`, `T08`, `T12`, `T15`, `T16`, `T17`/`T18`, `T20`; unauthenticated PostgREST RPCs returned `401`; non-bypass roles confirmed (`rolsuper=f, rolbypassrls=f`). **Gap:** `storage.objects` absent locally |
| Security Center UI & browser E2E (`c2abf663`–`2fa1e9d1`) | Passed: `SecurityPage.test.tsx` (6 tests), `pnpm lint:design` (0 new hard-coded colours), `pnpm typecheck`, `pnpm build`, `pnpm admin:build`, `tests/security-ui` (2 Playwright tests) |

## Official references

- [Supabase row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase MFA and assurance levels](https://supabase.com/docs/guides/auth/auth-mfa)
- [Supabase enterprise SAML sign-in](https://supabase.com/docs/guides/auth/enterprise-sso/auth-sso-saml)
- [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
- [Supabase private downloads and signed URL revocation](https://supabase.com/docs/guides/storage/serving/downloads)
- [Supabase session lifecycle](https://supabase.com/docs/guides/auth/sessions)
- [OWASP Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)
- [OWASP Logging](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [OWASP SSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- [OWASP Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
- [OWASP Cryptographic Storage](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html)
- [Node.js VM security warning](https://nodejs.org/api/vm.html)
- [GitHub secret scanning](https://docs.github.com/en/code-security/secret-scanning/introduction/about-secret-scanning)
