-- Read-only Performance & Observability Audit (PostgreSQL 17 / Supabase)
-- Aggregates top resource consumers, seq scan candidates, bloat/autovacuum lag, and lock waits.
-- Never dumps table rows or parameter literals.

-- 1. Connection states summary
SELECT
  'connection_summary' AS metric_group,
  coalesce(state, 'background') AS label,
  count(*)::text AS value,
  coalesce(wait_event_type, 'none') AS detail
FROM pg_stat_activity
WHERE datname = current_database()
GROUP BY state, wait_event_type
ORDER BY count(*) DESC;

-- 2. Active lock blocking or long idle-in-transaction sessions (> 30s)
SELECT
  'lock_or_idle_tx' AS metric_group,
  pid::text AS label,
  state || ' (' || round(extract(epoch FROM now() - state_change))::text || 's)' AS value,
  'blocking_pids=' || array_to_string(pg_blocking_pids(pid), ',') || ' app=' || coalesce(application_name, '') AS detail
FROM pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid()
  AND (
    cardinality(pg_blocking_pids(pid)) > 0
    OR (state = 'idle in transaction' AND now() - state_change > interval '30 seconds')
  )
ORDER BY state_change ASC;

-- 3. Tables with high sequential scans vs index scans (for tables with >= 1000 live rows)
SELECT
  'high_seq_scan_table' AS metric_group,
  schemaname || '.' || relname AS label,
  'seq_scan=' || seq_scan || ' idx_scan=' || coalesce(idx_scan, 0) AS value,
  'live_tup=' || n_live_tup || ' seq_tup_read=' || seq_tup_read AS detail
FROM pg_stat_user_tables
WHERE schemaname IN ('public', 'private')
  AND n_live_tup >= 1000
  AND seq_scan > coalesce(idx_scan, 0)
ORDER BY seq_tup_read DESC
LIMIT 20;

-- 4. Dead tuple bloat & autovacuum lag
SELECT
  'dead_tuples_bloat' AS metric_group,
  schemaname || '.' || relname AS label,
  'dead=' || n_dead_tup || ' live=' || n_live_tup AS value,
  'last_autovacuum=' || coalesce(last_autovacuum::text, 'never') AS detail
FROM pg_stat_user_tables
WHERE schemaname IN ('public', 'private')
  AND n_dead_tup > 1000
  AND (n_live_tup = 0 OR n_dead_tup::numeric / greatest(n_live_tup, 1) > 0.1)
ORDER BY n_dead_tup DESC
LIMIT 20;

-- 5. Cache hit ratio (target >= 0.99 for OLTP working set)
SELECT
  'cache_hit_ratio' AS metric_group,
  datname AS label,
  round(blks_hit::numeric / nullif(blks_hit + blks_read, 0), 4)::text AS value,
  'blks_hit=' || blks_hit || ' blks_read=' || blks_read AS detail
FROM pg_stat_database
WHERE datname = current_database();

-- 6. Optional pg_stat_statements check (run separately if pg_stat_statements is installed):
-- SELECT queryid, calls, round(total_exec_time::numeric, 1) AS total_ms,
--        round(mean_exec_time::numeric, 2) AS mean_ms, rows,
--        shared_blks_read, temp_blks_written, left(query, 120) AS query_sample
-- FROM pg_stat_statements
-- ORDER BY total_exec_time DESC
-- LIMIT 20;
