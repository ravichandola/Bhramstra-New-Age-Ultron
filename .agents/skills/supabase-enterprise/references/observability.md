# Database Observability & Health Monitoring

## Key Signals to Monitor
1. **Slow & High-Total-Time Queries (`pg_stat_statements`)**:
   - Track `total_exec_time`, `mean_exec_time`, `calls`, `rows`, `shared_blks_read` (disk I/O), and `temp_blks_written` (work_mem spills to disk).
   - Enable `pg_stat_statements` (enabled by default on Supabase hosted Postgres) and inspect via `scripts/audit-performance.sql`.
2. **Sequential Scans on Growing Tables**:
   - High `seq_scan` paired with high `seq_tup_read` on tables > ~10,000 rows indicates missing or non-selective indexes, or RLS expressions preventing index use.
3. **Lock Contention & Blocking Chains**:
   - Monitor `pg_stat_activity` + `pg_blocking_pids(pid)` for `wait_event_type = 'Lock'` and long-running `idle in transaction` sessions (which hold back `xmin` and block autovacuum!).
4. **Connection Saturation**:
   - Compare active connections (`SELECT count(*), state FROM pg_stat_activity GROUP BY state`) against instance `max_connections` and Supavisor pool limits (`default_pool_size`, `max_client_conn`).
5. **Autovacuum & Table/Index Bloat**:
   - Check `n_dead_tup` vs `n_live_tup`, `last_autovacuum`, `last_autoanalyze`, and transaction ID wraparound age (`age(datfrozenxid)`).

## Supabase Database Linter & Built-in Advisors
- Run `supabase db lint` (or inspect Supabase Dashboard → Advisors → Security & Performance) after migrations to catch:
  - Tables in `public` without RLS
  - `SECURITY DEFINER` views/functions missing `search_path`
  - Unindexed foreign keys, duplicate indexes, or auth `initplan` RLS warnings
- Treat linter findings as inputs to verify—never auto-apply blind fixes (e.g., never disable RLS or add redundant indexes).

## Safe Production Diagnostics Rules
- **Read-only queries only** for routine observability (`scripts/audit-*.sql` are strictly read-only `SELECT` queries).
- **Never** log query parameters containing secrets, JWTs, emails, or test-case inputs into observability outputs.
- Return **aggregated metrics, table names, query fingerprints, and counts**—never dump customer data rows to the LLM.
- Remember `pg_stat_statements` is reset on Postgres restarts/upgrades or manual `pg_stat_statements_reset()`, so note uptime when interpreting cumulative counters.
