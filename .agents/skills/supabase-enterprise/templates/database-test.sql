-- pgTAP Database Test Template (for `supabase test db` against Docker Postgres 17)
-- Note: In Bhramastra, primary automated DB tests live in `supabase/tests/*.test.ts` using PGlite + Vitest
-- (`freshDb()` from `supabase/tests/db.ts`) so `pnpm test` runs without Docker. Use this pgTAP template
-- when running `supabase test db` in CI/local Docker for Postgres-17-specific features (locks, extensions, pg_cron).

begin;
select plan(6);

-- 1. Schema & RLS presence
select has_table('public', '<table_name>', '<table_name> exists');
select ok(
  (select relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname = '<table_name>'),
  'RLS must be enabled on <table_name>'
);

-- 2. Setup two isolated tenant users via request.jwt.claims
-- Replace UUIDs with deterministic test fixtures inside this rolled-back transaction.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- 3. Positive authorized read/write test
-- select lives_ok($$ select public.<rpc_name>(...) $$, 'workspace member can invoke RPC');

-- 4. Negative cross-tenant isolation test
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000999","role":"authenticated"}', true);
-- select is_empty($$ select * from public.<table_name> $$, 'non-member sees zero rows');
-- select throws_ok($$ select public.<rpc_name>(...) $$, '42501', null, 'non-member RPC rejected');

-- 5. Negative unauthenticated (anon) test
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
-- select throws_ok($$ select * from public.<table_name> $$, '42501', null, 'anon rejected');

-- 6. Clean helper placeholders (replace with real assertions above before enabling)
select pass('template placeholder 1');
select pass('template placeholder 2');
select pass('template placeholder 3');
select pass('template placeholder 4');

select * from finish();
rollback;
