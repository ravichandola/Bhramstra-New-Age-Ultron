-- Read-only RLS & Function Security Audit (PostgreSQL 17 / Supabase)
-- Flags missing RLS, empty policies on public tables, permissive policies, and unsafe SECURITY DEFINER functions.

-- 1. Tables in public/private without Row Level Security enabled
SELECT
  'rls_disabled' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS object_name,
  'ROW LEVEL SECURITY is disabled' AS detail
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private')
  AND c.relkind IN ('r', 'p')
  AND NOT c.relrowsecurity
ORDER BY 2, 3;

-- 2. Public tables with RLS enabled but zero policies (verify if intentional RPC-only deny-all)
SELECT
  'public_rls_no_policies' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS object_name,
  'RLS enabled with 0 policies (confirm REVOKE ALL / RPC-only intent)' AS detail
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relrowsecurity
  AND NOT EXISTS (
    SELECT 1 FROM pg_policies p
    WHERE p.schemaname = n.nspname AND p.tablename = c.relname
  )
ORDER BY 2, 3;

-- 3. Overly permissive RLS policies (USING true or WITH CHECK true for anon/authenticated/public)
SELECT
  'permissive_rls_policy' AS finding_type,
  schemaname AS schema_name,
  tablename || '.' || policyname AS object_name,
  cmd || ' for roles [' || array_to_string(roles, ',') || '] qual=' || coalesce(qual, '<none>') || ' check=' || coalesce(with_check, '<none>') AS detail
FROM pg_policies
WHERE schemaname IN ('public', 'private', 'storage', 'realtime')
  AND (roles && ARRAY['public', 'anon', 'authenticated']::name[])
  AND (
    btrim(coalesce(qual, '')) IN ('true', '(true)')
    OR btrim(coalesce(with_check, '')) IN ('true', '(true)')
  )
ORDER BY 2, 3;

-- 4. RLS policies referencing user_metadata (user-editable and untrusted for authz)
SELECT
  'untrusted_user_metadata_in_rls' AS finding_type,
  schemaname AS schema_name,
  tablename || '.' || policyname AS object_name,
  'Policy references user_metadata; use app_metadata or DB membership tables' AS detail
FROM pg_policies
WHERE schemaname IN ('public', 'private', 'storage', 'realtime')
  AND (
    coalesce(qual, '') ILIKE '%user_metadata%'
    OR coalesce(with_check, '') ILIKE '%user_metadata%'
  )
ORDER BY 2, 3;

-- 5. SECURITY DEFINER functions without an explicit SET search_path
SELECT
  'security_definer_missing_search_path' AS finding_type,
  n.nspname AS schema_name,
  p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS object_name,
  'SECURITY DEFINER function lacks SET search_path' AS detail
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.prosecdef
  AND NOT EXISTS (
    SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg
    WHERE cfg LIKE 'search_path=%'
  )
ORDER BY 2, 3;

-- 6. SECURITY DEFINER views (views without security_invoker=true in PG 15+)
SELECT
  'view_without_security_invoker' AS finding_type,
  n.nspname AS schema_name,
  c.relname AS object_name,
  'Public view runs as owner unless security_invoker=true is set' AS detail
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'v'
  AND NOT EXISTS (
    SELECT 1 FROM unnest(coalesce(c.reloptions, ARRAY[]::text[])) opt
    WHERE opt = 'security_invoker=true'
  )
ORDER BY 2, 3;
