-- Migration: <YYYYMMDDHHMMSS>_<feature_slug>.sql
-- Purpose: <Plain-language summary of what this migration adds or changes>
-- Rollback / Recovery: <e.g., Additive only; safe to leave or drop unused columns in a later forward migration>
-- Deployment Note: <State whether migration must be applied before releasing extension/console/Edge Function callers>

-- Optional lock guard for busy tables (remove if unsupported by runner):
-- set local lock_timeout = '5s';
-- set local statement_timeout = '30s';

-- ---------------------------------------------------------------------------------------------------------
-- Tables (choose public + RLS or private + SECURITY DEFINER RPC)
-- ---------------------------------------------------------------------------------------------------------

create table if not exists public.<table_name> (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  unique (workspace_id, id)
);

-- Tenant-scoped partial unique index (prevents cross-tenant name collision)
create unique index if not exists <table_name>_workspace_name_live
  on public.<table_name> (workspace_id, lower(name))
  where deleted_at is null;

-- Index for active workspace queries & RLS
create index if not exists <table_name>_workspace_live
  on public.<table_name> (workspace_id, updated_at desc)
  where deleted_at is null;

-- Stamp updated_at / updated_by using Bhramastra's existing trigger helper
create trigger <table_name>_write
  before insert or update on public.<table_name>
  for each row execute function private.shared_row_write();

-- ---------------------------------------------------------------------------------------------------------
-- Security: RLS & Least-Privilege Grants
-- ---------------------------------------------------------------------------------------------------------

alter table public.<table_name> enable row level security;
revoke all on public.<table_name> from public, anon, authenticated;
grant select on public.<table_name> to authenticated;
-- Grant insert/update/delete ONLY if direct PostgREST CRUD is intended; otherwise keep writes in RPCs.

-- Example RPC (omit if direct RLS CRUD suffices)
create or replace function public.<rpc_name>(p_workspace uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;

  perform private.require_role(
    p_workspace,
    array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]
  );

  insert into public.<table_name> (workspace_id, name, created_by, updated_by)
  values (p_workspace, btrim(p_name), auth.uid(), auth.uid())
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.<rpc_name>(uuid, text) from public, anon;
grant execute on function public.<rpc_name>(uuid, text) to authenticated;
