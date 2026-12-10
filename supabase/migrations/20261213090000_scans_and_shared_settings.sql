-- Phase 4: scan reports, and environments and page labels shared per workspace.
--
-- A scan report is a summary row here and the full report (JSON and HTML) as files in the workspace bucket.
-- Environments and page labels are the team's shared vocabulary; the theme stays on each computer.
-- Any member adds, changes or deletes them (last write wins; deletes are tombstones).
-- Run this after 20261212090000_suites_and_runs.sql.

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check
  check (kind in ('members', 'test_cases', 'rules', 'sign_in', 'workspace', 'suites', 'runs', 'retention', 'scans', 'settings'));

create table public.scan_reports (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- The scan's run id.
  id text not null check (char_length(id) between 1 and 200),
  origin text not null default '' check (char_length(origin) <= 500),
  target text not null default '' check (char_length(target) <= 2000),
  mode text not null check (mode in ('quick', 'deep')),
  status text not null default '',
  started_at timestamptz not null,
  finished_at timestamptz,
  summary jsonb not null default '{}',
  issue_count integer not null default 0,
  -- Files in the workspace bucket, under <workspace id>/scans/.
  report_path text,
  report_html_path text,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id),
  check (report_path is null or report_path like workspace_id::text || '/scans/%'),
  check (report_html_path is null or report_html_path like workspace_id::text || '/scans/%')
);

create table public.environments (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  -- An address without credentials in it.
  origin text not null check (char_length(origin) <= 500 and origin !~ '//[^/]*@'),
  entry_route text not null default '/' check (char_length(entry_route) <= 2000),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);

create table public.page_labels (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- The label in lower case, so "Checkout" and "checkout" are one label.
  id text not null check (char_length(id) between 1 and 120 and id = lower(id)),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);

create index scan_reports_changes on public.scan_reports (workspace_id, updated_at);
create index scan_reports_started on public.scan_reports (workspace_id, started_at desc) where deleted_at is null;
create index environments_changes on public.environments (workspace_id, updated_at);
create index page_labels_changes on public.page_labels (workspace_id, updated_at);

create trigger scan_reports_write before insert or update on public.scan_reports for each row execute function private.shared_row_write();
create trigger environments_write before insert or update on public.environments for each row execute function private.shared_row_write();
create trigger page_labels_write before insert or update on public.page_labels for each row execute function private.shared_row_write();

-- ---------------------------------------------------------------------------------------------------------
-- Activity log and files
-- ---------------------------------------------------------------------------------------------------------

create function private.log_shared_setting() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_what text;
begin
  if tg_table_name = 'scan_reports' then
    if tg_op = 'INSERT' and new.deleted_at is null then
      perform private.log(new.workspace_id, 'scans', 'Shared a ' || new.mode || ' scan of ' || new.origin || ' with '
        || new.issue_count || case when new.issue_count = 1 then ' issue' else ' issues' end, jsonb_build_object('scan', new.id));
    elsif tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null then
      perform private.log(new.workspace_id, 'scans', 'Deleted the scan of ' || old.origin, jsonb_build_object('scan', new.id));
    end if;
    return null;
  end if;
  -- Read through jsonb: the two tables name the column differently.
  v_what := case when tg_table_name = 'environments' then 'environment "' || (to_jsonb(new) ->> 'label') || '"'
                 else 'page label "' || (to_jsonb(new) ->> 'name') || '"' end;
  if tg_op = 'INSERT' and new.deleted_at is null then
    perform private.log(new.workspace_id, 'settings', 'Added the ' || v_what);
  elsif tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null then
    perform private.log(new.workspace_id, 'settings', 'Removed the ' || v_what);
  elsif tg_op = 'UPDATE' and old.deleted_at is not null and new.deleted_at is null then
    perform private.log(new.workspace_id, 'settings', 'Added the ' || v_what);
  end if;
  return null;
end $$;

create trigger scan_reports_log after insert or update on public.scan_reports for each row execute function private.log_shared_setting();
create trigger environments_log after insert or update on public.environments for each row execute function private.log_shared_setting();
create trigger page_labels_log after insert or update on public.page_labels for each row execute function private.log_shared_setting();

create function private.trash_scan_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    insert into private.storage_trash (path)
    select p from unnest(array[old.report_path, old.report_html_path]) p where p is not null
    on conflict do nothing;
  end if;
  return null;
end $$;
create trigger scan_reports_trash after update on public.scan_reports for each row execute function private.trash_scan_files();

-- ---------------------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------------------

alter table public.scan_reports enable row level security;
alter table public.environments enable row level security;
alter table public.page_labels enable row level security;
revoke all on public.scan_reports, public.environments, public.page_labels from anon, authenticated;

create policy scan_reports_read on public.scan_reports for select to authenticated using (private.my_role(workspace_id) is not null);
create policy scan_reports_add on public.scan_reports for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy scan_reports_change on public.scan_reports for update to authenticated
  using (created_by = auth.uid() and private.my_role(workspace_id) is not null or private.my_role(workspace_id) in ('owner', 'admin'))
  with check (private.my_role(workspace_id) is not null);

create policy environments_read on public.environments for select to authenticated using (private.my_role(workspace_id) is not null);
create policy environments_add on public.environments for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy environments_change on public.environments for update to authenticated
  using (private.my_role(workspace_id) is not null) with check (private.my_role(workspace_id) is not null);

create policy page_labels_read on public.page_labels for select to authenticated using (private.my_role(workspace_id) is not null);
create policy page_labels_add on public.page_labels for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy page_labels_change on public.page_labels for update to authenticated
  using (private.my_role(workspace_id) is not null) with check (private.my_role(workspace_id) is not null);

grant select, insert, update on public.scan_reports, public.environments, public.page_labels to authenticated;

revoke all on function private.log_shared_setting(), private.trash_scan_files() from public;

-- ---------------------------------------------------------------------------------------------------------
-- Retention: scan reports follow keep_run_days, like regression runs
-- ---------------------------------------------------------------------------------------------------------

create or replace function private.apply_retention() returns jsonb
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
      update public.scan_reports set deleted_at = now(), summary = '{}'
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
  delete from public.scan_reports where deleted_at < now() - interval '90 days';
  delete from public.environments where deleted_at < now() - interval '90 days';
  delete from public.page_labels where deleted_at < now() - interval '90 days';
  return jsonb_build_object('runs', runs, 'recordings', recordings, 'log_entries', logs);
end $$;
revoke all on function private.apply_retention() from public;
