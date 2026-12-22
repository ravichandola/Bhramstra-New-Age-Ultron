# Database Migration Governance

## Bhramastra Migration Rules
1. **Version-controlled SQL files**: Every schema, RLS, function, or seed-reference change lives in `supabase/migrations/<YYYYMMDDHHMMSS>_<snake_slug>.sql` (strictly monotonic timestamps).
2. **Immutable History**: **Never edit an already-merged or applied migration.** Create a new forward migration instead.
3. **Always Include RLS + Tests**: Any new table needs `ENABLE ROW LEVEL SECURITY`, explicit `GRANT`/`REVOKE`, and corresponding PGlite tests in `supabase/tests/*.test.ts`.
4. **PR & Deployment Synchronization**: If app/Edge Function code depends on a migration, document in the PR that the migration must be applied before merging/releasing, and keep old/new compatibility during rollout where possible.

## Lock-Aware DDL (Zero-Downtime Patterns)
PostgreSQL DDL locks can block production reads/writes (`ACCESS EXCLUSIVE` lock). Follow safe patterns:
- **Adding nullable columns**: Fast metadata-only change in PG 11+ (even with a non-volatile `DEFAULT`). Avoid volatile defaults (`random()`, `clock_timestamp()`) on huge tables if backfill is needed—add nullable, backfill in batches, then `SET NOT NULL`.
- **Adding `CHECK` / `FOREIGN KEY` constraints on populated tables**:
  1. `ALTER TABLE ... ADD CONSTRAINT ... CHECK (...) NOT VALID;` (brief share-row-exclusive lock, skips full scan)
  2. `ALTER TABLE ... VALIDATE CONSTRAINT ...;` (uses `SHARE UPDATE EXCLUSIVE`, allows concurrent reads and writes!)
- **Adding indexes on large live tables**: Note `CREATE INDEX CONCURRENTLY` cannot run inside a transaction block (Supabase CLI runs each migration file in a transaction unless `--` / non-transactional strategy is used; only use `CONCURRENTLY` outside tx when table size warrants it, and never in PGlite/standard tx migrations without verifying runner support).
- **Lock Timeout Safety**: Set `SET lock_timeout = '5s';` / `SET statement_timeout = '30s';` at the top of risky online DDL migrations (when supported by target runner) so a blocked DDL fails fast rather than queuing all app traffic behind it.

## Expand-and-Contract (Backward-Compatible Evolution)
For renaming/splitting columns or changing types without breaking running extension/console clients:
1. **Expand**: Add the new column/RPC; write to both or support both in RPCs; backfill existing rows in bounded batches.
2. **Migrate Callers**: Deploy extension (`src/`), Admin Console (`web/`), and Edge Functions (`supabase/functions/`) to use the new column/RPC.
3. **Contract**: After old clients are retired, drop the legacy column/function in a later migration.

## Validation, Drift & Rollback
- **Deterministic checks**: Run `scripts/validate-migrations.sh` before applying.
- **Isolated local validation**:
  - Fast check: `pnpm exec vitest run supabase/tests/` (PGlite runs every migration in order from scratch!).
  - Full Postgres 17 + Supabase stack check (requires Docker): `pnpm db:reset` (`supabase db reset`) and `supabase db diff` to confirm zero schema drift.
- **Rollback Strategy**: Document a forward-recovery or rollback plan per migration (e.g., additive migrations are safe if callers ignore new columns; destructive drops require a prior backup/PITR and explicit human approval).
- **Never** run `supabase db push` or destructive `DROP TABLE` / `TRUNCATE` / `DROP COLUMN` against production without explicit user approval.
