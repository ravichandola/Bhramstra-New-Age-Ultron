-- Phase 3: automation suites, manual suites and runs, regression runs, and data retention.
--
-- These are plain shared records: any member may add or change them (last write wins), and a delete is a
-- tombstone (deleted_at) so every computer learns of it. A trigger fills in who and when, so those columns
-- cannot be forged. Runs can be changed only by the person who ran them, an admin or the owner.
-- The workspace rules keep_run_days, keep_recording_days and keep_log_days take effect through
-- private.apply_retention(), scheduled daily with pg_cron when the extension is installed.
-- Run this after 20261211090000_test_case_review.sql.

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check
  check (kind in ('members', 'test_cases', 'rules', 'sign_in', 'workspace', 'suites', 'runs', 'retention'));

-- ---------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------

create table public.suites (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  name text not null default '' check (char_length(name) <= 200),
  base_url text not null default '' check (char_length(base_url) <= 2000),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  -- How to sign in (never credentials). Saved login state stays in the companion on each computer.
  login jsonb,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);

create table public.manual_suites (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  name text not null default '' check (char_length(name) <= 200),
  test_case_ids jsonb not null default '[]' check (jsonb_typeof(test_case_ids) = 'array'),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);

create table public.manual_runs (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  suite_id text not null,
  suite_name text not null default '',
  -- The signed-in person who ran it, set by the database.
  tester_id uuid references auth.users (id) on delete set null,
  tester_name text,
  started_at timestamptz not null,
  finished_at timestamptz,
  results jsonb not null default '[]' check (jsonb_typeof(results) = 'array'),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);

create table public.regression_runs (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  suite_id text not null,
  started_at timestamptz not null,
  duration_ms integer not null default 0,
  base_url text not null default '',
  outcome text not null check (outcome in ('completed', 'stopped', 'error')),
  summary jsonb not null default '{}',
  -- Redacted results. Screenshot artifacts carry `remotePath` in the workspace bucket; traces and videos stay local.
  results jsonb not null default '[]' check (jsonb_typeof(results) = 'array'),
  error_message text,
  screenshot_paths jsonb not null default '[]' check (jsonb_typeof(screenshot_paths) = 'array'),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);

create index suites_changes on public.suites (workspace_id, updated_at);
create index manual_suites_changes on public.manual_suites (workspace_id, updated_at);
create index manual_runs_changes on public.manual_runs (workspace_id, updated_at);
create index regression_runs_changes on public.regression_runs (workspace_id, updated_at);
create index regression_runs_started on public.regression_runs (workspace_id, started_at desc) where deleted_at is null;

