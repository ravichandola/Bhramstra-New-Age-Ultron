-- Deny-by-Default RLS Policy Templates (PostgreSQL 17 / Supabase)
-- Use `(select auth.uid())` for InitPlan caching and `private.my_role(workspace_id)` for tenant checks.

-- 1. Tenant-scoped table: any active workspace member reads; specific roles write
alter table public.<table_name> enable row level security;

create policy <table_name>_select_member
  on public.<table_name>
  for select
  to authenticated
  using (private.my_role(workspace_id) is not null);

create policy <table_name>_insert_member
  on public.<table_name>
  for insert
  to authenticated
  with check (
    private.my_role(workspace_id) in ('owner', 'admin', 'reviewer', 'tester')
    and (created_by is null or created_by = (select auth.uid()))
  );

create policy <table_name>_update_owner_or_author
  on public.<table_name>
  for update
  to authenticated
  using (
    private.my_role(workspace_id) in ('owner', 'admin')
    or (
      private.my_role(workspace_id) is not null
      and created_by = (select auth.uid())
    )
  )
  with check (
    private.my_role(workspace_id) in ('owner', 'admin')
    or (
      private.my_role(workspace_id) is not null
      and created_by = (select auth.uid())
    )
  );

create policy <table_name>_delete_admin
  on public.<table_name>
  for delete
  to authenticated
  using (private.my_role(workspace_id) in ('owner', 'admin'));

-- 2. Private Storage bucket (`workspace`) path policy template
-- Path format: <workspace_id>/<category>/<filename>
-- create policy <bucket_policy>_select
--   on storage.objects
--   for select
--   to authenticated
--   using (
--     bucket_id = 'workspace'
--     and private.my_role(private.path_workspace(name)) is not null
--   );

-- 3. Private Realtime Broadcast channel policy template (`runs:<workspace_id>:<user_id>`)
-- create policy <realtime_policy>_select
--   on realtime.messages
--   for select
--   to authenticated
--   using (private.can_hear_runs(realtime.topic()));
