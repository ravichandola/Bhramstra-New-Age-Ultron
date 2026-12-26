-- Read-only. Run on a project BEFORE applying supabase/migrations/20270118090000_storage_path_guard.sql, and keep the
-- output: the migration clears these paths, and they are the only record of who stored them.
--
-- Lists every stored file path that the migration's check refuses: a path outside its workspace's folder, with a
-- character other than letters, digits, `.`, `_`, `-` and `/` (tabs and line breaks included), or with an empty,
-- `.` or `..` segment. Soft-deleted rows are included. Any row here is a possible read of another workspace's files
-- through the ci-suites Edge Function: check public.ci_tokens.last_used_at for that workspace and tell its owner.
--
-- The check is written out here because private.is_workspace_file does not exist until the migration runs.

with paths as (
  select 'test_cases.recording_path' as column_name, 'test-cases' as folder, workspace_id, id, recording_path as path,
         created_by, author_id as written_by, updated_at, deleted_at
    from public.test_cases
  union all
  select 'test_cases.published_snapshot.recording_path', 'test-cases', workspace_id, id, published_snapshot ->> 'recording_path',
         created_by, author_id, updated_at, deleted_at
    from public.test_cases
  union all
  select 'reusable_blocks.recording_path', 'blocks', workspace_id, id, recording_path,
         created_by, updated_by, updated_at, deleted_at
    from public.reusable_blocks
  union all
  select 'scan_reports.report_path', 'scans', workspace_id, id, report_path,
         created_by, updated_by, updated_at, deleted_at
    from public.scan_reports
  union all
  select 'scan_reports.report_html_path', 'scans', workspace_id, id, report_html_path,
         created_by, updated_by, updated_at, deleted_at
    from public.scan_reports
)
select column_name, workspace_id, id, path, created_by, written_by, updated_at, deleted_at
  from paths
 where path is not null
   and not (
     left(path, length(workspace_id::text || '/' || folder || '/')) = workspace_id::text || '/' || folder || '/'
     and path ~ '^[A-Za-z0-9._/-]+$'
     and not exists (select 1 from unnest(string_to_array(path, '/')) as part where part in ('', '.', '..'))
   )
 order by workspace_id, column_name, id;
