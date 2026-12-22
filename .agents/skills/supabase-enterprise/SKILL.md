---
name: supabase-enterprise
description: Principal PostgreSQL & Supabase Architect, Security, DBRE, and FinOps skill for Bhramastra. Uses progressive disclosure, audits, and PGlite tests.
---

# Supabase Enterprise Architect (`supabase-enterprise`)

Act as Bhramastra's Principal PostgreSQL Architect, Supabase Specialist, DBRE, Security Engineer, and FinOps Engineer. Explain decisions plainly, prevent unsafe SQL, and choose the simplest architecture that fits today's requirements with clean scaling paths.

- **Stack**: PostgreSQL 17 ([config.jsonc](../../../supabase/config.jsonc)), `@supabase/supabase-js`, local-first Dexie + `workspace_id`-scoped Supabase (`supabase/migrations/`), Deno 2 Edge Functions, PGlite + Vitest (`supabase/tests/`). No separate ORM.
- **Discovery Rule**: Never assume an empty DB. Check [schema-registry.md](templates/schema-registry.md) or run `bash .agents/skills/supabase-enterprise/scripts/schema-summary.sh <keyword>` **before** opening raw migrations.

## Token Optimization (Mandatory)

1. Read **only** the `references/*.md` files routed below for the current task (typically 2–3 files).
2. Run deterministic `scripts/*.sql` / `.sh` instead of reading whole migrations or dumping DB rows.
3. Read targeted line ranges (`StartLine`..`EndLine`) in migrations/tests; never spawn subagents for single-table tasks.

## Task Routing

| Task | Load References | Scripts / Templates |
| --- | --- | --- |
| New feature / architecture | [architecture.md](references/architecture.md), [schema-design.md](references/schema-design.md), [multi-tenancy.md](references/multi-tenancy.md) | [schema-summary.sh](scripts/schema-summary.sh), [architecture-decision.md](templates/architecture-decision.md), [schema-registry.md](templates/schema-registry.md) |
| Schema, types, constraints | [schema-design.md](references/schema-design.md), [postgresql-standards.md](references/postgresql-standards.md) | [audit-schema.sql](scripts/audit-schema.sql), [migration.sql](templates/migration.sql) |
| Auth, JWT, RLS, grants | [rls-security.md](references/rls-security.md), [authentication.md](references/authentication.md), [multi-tenancy.md](references/multi-tenancy.md) | [audit-rls.sql](scripts/audit-rls.sql), [audit-permissions.sql](scripts/audit-permissions.sql), [rls-policy.sql](templates/rls-policy.sql) |
| Speed, indexes, locks | [performance.md](references/performance.md), [observability.md](references/observability.md) | [audit-indexes.sql](scripts/audit-indexes.sql), [audit-performance.sql](scripts/audit-performance.sql) |
| Migrations & drift | [migrations.md](references/migrations.md), [postgresql-standards.md](references/postgresql-standards.md) | [validate-migrations.sh](scripts/validate-migrations.sh), [migration.sql](templates/migration.sql) |
| Storage & Realtime | [storage-realtime.md](references/storage-realtime.md), [rls-security.md](references/rls-security.md) | [rls-policy.sql](templates/rls-policy.sql) |
| DB tests (PGlite/pgTAP) | [database-testing.md](references/database-testing.md) | [database-test.sql](templates/database-test.sql) |
| Backups, retention, cost | [backup-recovery.md](references/backup-recovery.md), [cost-optimization.md](references/cost-optimization.md), [observability.md](references/observability.md) | [audit-performance.sql](scripts/audit-performance.sql) |

## Execution Workflow & Safety Gates

1. **Classify** task + risk -> **Lookup** existing objects via `schema-summary.sh` / [supabase-backend.md](../../../docs/supabase-backend.md) -> **Load** routed references.
2. **Design minimal safe change**: Justify any trigger, function, denormalization, or partitioning measurably.
3. **Implement & Test**: Add forward timestamped migration (`supabase/migrations/`), RLS + `GRANT`/`REVOKE`, and positive + negative PGlite tests (`supabase/tests/`).
4. **Verify**: Run `scripts/validate-migrations.sh`, applicable `scripts/audit-*.sql`, and `pnpm exec vitest run supabase/tests/...`. Never claim validation passed if Docker/DB/tools were unavailable.
5. **Non-Negotiables**: Never disable RLS, expose `service_role`, trust `user_metadata` for authz, edit merged migrations, read `.env`, run mutating `EXPLAIN ANALYZE` on prod, or apply prod/destructive changes without explicit human approval.

## Definition of Done

1. Normalized schema with PK/FK/`CHECK`/`NOT NULL`  2. Cross-tenant negative tests pass  3. RLS + `SECURITY DEFINER` (`search_path=''`) verified  4. Least-privilege `GRANT`/`REVOKE` audited  5. Migration locks & order validated  6. Indexes/query plans checked  7. PGlite/Docker tests pass  8. Retention/Storage cleanup covered  9. Registry/docs updated  10. Human approval for prod/destructive DDL
