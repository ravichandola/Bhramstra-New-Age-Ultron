-- Migration: 20270118090000_storage_path_guard.sql
-- Purpose: Refuse a stored file path that leaves its workspace's folder. The old checks compared only the start of
--   the path with `like`, so `<A>/test-cases/../../<B>/test-cases/x.json` passed, and the ci-suites Edge Function,
--   which reads these paths with the service role, reached workspace B's files once the URL was normalised.
--   Covers test_cases.recording_path (also inside published_snapshot), reusable_blocks.recording_path and
--   scan_reports.report_path / report_html_path.
-- Existing data: any path that fails the new check was tampered with (every client builds paths from safe
--   characters only). It is set to null here, with the triggers that would restore it, queue it for removal or log
--   it switched off for that one update. Nothing else is rewritten. The constraints are then validated: a NOT VALID
--   constraint would still be checked on every later update of such a row, and retention updates these rows.
-- Deployment Note: Before applying, run the read-only forensic query from the pull request and keep its output:
--   this migration clears the evidence. Then redeploy ci-suites.
-- Rollback / Recovery: Forward-fix only. A later migration can drop the four constraints and the function; the
--   cleared paths were invalid and are not restored.

-- No bad row may arrive between the clean-up and the constraints.
lock table public.test_cases, public.reusable_blocks, public.scan_reports in share row exclusive mode;

-- ---------------------------------------------------------------------------------------------------------
-- 1. The check, the same as isWorkspaceFile in supabase/functions/_shared/storagePath.ts
-- ---------------------------------------------------------------------------------------------------------

-- True when p_path names a file under `<p_workspace>/<p_folder>/`. Refuses anything a URL parser could rewrite
-- (dot segments, empty segments, backslashes, percent escapes, ? and #). `left()` instead of `like`, so `_` and `%`
-- in the prefix are not wildcards.
create function private.is_workspace_file(p_path text, p_workspace uuid, p_folder text) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select left(p_path, length(p_workspace::text || '/' || p_folder || '/')) = p_workspace::text || '/' || p_folder || '/'
    and p_path !~ '[\\%?#]'
    and not exists (select 1 from unnest(string_to_array(p_path, '/')) as part where part in ('', '.', '..'))
$$;

-- A CHECK runs as the person writing the row, and blocks and scan reports are written by signed-in members directly.
revoke all on function private.is_workspace_file(text, uuid, text) from public, anon;
grant execute on function private.is_workspace_file(text, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Clear paths that leave their workspace
-- ---------------------------------------------------------------------------------------------------------

-- keep_published would put the old path back, the trash triggers would queue another workspace's file for removal,
-- and the log triggers would record a change nobody made. The touch and write triggers stay on, so updated_at moves
-- and every computer pulls the cleared row.
alter table public.test_cases disable trigger test_cases_published;
alter table public.test_cases disable trigger test_cases_trash;
alter table public.reusable_blocks disable trigger reusable_blocks_trash;
alter table public.reusable_blocks disable trigger reusable_blocks_log;
alter table public.scan_reports disable trigger scan_reports_trash;
alter table public.scan_reports disable trigger scan_reports_log;

update public.test_cases set recording_path = null
  where recording_path is not null and not private.is_workspace_file(recording_path, workspace_id, 'test-cases');

update public.test_cases set published_snapshot = jsonb_set(published_snapshot, '{recording_path}', 'null'::jsonb)
  where published_snapshot ->> 'recording_path' is not null
    and not private.is_workspace_file(published_snapshot ->> 'recording_path', workspace_id, 'test-cases');

update public.reusable_blocks set recording_path = null
  where recording_path is not null and not private.is_workspace_file(recording_path, workspace_id, 'blocks');

update public.scan_reports set
    report_path = case when private.is_workspace_file(report_path, workspace_id, 'scans') then report_path end,
    report_html_path = case when private.is_workspace_file(report_html_path, workspace_id, 'scans') then report_html_path end
  where (report_path is not null and not private.is_workspace_file(report_path, workspace_id, 'scans'))
     or (report_html_path is not null and not private.is_workspace_file(report_html_path, workspace_id, 'scans'));

alter table public.test_cases enable trigger test_cases_published;
alter table public.test_cases enable trigger test_cases_trash;
alter table public.reusable_blocks enable trigger reusable_blocks_trash;
alter table public.reusable_blocks enable trigger reusable_blocks_log;
alter table public.scan_reports enable trigger scan_reports_trash;
alter table public.scan_reports enable trigger scan_reports_log;

-- ---------------------------------------------------------------------------------------------------------
-- 3. The constraints (the older `like` checks stay; they are covered by these)
-- ---------------------------------------------------------------------------------------------------------

alter table public.test_cases add constraint test_cases_recording_path_in_workspace
  check (recording_path is null or private.is_workspace_file(recording_path, workspace_id, 'test-cases'));
alter table public.reusable_blocks add constraint reusable_blocks_recording_path_in_workspace
  check (recording_path is null or private.is_workspace_file(recording_path, workspace_id, 'blocks'));
alter table public.scan_reports add constraint scan_reports_report_path_in_workspace
  check (report_path is null or private.is_workspace_file(report_path, workspace_id, 'scans'));
alter table public.scan_reports add constraint scan_reports_report_html_path_in_workspace
  check (report_html_path is null or private.is_workspace_file(report_html_path, workspace_id, 'scans'));
