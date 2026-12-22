-- Read-only Index Health Audit (PostgreSQL 17 / Supabase)
-- Identifies unused, duplicate/prefix-redundant, and invalid indexes.

-- 1. Invalid indexes (e.g., failed CREATE INDEX CONCURRENTLY)
SELECT
  'invalid_index' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS index_name,
  t.relname AS table_name,
  'Drop and recreate invalid index' AS detail
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
JOIN pg_class t ON t.oid = i.indrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND NOT i.indisvalid
ORDER BY 2, 4, 3;

-- 2. Duplicate or prefix-redundant B-tree indexes on the same table
WITH btree_idx AS (
  SELECT
    n.nspname AS schema_name,
    t.relname AS table_name,
    c.relname AS index_name,
    i.indexrelid,
    i.indrelid,
    i.indisunique,
    i.indisprimary,
    i.indkey::int2[] AS keys,
    pg_get_expr(i.indpred, i.indrelid) AS pred
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_class t ON t.oid = i.indrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_am am ON am.oid = c.relam
  WHERE n.nspname IN ('public', 'private')
    AND am.amname = 'btree'
    AND i.indisvalid
)
SELECT
  'redundant_index_candidate' AS finding_type,
  a.schema_name,
  a.index_name,
  a.table_name,
  'Covered by ' || b.index_name || ' (verify predicates/uniqueness before dropping)' AS detail
FROM btree_idx a
JOIN btree_idx b
  ON a.indrelid = b.indrelid
  AND a.indexrelid <> b.indexrelid
  AND NOT a.indisprimary
  AND NOT a.indisunique
  AND coalesce(a.pred, '') = coalesce(b.pred, '')
  AND array_length(a.keys, 1) <= array_length(b.keys, 1)
  AND b.keys[1:array_length(a.keys, 1)] = a.keys
ORDER BY 2, 4, 3;

-- 3. Unused non-unique indexes (requires real traffic history; check pg_stat_reset before acting)
SELECT
  'unused_index_candidate' AS finding_type,
  s.schemaname AS schema_name,
  s.indexrelname AS index_name,
  s.relname AS table_name,
  'idx_scan=' || s.idx_scan || ', size=' || pg_size_pretty(pg_relation_size(s.indexrelid)) AS detail
FROM pg_stat_user_indexes s
JOIN pg_index i ON i.indexrelid = s.indexrelid
WHERE s.schemaname IN ('public', 'private')
  AND s.idx_scan = 0
  AND NOT i.indisunique
  AND NOT i.indisprimary
  AND pg_relation_size(s.indexrelid) > 65536
ORDER BY pg_relation_size(s.indexrelid) DESC;
