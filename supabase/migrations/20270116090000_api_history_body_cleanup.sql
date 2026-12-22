-- Migration: 20270116090000_api_history_body_cleanup.sql
-- Purpose: Queue deleted or expired API history response bodies into private.storage_trash so purge-storage removes
--   orphaned objects from the private `workspace` Storage bucket.
-- Rollback / Recovery: Forward-fix only; drop trigger/functions and purged_at column in a later migration if reverted.
-- Deployment Note: Safe additive migration; apply before or alongside purge-storage runs.

alter table private.api_history_bodies
  add column if not exists purged_at timestamptz;

create index if not exists api_history_bodies_unpurged_expiry
  on private.api_history_bodies (expires_at)
  where purged_at is null;

-- Queue storage_path on delete (including ON DELETE CASCADE from api_history or workspaces) unless already purged.
create function private.trash_api_history_body() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.purged_at is null and old.storage_path is not null then
    insert into private.storage_trash (path)
    values (old.storage_path)
    on conflict do nothing;
  end if;
  return null;
end $$;

create trigger api_history_bodies_trash
  after delete on private.api_history_bodies
  for each row execute function private.trash_api_history_body();

-- Sweep expired history bodies without deleting the metadata row so api_history_list/get still report "expired".
create function private.purge_expired_api_history_bodies() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer := 0;
begin
  with expired as (
    update private.api_history_bodies
       set purged_at = now()
     where purged_at is null
       and expires_at <= now()
    returning storage_path
  ), queued as (
    insert into private.storage_trash (path)
    select storage_path from expired where storage_path is not null
    on conflict do nothing
  )
  select count(*) into n from expired;

  return n;
end $$;

-- Extend public.run_retention() (called by purge-storage Edge Function as service_role) to also sweep expired
-- api_history_bodies, preserving the existing private.apply_retention() keys.
create or replace function public.run_retention() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_base jsonb;
  v_bodies integer;
begin
  v_base := private.apply_retention();
  v_bodies := private.purge_expired_api_history_bodies();
  return v_base || jsonb_build_object('history_bodies', v_bodies);
end $$;

revoke all on function private.trash_api_history_body(), private.purge_expired_api_history_bodies() from public, anon, authenticated;
revoke all on function public.run_retention() from public, anon, authenticated;
grant execute on function public.run_retention() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('bhramastra-api-history-bodies', '47 3 * * *', 'select private.purge_expired_api_history_bodies()');
  end if;
end $$;
