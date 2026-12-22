# Database Testing Standards

## Bhramastra Testing Stack
Bhramastra uses two complementary database test layers (`docs/testing.md`):
1. **In-Process PGlite + Vitest (`supabase/tests/*.test.ts`)** — *Mandatory for every DB change*
   - Runs via `pnpm test` (or `pnpm exec vitest run supabase/tests/<file>.test.ts`) with **no Docker required**.
   - `freshDb()` (`supabase/tests/db.ts`) boots PGlite with `auth`, `storage`, `realtime` stubs and replays **every** `supabase/migrations/*.sql` in order.
   - `db.as(user, sql, params)` sets `request.jwt.claims` and switches role to `authenticated` or `anon`, reproducing real PostgREST RLS/RPC enforcement.
   - `pgliteClient()` (`supabase/tests/pgliteClient.ts`) tests the extension's actual `SyncClient` against the migrations.
2. **Local Supabase Docker + Playwright (`pnpm test:e2e:backend`, `pnpm test:functional`)**
   - Full Postgres 17 + GoTrue + PostgREST + Mailpit stack (`supabase/config.jsonc`). Run when auth flows, Edge Functions, or console/extension integration change.
3. **Optional `pgTAP` (`supabase test db`)**
   - Available via Supabase CLI (`supabase/tests/*.sql`) when testing directly against Docker Postgres 17 (use [templates/database-test.sql](../templates/database-test.sql)).

## Mandatory Test Coverage Matrix
Every new table, policy, RPC, or constraint must have deterministic tests covering **both positive and negative cases**:
1. **Unauthenticated (`anon` / `null` user)**: Denied (`permission denied` or empty result) on all tenant tables and RPCs.
2. **Cross-Tenant Isolation**: User in Workspace A cannot `SELECT`, `INSERT`, `UPDATE`, `DELETE`, call RPCs, or access Storage/Realtime paths for Workspace B.
3. **Role Boundaries & Escalation**:
   - `tester` cannot approve reviews, invite members, manage policies, or read `security_audit_events`.
   - `admin` cannot perform `owner`-only actions (transfer ownership, delete workspace, change `workspace_creators`).
   - Author cannot self-approve when `allow_self_approval = false`.
4. **Direct Table Bypass Blocked**: Attempts to `INSERT`/`UPDATE`/`DELETE` directly on `private.*` tables or RPC-governed `public` tables fail with `permission denied`.
5. **Data Integrity & Constraints**: Blank/oversized names rejected, invalid enum/check values rejected, cross-workspace composite FK rejected, account deletion (`delete_my_account`) preserves shared rows.
6. **Concurrency, Revision & Idempotency**: Stale `expected_revision` rejected; duplicate `idempotency_key` does not create duplicate jobs/dispatches; immutable revision triggers reject `UPDATE`.
7. **Migration Replay**: `freshDb()` succeeds cleanly from migration #1 through the new migration.

## Test Integrity Rules
- Never weaken assertions, skip failing tests, or use `trustedFixtureAs` to test public authorization (`supabase/tests/db.ts`).
- Report exact pass/fail results and state explicitly if Docker/Supabase CLI E2E was not run.
