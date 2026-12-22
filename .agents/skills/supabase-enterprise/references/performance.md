# PostgreSQL Performance Engineering

## Evidence-Based Optimization Rule
Never add indexes, materialized views, or denormalization blindly. First measure:
1. Row volume & growth rate
2. Query frequency (`pg_stat_statements`)
3. Execution plan (`EXPLAIN (ANALYZE, BUFFERS)`) in an isolated/staging DB (or `EXPLAIN` without `ANALYZE` for write statements on live/shared DBs)

## Safe `EXPLAIN` Usage
- **Read queries on non-prod**: `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) SELECT ...;`
- **Write queries (`INSERT`/`UPDATE`/`DELETE`)**: Wrap in `BEGIN; EXPLAIN (ANALYZE, BUFFERS) ...; ROLLBACK;` in isolated test DBs—**never** run mutating `EXPLAIN ANALYZE` against production!
- **Production inspection**: Prefer `EXPLAIN` (plan only) or `pg_stat_statements` + `pg_stat_user_tables` read-only audits (`scripts/audit-performance.sql`).

## Indexing Strategy
1. **Index Foreign Keys & Tenant Filters**: Postgres automatically indexes `PRIMARY KEY` and `UNIQUE`, **not** `FOREIGN KEY` columns. Always consider an index on `(workspace_id, ...)` and FK columns used in joins/deletes.
2. **Composite Index Column Order**:
   - Equality columns first, then range/sort columns: `(workspace_id, status, updated_at DESC)` serves `WHERE workspace_id = $1 AND status = $2 ORDER BY updated_at DESC`.
   - Use `INCLUDE (col1, col2)` for covering index-only scans when beneficial without bloating B-tree keys.
3. **Partial Indexes**:
   - Bhramastra pattern: `CREATE INDEX api_collections_live ON private.api_collections (workspace_id) WHERE deleted_at IS NULL;`
   - Smaller index, faster writes, matches `deleted_at IS NULL` predicates automatically.
4. **JSONB (`GIN`) Indexes**:
   - Only add `GIN` (`jsonb_path_ops` preferred when only `@>` containment is queried) when you have measured queries filtering inside JSONB. Avoid indexing huge step arrays if queries never filter inside them.
5. **Avoid Over-Indexing**:
   - Every index slows `INSERT`/`UPDATE`/`DELETE` and consumes RAM/WAL/storage. Periodically check `scripts/audit-indexes.sql` for zero-scan unused indexes and duplicate prefix indexes (e.g., `(a)` is redundant if `(a, b)` exists).

## Query & RLS Performance Traps
- **RLS `InitPlan` optimization**: Write `(select auth.uid())` instead of bare `auth.uid()` in RLS expressions so Postgres evaluates it once per statement, not once per row.
- **N+1 round trips**: Batch sync upserts (`upsert` array) and fetch nested trees via single RPC (`api_saved_tree`) or join rather than looping queries from the panel or Edge Function.
- **Unbounded queries**: Always enforce `LIMIT` (remember `api.max_rows = 1000` in `supabase/config.jsonc`).
- **Large payloads**: Keep row width small; offload > ~256 KB recordings/reports to Storage so TOAST decompression does not slow list queries.
- **Autovacuum & Bloat**: High-churn queue/status tables (`run_requests`, `api_jobs`) may need tuned `autovacuum_vacuum_scale_factor` (e.g., `0.05`) only if dead tuples build up—verify with `audit-performance.sql` first.
