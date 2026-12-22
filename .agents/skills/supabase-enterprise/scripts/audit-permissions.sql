-- Read-only Least-Privilege Permissions Audit (PostgreSQL 17 / Supabase)
-- Checks grants to PUBLIC, anon, and authenticated across schemas, tables, and functions.

-- 1. Tables in public/private with grants to PUBLIC or anon (unexpected for tenant data)
SELECT
  'table_privilege_exposure' AS finding_type,
  table_schema AS schema_name,
  table_name AS object_name,
  grantee || ': ' || string_agg(privilege_type, ', ' ORDER BY privilege_type) AS detail
FROM information_schema.role_table_grants
WHERE table_schema IN ('public', 'private')
  AND grantee IN ('PUBLIC', 'anon')
GROUP BY table_schema, table_name, grantee
ORDER BY 2, 3, 4;

-- 2. Direct table privileges on private schema objects for authenticated
SELECT
  'private_table_grant_to_authenticated' AS finding_type,
  table_schema AS schema_name,
  table_name AS object_name,
  privilege_type AS detail
FROM information_schema.role_table_grants
WHERE table_schema = 'private'
  AND grantee = 'authenticated'
ORDER BY 2, 3, 4;

-- 3. Functions in public/private executable by PUBLIC or anon (PostgreSQL grants PUBLIC by default!)
SELECT
  'function_exec_public_or_anon' AS finding_type,
  n.nspname AS schema_name,
  p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS object_name,
  CASE
    WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
      THEN 'Executable by anon/PUBLIC'
    ELSE 'Executable by PUBLIC'
  END AS detail
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.prokind IN ('f', 'p')
  AND (
    (
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
      AND has_function_privilege('anon', p.oid, 'EXECUTE')
    )
    OR EXISTS (
      SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
    )
  )
ORDER BY 2, 3;

-- 4. Functions in private schema directly executable by authenticated
SELECT
  'private_function_exec_authenticated' AS finding_type,
  n.nspname AS schema_name,
  p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS object_name,
  'Verify whether authenticated needs direct EXECUTE or only via SECURITY DEFINER public RPC' AS detail
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'private'
  AND p.prokind IN ('f', 'p')
  AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
  AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
ORDER BY 2, 3;
