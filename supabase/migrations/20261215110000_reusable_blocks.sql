-- Reusable blocks: a part of a journey recorded once ("Sign in", "Add to cart") that test cases reference with
-- one step ({"blockId": ...} in test_cases.steps). Changing a block changes every test case that uses it.
--
-- Any member may add one. Reviewers, admins and owners may change any; a tester only their own, and only while no
-- authorized test case runs it, so what was approved cannot change without a reviewer. A delete is a tombstone
-- (deleted_at) so every computer learns of it, and the trigger shared_row_write() fills in who and when.
-- Two rules are the database's own: the recording travels inline up to 256 KB (as submit_test_case allows) or as a
-- file under <workspace>/blocks/, and a block a shared test case still uses cannot be deleted.
-- Activity is logged under the existing 'test_cases' kind, so the activity_log check is not redefined here.
-- Run this after 20261214090000_team_metrics_and_ci.sql.

create table public.reusable_blocks (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- Reviewed steps, redacted on the computer like a submitted test case's.
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) <= 500),
  -- The actions and checkpoints the steps replay: inline when small, else a file in the workspace bucket.
  recording jsonb check (recording is null or (jsonb_typeof(recording) = 'object' and octet_length(recording::text) <= 262144)),
  recording_path text,
  -- The block's edit time on the computer that wrote it (ms), so that computer keeps its unredacted copy.
  revision bigint not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id),
  check (recording_path is null or recording_path like workspace_id::text || '/blocks/%')
);

create index reusable_blocks_changes on public.reusable_blocks (workspace_id, updated_at);

create trigger reusable_blocks_write before insert or update on public.reusable_blocks
  for each row execute function private.shared_row_write();

-- ---------------------------------------------------------------------------------------------------------
-- A block in use stays
-- ---------------------------------------------------------------------------------------------------------

create function private.block_in_use() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_title text;
begin
  if new.deleted_at is not null and old.deleted_at is null then
    select c.title into v_title from public.test_cases c
      where c.workspace_id = new.workspace_id and c.deleted_at is null
        and c.steps @> jsonb_build_array(jsonb_build_object('blockId', new.id))
      limit 1;
    if found then
      raise exception 'The block "%" is used by the shared test case "%". Remove it from the test cases that use it first.', old.name, v_title
        using errcode = '23503';
    end if;
  end if;
  return new;
end $$;

create trigger reusable_blocks_in_use before update on public.reusable_blocks
  for each row execute function private.block_in_use();

-- ---------------------------------------------------------------------------------------------------------
-- Activity log and files
-- ---------------------------------------------------------------------------------------------------------

create function private.log_block() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.deleted_at is null then
    perform private.log(new.workspace_id, 'test_cases', 'Shared the block "' || new.name || '"', jsonb_build_object('block', new.id));
  elsif tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null then
    perform private.log(new.workspace_id, 'test_cases', 'Deleted the block "' || old.name || '"', jsonb_build_object('block', new.id));
  elsif tg_op = 'UPDATE' and new.deleted_at is null
        and (new.steps is distinct from old.steps or new.recording is distinct from old.recording
             or new.recording_path is distinct from old.recording_path) then
    -- Every test case that uses the block now runs the new steps: worth a line in the log.
    perform private.log(new.workspace_id, 'test_cases', 'Changed the steps of the block "' || new.name || '"', jsonb_build_object('block', new.id));
  end if;
  return null;
end $$;

create trigger reusable_blocks_log after insert or update on public.reusable_blocks
  for each row execute function private.log_block();

create function private.trash_block_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.recording_path is not null and (new.recording_path is distinct from old.recording_path
      or (new.deleted_at is not null and old.deleted_at is null)) then
    insert into private.storage_trash (path) values (old.recording_path) on conflict do nothing;
  end if;
  return null;
end $$;

create trigger reusable_blocks_trash after update on public.reusable_blocks
  for each row execute function private.trash_block_files();

-- ---------------------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------------------

-- Definer, so the policy can ask without depending on what the caller may read.
create function private.block_authorized(p_workspace uuid, p_block text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.test_cases c
    where c.workspace_id = p_workspace and c.deleted_at is null and c.status = 'approved'
      and c.steps @> jsonb_build_array(jsonb_build_object('blockId', p_block)));
$$;
revoke all on function private.block_authorized(uuid, text) from public;
grant execute on function private.block_authorized(uuid, text) to authenticated;

alter table public.reusable_blocks enable row level security;
revoke all on public.reusable_blocks from anon, authenticated;

create policy reusable_blocks_read on public.reusable_blocks for select to authenticated
  using (private.my_role(workspace_id) is not null);
create policy reusable_blocks_add on public.reusable_blocks for insert to authenticated
  with check (private.my_role(workspace_id) is not null);
create policy reusable_blocks_change on public.reusable_blocks for update to authenticated
  using (private.my_role(workspace_id) in ('owner', 'admin', 'reviewer')
    or (private.my_role(workspace_id) is not null and created_by = (select auth.uid()) and not private.block_authorized(workspace_id, id)))
  with check (private.my_role(workspace_id) is not null);

grant select, insert, update on public.reusable_blocks to authenticated;

revoke all on function private.block_in_use(), private.log_block(), private.trash_block_files() from public;

-- ---------------------------------------------------------------------------------------------------------
-- Tombstones are kept 90 days, as for the other shared records. A separate job, so this migration does not
-- replace private.apply_retention() (other migrations may extend it).
-- ---------------------------------------------------------------------------------------------------------

create function private.purge_block_tombstones() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  delete from public.reusable_blocks where deleted_at < now() - interval '90 days';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function private.purge_block_tombstones() from public;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('bhramastra-block-tombstones', '27 3 * * *', 'select private.purge_block_tombstones()');
  end if;
end $$;

-- Live updates while the panel is open: a teammate's change to a block reaches every computer.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.reusable_blocks;
  end if;
end $$;
