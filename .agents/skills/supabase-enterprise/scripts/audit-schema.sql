-- Read-only Schema Hygiene Audit (PostgreSQL 17 / Supabase)
-- Returns structural violations and summary counts without reading any user data.

-- 1. Tables in public/private without a PRIMARY KEY
SELECT
  'missing_primary_key' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS table_name,
  'Add an explicit PRIMARY KEY (uuid or identity bigint)' AS detail
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND c.relkind IN ('r', 'p')
  AND NOT EXISTS (
    SELECT 1 FROM pg_constraint con
    WHERE con.conrelid = c.oid AND con.contype = 'p'
  )
ORDER BY 2, 3;

-- 2. Foreign keys lacking a covering leading-column index
SELECT
  'unindexed_foreign_key' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS table_name,
  con.conname || ' (' || string_agg(a.attname, ', ' ORDER BY k.ord) || ')' AS detail
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
WHERE con.contype = 'f'
  AND n.nspname IN ('public', 'private')
  AND NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = c.oid
      AND i.indisvalid
      AND (i.indkey::smallint[])[0:array_length(con.conkey, 1) - 1] = con.conkey
  )
GROUP BY n.nspname, c.relname, con.conname, con.conkey
ORDER BY 2, 3, 4;

-- 3. Tenant tables with workspace_id column missing an index starting with workspace_id
SELECT
  'unindexed_workspace_id' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS table_name,
  'workspace_id has no leading index for tenant filtering/RLS' AS detail
FROM pg_attribute a
JOIN pg_class c ON c.oid = a.attrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND c.relkind IN ('r', 'p')
  AND a.attname = 'workspace_id'
  AND NOT a.attisdropped
  AND NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indrelid = c.oid
      AND i.indisvalid
      AND (i.indkey::smallint[])[0] = a.attnum
  )
ORDER BY 2, 3;

-- 4. Legacy timestamp (without time zone) columns instead of timestamptz
SELECT
  'timestamp_without_tz' AS finding_type,
  table_schema AS schema_name,
  table_name,
  column_name || ' uses timestamp without time zone; prefer timestamptz' AS detail
FROM information_schema.columns
WHERE table_schema IN ('public', 'private')
  AND data_type = 'timestamp without time zone'
ORDER BY 2, 3, 4;

-- 5. Unvalidated constraints (NOT VALID pending VALIDATE CONSTRAINT)
SELECT
  'unvalidated_constraint' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS table_name,
  con.conname AS detail
FROM pg_constraint con
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND NOT con.convalidated
ORDER BY 2, 3, 4;
