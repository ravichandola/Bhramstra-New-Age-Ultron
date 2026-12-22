# Supabase Row Level Security (RLS) & Database Security

## Deny-by-Default Mandate
1. **Enable RLS on every table in API-exposed schemas (`public`) and even `private` tables** as defense-in-depth:
   `alter table <table> enable row level security;`
2. **No Policies = Deny All**: For `private.*` tables (and `public` tables written only via RPCs), enable RLS and `REVOKE ALL` from `public, anon, authenticated` (and `service_role` where appropriate). Only grant the exact operations (`SELECT`, or none) needed.
3. **Never disable RLS to fix an app error**. Fix the policy, grant, JWT claim handling, or RPC boundary instead.

## Two Valid Authorization Patterns in Bhramastra
1. **RLS-Governed `public` Table** (e.g., `environments`, `scan_reports`):
   - `grant select, insert, update, delete on public.<table> to authenticated;` (or only `select` if writes go through RPC).
   - Separate policies per command (`FOR SELECT`, `FOR INSERT`, `FOR UPDATE`, `FOR DELETE`) targeting `TO authenticated` (never `TO public` unless intentionally anonymous).
   - Both `USING` and `WITH CHECK` on `UPDATE` so a user cannot move a row into another workspace!
2. **`private` Table + `SECURITY DEFINER` RPC** (e.g., `private.api_collections`, `private.security_*`):
   - Table lives in `private` schema with `revoke all` from `public, anon, authenticated`.
   - Clients call `public.<rpc_name>(...)` which checks `auth.uid() is not null`, `private.require_role(p_workspace, ...)`, and `workspace_settings` switches before querying/mutating.
   - `revoke all on function public.<rpc_name>(...) from public, anon;` and `grant execute ... to authenticated;` (or `service_role` only for machine RPCs!).

## Safe `SECURITY DEFINER` Functions
Every `SECURITY DEFINER` function is a privilege boundary and **must**:
1. Specify `SET search_path = ''` (prevents search_path object shadowing attacks).
2. Schema-qualify every table, type, and function (`public.workspaces`, `private.my_role`, `pg_catalog.now()`).
3. Explicitly check `auth.uid()` and role/ownership inside the function body—never assume the caller is authorized just because `authenticated` has `EXECUTE`.
4. `REVOKE ALL` from `PUBLIC` and `anon` immediately after `CREATE FUNCTION` (PostgreSQL grants `EXECUTE` to `PUBLIC` by default!).
5. Never accept caller-supplied `p_user_id` or `p_role` to bypass `auth.uid()`.

## RLS Performance Pattern
- Wrap per-statement stable functions in `SELECT`: `(select auth.uid())` so Postgres initializes an `InitPlan` once per query rather than evaluating per row.
- Wrap complex membership lookups in `SECURITY DEFINER STABLE` helpers (`private.my_role(workspace_id)`) so RLS policies stay concise and do not trigger recursive RLS evaluations on `workspace_members`.
- Index every column referenced in RLS predicates (`workspace_id`, `user_id`, `deleted_at`).

## Common Anti-Patterns (Forbidden)
- `USING (true)` or `WITH CHECK (true)` on tenant tables for `authenticated` or `anon`.
- Checking `auth.jwt() -> 'user_metadata'` for roles, admin status, or tenant IDs (`user_metadata` is editable by the user via `supabase.auth.updateUser()`!).
- Returning raw `sqlerr` / internal stack traces or `EXISTS` timing differences across tenant IDs.
- Exposing `SUPABASE_SERVICE_ROLE_KEY` in extension (`src/`), Admin Console (`web/`), or client logs.
- Dynamic SQL concatenation (`EXECUTE 'SELECT ... ' || input`)—always parameterize (`$1`, `USING`, or `format('%I', ident)`).
