# Database Architecture Standards

## Core Principle: Right-Sized Enterprise Architecture
Enterprise-grade means **predictable, secure, recoverable, and simple to evolve**—not over-engineered.
- Do **not** add partitioning, sharding, read replicas, materialized views, triggers, or stored procedures merely because they sound "enterprise." Every extra moving part requires a measurable justification (row count, contention, security boundary, or sync requirement).
- Prefer standard relational tables, declarative constraints, and explicit SQL over hidden magic.

## Bhramastra Architectural Boundaries
1. **Local-first vs. Team Shared State**:
   - Client extension stores high-frequency capture state and drafts in Dexie/IndexedDB (`src/backend/sync.ts`).
   - Supabase PostgreSQL 17 holds shared, reviewable, or server-enforced team state (`workspaces`, `test_cases`, `suites`, `runs`, `scan_reports`, `api_*`, `security_*`).
   - Never force real-time DB round-trips for ephemeral local recorder events.
2. **Schema Separation (`public` vs. `private`)**:
   - `public`: API-exposed tables/views/RPCs reachable by `authenticated` (with strict RLS and explicit `GRANT`/`REVOKE`).
   - `private`: Internal helper functions (`private.my_role`, `private.require_role`), sensitive tables (`private.ci_tokens`, `private.jira_connections`, `private.api_requests`, `private.security_*`), and housekeeping (`private.storage_trash`). `revoke all on schema private from public; grant usage on schema private to authenticated;` (only for `SECURITY DEFINER` RPCs or helper calls; revoke direct table privileges!).
   - Keep `api.schemas` in `supabase/config.jsonc` restricted to `["public", "graphql_public"]` so `private` is never auto-exposed by PostgREST.
3. **Mutation Pattern Selection**:
   - **Direct PostgREST CRUD + RLS**: Appropriate for simple row ownership/membership edits where column values need only constraint checks (e.g., `environments`, `page_labels`).
   - **RPC (`public.*` `SECURITY DEFINER` functions)**: Required whenever state transitions, cross-table invariants, audit logging, four-eyes review rules, or secret/token hashing must not be bypassed (e.g., `submit_test_case`, `review_test_case`, `create_ci_token`). Revoke direct table `INSERT/UPDATE/DELETE` when an RPC owns the state machine.
4. **No Second Stack Without Justification**:
   - Bhramastra uses `@supabase/supabase-js` + raw SQL migrations + PGlite Vitest tests. Do not introduce Prisma, Drizzle, Knex, or a second auth provider unless an explicit ADR justifies replacing the current stack.

## Decision Checklist for New Features
Before writing SQL, answer:
1. Does this data belong in Dexie only, or shared in Supabase?
2. Which workspace role (`owner`, `admin`, `reviewer`, `tester`) or machine identity (`service_role`, CI token, MCP token) may read/write it?
3. Can PostgREST RLS enforce all invariants alone, or do state transitions require a `private` table + `public` RPC?
4. Are large payloads (> ~256 KB, screenshots, recordings, HTML reports) stored in the private `workspace` Storage bucket instead of Postgres rows?
5. What is the retention/deletion lifecycle (`deleted_at` tombstone vs. cascade vs. `private.storage_trash`)?