-- Files to remove from Storage. SQL cannot delete Storage files, so the purge-storage Edge Function empties this.
create table private.storage_trash (
  path text primary key,
  queued_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------------------------
-- Who and when are set by the database
-- ---------------------------------------------------------------------------------------------------------

create function private.shared_row_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    if new.workspace_id is distinct from old.workspace_id or new.id is distinct from old.id then
      raise exception 'A shared record cannot move to another workspace.' using errcode = '42501';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;

create function private.manual_run_tester() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.tester_id := auth.uid();
  else
    new.tester_id := old.tester_id;
  end if;
  new.tester_name := private.name_of(new.tester_id);
  return new;
end $$;

create trigger suites_write before insert or update on public.suites for each row execute function private.shared_row_write();
create trigger manual_suites_write before insert or update on public.manual_suites for each row execute function private.shared_row_write();
create trigger manual_runs_write before insert or update on public.manual_runs for each row execute function private.shared_row_write();
create trigger manual_runs_tester before insert or update on public.manual_runs for each row execute function private.manual_run_tester();
create trigger regression_runs_write before insert or update on public.regression_runs for each row execute function private.shared_row_write();

-- ---------------------------------------------------------------------------------------------------------
-- Activity log
-- ---------------------------------------------------------------------------------------------------------

create function private.log_suite() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  what text := case when tg_table_name = 'suites' then 'automation suite' else 'manual suite' end;
begin
  if tg_op = 'INSERT' and new.deleted_at is null then
    perform private.log(new.workspace_id, 'suites', 'Shared the ' || what || ' "' || new.name || '"', jsonb_build_object('suite', new.id));
  elsif tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null then
    perform private.log(new.workspace_id, 'suites', 'Deleted the ' || what || ' "' || old.name || '"', jsonb_build_object('suite', new.id));
  end if;
  return null;
end $$;

create function private.log_run() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  if tg_table_name = 'regression_runs' and tg_op = 'INSERT' and new.deleted_at is null then
    select name into v_name from public.suites where workspace_id = new.workspace_id and id = new.suite_id;
    perform private.log(new.workspace_id, 'runs',
      'Ran ' || coalesce('"' || v_name || '"', 'a suite') || ': ' || coalesce(new.summary ->> 'passed', '0') || ' passed, '
        || coalesce(new.summary ->> 'failed', '0') || ' failed',
      jsonb_build_object('run', new.id, 'outcome', new.outcome));
  elsif tg_table_name = 'manual_runs' and new.finished_at is not null and new.deleted_at is null
        and (tg_op = 'INSERT' or old.finished_at is null) then
    perform private.log(new.workspace_id, 'runs', 'Finished a manual run of "' || new.suite_name || '"', jsonb_build_object('run', new.id));
  end if;
  return null;
end $$;

create trigger suites_log after insert or update on public.suites for each row execute function private.log_suite();
create trigger manual_suites_log after insert or update on public.manual_suites for each row execute function private.log_suite();
create trigger regression_runs_log after insert on public.regression_runs for each row execute function private.log_run();
create trigger manual_runs_log after insert or update on public.manual_runs for each row execute function private.log_run();

-- A deleted test case or run leaves its files to be removed from Storage.
create function private.trash_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'test_cases' then
    if old.recording_path is not null and new.recording_path is distinct from old.recording_path or
       (new.deleted_at is not null and old.deleted_at is null and old.recording_path is not null) then
      insert into private.storage_trash (path) values (old.recording_path) on conflict do nothing;
    end if;
  elsif new.deleted_at is not null and old.deleted_at is null then
    insert into private.storage_trash (path) select jsonb_array_elements_text(old.screenshot_paths) on conflict do nothing;
  end if;
  return null;
end $$;

create trigger test_cases_trash after update on public.test_cases for each row execute function private.trash_files();
create trigger regression_runs_trash after update on public.regression_runs for each row execute function private.trash_files();

-- ---------------------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------------------

alter table public.suites enable row level security;
alter table public.manual_suites enable row level security;
alter table public.manual_runs enable row level security;
alter table public.regression_runs enable row level security;
alter table private.storage_trash enable row level security;
revoke all on public.suites, public.manual_suites, public.manual_runs, public.regression_runs from anon, authenticated;
revoke all on private.storage_trash from public, anon, authenticated;

create policy suites_read on public.suites for select to authenticated using (private.my_role(workspace_id) is not null);
create policy suites_add on public.suites for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy suites_change on public.suites for update to authenticated
  using (private.my_role(workspace_id) is not null) with check (private.my_role(workspace_id) is not null);

create policy manual_suites_read on public.manual_suites for select to authenticated using (private.my_role(workspace_id) is not null);
create policy manual_suites_add on public.manual_suites for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy manual_suites_change on public.manual_suites for update to authenticated
  using (private.my_role(workspace_id) is not null) with check (private.my_role(workspace_id) is not null);

create policy manual_runs_read on public.manual_runs for select to authenticated using (private.my_role(workspace_id) is not null);
create policy manual_runs_add on public.manual_runs for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy manual_runs_change on public.manual_runs for update to authenticated
  using (tester_id = auth.uid() and private.my_role(workspace_id) is not null or private.my_role(workspace_id) in ('owner', 'admin'))
  with check (private.my_role(workspace_id) is not null);

create policy regression_runs_read on public.regression_runs for select to authenticated using (private.my_role(workspace_id) is not null);
create policy regression_runs_add on public.regression_runs for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy regression_runs_change on public.regression_runs for update to authenticated
  using (created_by = auth.uid() and private.my_role(workspace_id) is not null or private.my_role(workspace_id) in ('owner', 'admin'))
  with check (private.my_role(workspace_id) is not null);

grant select, insert, update on public.suites, public.manual_suites, public.manual_runs, public.regression_runs to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Retention: the workspace rules take effect. 0 days means keep forever.
-- ---------------------------------------------------------------------------------------------------------

create function private.apply_retention() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.workspace_settings;
  n integer;
  runs integer := 0;
  recordings integer := 0;
  logs integer := 0;
begin
  for s in select * from public.workspace_settings loop
    if s.keep_run_days > 0 then
      update public.regression_runs set deleted_at = now(), results = '[]', summary = '{}', error_message = null
        where workspace_id = s.workspace_id and deleted_at is null and started_at < now() - make_interval(days => s.keep_run_days);
      get diagnostics n = row_count;
      runs := runs + n;
      update public.manual_runs set deleted_at = now(), results = '[]'
        where workspace_id = s.workspace_id and deleted_at is null and started_at < now() - make_interval(days => s.keep_run_days);
      get diagnostics n = row_count;
      runs := runs + n;
    end if;
    -- Authorized test cases keep their recording: regression runs replay it.
    if s.keep_recording_days > 0 then
      update public.test_cases set recording = null, recording_path = null
        where workspace_id = s.workspace_id and status <> 'approved' and (recording is not null or recording_path is not null)
          and coalesce(decided_at, submitted_at, updated_at) < now() - make_interval(days => s.keep_recording_days);
      get diagnostics n = row_count;
      recordings := recordings + n;
    end if;
    if s.keep_log_days > 0 then
      delete from public.activity_log
        where workspace_id = s.workspace_id and created_at < now() - make_interval(days => s.keep_log_days);
      get diagnostics n = row_count;
      logs := logs + n;
    end if;
  end loop;
  -- Tombstones are kept 90 days, long enough for a computer that was offline to learn of the delete.
  delete from public.suites where deleted_at < now() - interval '90 days';
  delete from public.manual_suites where deleted_at < now() - interval '90 days';
  delete from public.manual_runs where deleted_at < now() - interval '90 days';
  delete from public.regression_runs where deleted_at < now() - interval '90 days';
  delete from public.test_cases where deleted_at < now() - interval '90 days';
  return jsonb_build_object('runs', runs, 'recordings', recordings, 'log_entries', logs);
end $$;

-- For the purge-storage Edge Function (service role only): run retention, then hand over files to remove.
create function public.run_retention() returns jsonb
language sql security definer set search_path = '' as $$
  select private.apply_retention()
$$;

create function public.take_storage_trash(p_limit integer default 500) returns setof text
language sql security definer set search_path = '' as $$
  delete from private.storage_trash where path in (
    select path from private.storage_trash order by queued_at limit greatest(1, least(coalesce(p_limit, 500), 1000))
  ) returning path
$$;

revoke all on function private.apply_retention(), private.shared_row_write(), private.manual_run_tester(),
  private.log_suite(), private.log_run(), private.trash_files() from public;
revoke all on function public.run_retention(), public.take_storage_trash(integer) from public, anon, authenticated;
grant execute on function public.run_retention(), public.take_storage_trash(integer) to service_role;

-- Daily at 03:17 UTC, when pg_cron is installed (Database → Extensions). Without it, the Edge Function runs it.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('bhramastra-retention', '17 3 * * *', 'select private.apply_retention()');
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Live updates for runs while the panel is open
-- ---------------------------------------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.regression_runs, public.manual_runs;
  end if;
end $$;
