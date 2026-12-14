-- TCM-04 & TCM-05: Revision snapshots, server validation on submit, and atomic revision approval.
-- Run this after 20261216090000_test_case_drafts.sql.

alter table public.test_cases
  add column if not exists published_snapshot jsonb;

-- Build the immutable published snapshot from a test_cases row, resolving referenced reusable_blocks versions.
create or replace function private.build_published_snapshot(p_case public.test_cases)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_block_versions jsonb := '{}'::jsonb;
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'reusable_blocks') then
    select coalesce(jsonb_object_agg(b.id, jsonb_build_object('updated_at', b.updated_at, 'name', b.name)), '{}'::jsonb)
    into v_block_versions
    from public.reusable_blocks b
    where b.workspace_id = p_case.workspace_id
      and b.deleted_at is null
      and b.id in (
        select s ->> 'blockId'
        from jsonb_array_elements(p_case.steps) s
        where s ? 'blockId' and (s ->> 'blockId') is not null
      );
  end if;

  return jsonb_build_object(
    'revision', p_case.revision,
    'title', p_case.title,
    'objective', p_case.objective,
    'preconditions', p_case.preconditions,
    'steps', p_case.steps,
    'data_sets', p_case.data_sets,
    'recording', p_case.recording,
    'recording_path', p_case.recording_path,
    'author_id', p_case.author_id,
    'author_name', p_case.author_name,
    'reviewer_id', p_case.reviewer_id,
    'reviewer_name', p_case.reviewer_name,
    'decided_at', p_case.decided_at,
    'block_versions', v_block_versions
  );
end $$;

revoke all on function private.build_published_snapshot(public.test_cases) from public;

-- Server-side invariant checks for submitting a test case for review (TCM-04).
create or replace function private.validate_case_for_submit(p_title text, p_steps jsonb)
returns void
language plpgsql immutable as $$
declare
  v_included integer := 0;
  v_step jsonb;
  v_assertion text;
  v_val text;
begin
  if btrim(coalesce(p_title, '')) = '' then
    raise exception 'Write a summary of what is being tested before submitting.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) = 0 then
    raise exception 'Keep at least one step before submitting.' using errcode = '22023';
  end if;

  for v_step in select * from jsonb_array_elements(p_steps) loop
    if coalesce((v_step ->> 'included')::boolean, true) then
      v_included := v_included + 1;
      if btrim(coalesce(v_step ->> 'expected', '')) = '' and (v_step ->> 'assertion') is null then
        raise exception 'Every included step needs an expected result or automated check.' using errcode = '22023';
      end if;
      v_assertion := v_step ->> 'assertion';
      if v_assertion is not null then
        if v_assertion not in ('visible', 'hidden', 'enabled', 'text_equals', 'text_contains', 'url_matches', 'count') then
          raise exception 'Unsupported assertion kind: %.', v_assertion using errcode = '22023';
        end if;
        if v_assertion in ('text_equals', 'text_contains', 'url_matches', 'count') then
          v_val := btrim(coalesce(v_step ->> 'assertValue', ''));
          if v_val = '' then
            raise exception 'Automated check "%" needs an expected value.', v_assertion using errcode = '22023';
          end if;
          if v_assertion = 'count' and v_val !~ '^\d+$' then
            raise exception 'Item count check must be a non-negative whole number.' using errcode = '22023';
          end if;
        end if;
      end if;
    end if;
  end loop;

  if v_included = 0 then
    raise exception 'Include at least one step before submitting for review.' using errcode = '22023';
  end if;
end $$;

revoke all on function private.validate_case_for_submit(text, jsonb) from public;

-- Start a new draft revision from an approved test case while keeping published_snapshot runnable (TCM-05).
create or replace function public.edit_approved_test_case(p_workspace uuid, p_id text)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  tc public.test_cases;
  v_snapshot jsonb;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    raise exception 'This test case was deleted or is not shared in this workspace.' using errcode = 'P0002';
  end if;
  if tc.status <> 'approved' then
    raise exception 'Only an approved test case can start a new revision this way.' using errcode = '22023';
  end if;

  v_snapshot := coalesce(tc.published_snapshot, private.build_published_snapshot(tc));

  update public.test_cases set
    status = 'draft',
    published_snapshot = v_snapshot,
    revision = tc.revision + 1,
    approvals = '[]',
    review_comment = null,
    author_id = auth.uid(),
    author_name = private.name_of(auth.uid())
  where workspace_id = p_workspace and id = p_id
  returning * into tc;

  perform private.log(p_workspace, 'test_cases', 'Started new draft revision for ' || private.quoted(tc.title),
    jsonb_build_object('test_case', tc.id, 'revision', tc.revision));
  return tc;
end $$;

-- Submit an existing workspace draft for review from the web editor (TCM-04 & TCM-05).
create or replace function public.submit_web_test_case(p_workspace uuid, p_id text, p_expected_revision integer)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  s public.workspace_settings;
  tc public.test_cases;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select * into s from public.workspace_settings where workspace_id = p_workspace;
  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    raise exception 'This test case was deleted or is not shared in this workspace.' using errcode = 'P0002';
  end if;
  if tc.status <> 'draft' then
    raise exception 'Only a draft can be submitted for review.' using errcode = '22023';
  end if;
  if p_expected_revision is null or tc.revision <> p_expected_revision then
    raise exception 'This draft was updated by someone else. Reload before submitting.' using errcode = '40001';
  end if;

  perform private.validate_case_for_submit(tc.title, tc.steps);

  update public.test_cases set
    status = case when s.approvals_required = 0 then 'approved' else 'submitted' end,
    round = tc.round + 1,
    revision = tc.revision + 1,
    approvals_needed = greatest(s.approvals_required, 1),
    approvals = '[]',
    reviewer_id = null,
    reviewer_name = null,
    review_comment = null,
    submitted_at = now(),
    decided_at = case when s.approvals_required = 0 then now() else tc.decided_at end,
    author_id = auth.uid(),
    author_name = private.name_of(auth.uid())
  where workspace_id = p_workspace and id = p_id
  returning * into tc;

  if tc.status = 'approved' then
    update public.test_cases set published_snapshot = private.build_published_snapshot(tc)
      where workspace_id = p_workspace and id = p_id returning * into tc;
  end if;

  perform private.review_step(tc, 'submitted');
  perform private.log(p_workspace, 'test_cases', 'Submitted ' || private.quoted(tc.title) || ' for review',
    jsonb_build_object('test_case', tc.id, 'round', tc.round, 'revision', tc.revision));
  return tc;
end $$;

-- Update review_test_case to support optional p_expected_revision (stale approval check) and atomic published_snapshot promotion.
-- The four-argument version must go first: with both, a call without p_expected_revision is ambiguous.
drop function if exists public.review_test_case(uuid, text, text, text);
create or replace function public.review_test_case(
  p_workspace uuid,
  p_id text,
  p_decision text,
  p_comment text default null,
  p_expected_revision integer default null
)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  s public.workspace_settings;
  tc public.test_cases;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_needed integer;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if my = 'tester' then
    raise exception 'Only reviewers, admins and the owner can review test cases. Ask an admin to change your role.'
      using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'send_back') then
    raise exception 'Choose approve, reject or send back.' using errcode = '22023';
  end if;
  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    raise exception 'This test case was deleted or is not shared in this workspace.' using errcode = 'P0002';
  end if;
  if tc.status <> 'submitted' then
    raise exception 'This test case is no longer waiting for review: it was %.', private.status_words(tc.status)
      using errcode = '22023';
  end if;
  if p_expected_revision is not null and tc.revision <> p_expected_revision then
    raise exception 'This test case was updated since you opened it. Reload before reviewing.'
      using errcode = '40001';
  end if;
  select * into s from public.workspace_settings where workspace_id = p_workspace;

  if p_decision = 'approve' then
    if tc.author_id = auth.uid() and not s.allow_self_approval then
      raise exception 'You submitted this test case, so someone else must authorize it.' using errcode = '42501';
    end if;
    if exists (select 1 from jsonb_array_elements(tc.approvals) a where a ->> 'user_id' = auth.uid()::text) then
      raise exception 'You already authorized this test case. It needs another reviewer.' using errcode = '22023';
    end if;
    v_needed := greatest(s.approvals_required, 1);
    update public.test_cases set
      approvals = approvals || jsonb_build_array(jsonb_build_object(
        'user_id', auth.uid(), 'name', private.name_of(auth.uid()), 'at', now())),
      approvals_needed = v_needed,
      review_comment = coalesce(v_comment, review_comment),
      revision = tc.revision + 1
    where workspace_id = p_workspace and id = p_id
    returning * into tc;
    if jsonb_array_length(tc.approvals) >= v_needed then
      update public.test_cases set
        status = 'approved',
        reviewer_id = auth.uid(),
        reviewer_name = (select string_agg(a ->> 'name', ' and ') from jsonb_array_elements(tc.approvals) a),
        decided_at = now()
      where workspace_id = p_workspace and id = p_id
      returning * into tc;
      update public.test_cases set
        published_snapshot = private.build_published_snapshot(tc)
      where workspace_id = p_workspace and id = p_id
      returning * into tc;
      perform private.log(p_workspace, 'test_cases', 'Authorized ' || private.quoted(tc.title), jsonb_build_object('test_case', tc.id));
    else
      perform private.log(p_workspace, 'test_cases', 'Gave the first of ' || v_needed || ' approvals to ' || private.quoted(tc.title),
        jsonb_build_object('test_case', tc.id));
    end if;
    perform private.review_step(tc, 'approved', v_comment);
    return tc;
  end if;

  if v_comment is null then
    raise exception 'Say what needs fixing, so the author knows what to change.' using errcode = '22023';
  end if;
  -- Rejecting or sending back preserves published_snapshot so suites keep running the prior approved revision.
  update public.test_cases set
    status = case when p_decision = 'reject' then 'rejected' else 'draft' end,
    reviewer_id = auth.uid(), reviewer_name = private.name_of(auth.uid()), review_comment = v_comment,
    decided_at = now(), approvals = '[]', revision = tc.revision + 1
  where workspace_id = p_workspace and id = p_id
  returning * into tc;
  perform private.review_step(tc, case when p_decision = 'reject' then 'rejected' else 'sent_back' end, v_comment);
  perform private.log(p_workspace, 'test_cases',
    case when p_decision = 'reject' then 'Rejected ' else 'Sent back ' end || private.quoted(tc.title),
    jsonb_build_object('test_case', tc.id, 'comment', v_comment));
  return tc;
end $$;

-- Keep the snapshot honest whichever function changes the row.
create or replace function private.keep_published() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'approved' and old.status <> 'approved' and new.published_snapshot is not distinct from old.published_snapshot then
    -- Approved without a new snapshot (submit_test_case when no review is needed): the old one is out of date.
    new.published_snapshot := null;
  elsif new.published_snapshot is not null and new.deleted_at is null
      and new.recording is null and new.recording_path is null then
    -- Retention must not take the recording of a case that still has an approved revision.
    new.recording := old.recording;
    new.recording_path := old.recording_path;
  end if;
  return new;
end $$;
create or replace trigger test_cases_published before update on public.test_cases for each row execute function private.keep_published();
revoke all on function private.keep_published() from public;

-- Same as before, but a file the approved snapshot points at stays until that snapshot is replaced or deleted.
create or replace function private.trash_files() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'test_cases' then
    if old.recording_path is not null
       and ((new.deleted_at is not null and old.deleted_at is null)
            or (new.recording_path is distinct from old.recording_path
                and old.recording_path is distinct from new.published_snapshot ->> 'recording_path')) then
      insert into private.storage_trash (path) values (old.recording_path) on conflict do nothing;
    end if;
    if old.published_snapshot ->> 'recording_path' is not null
       and old.published_snapshot ->> 'recording_path' is distinct from new.published_snapshot ->> 'recording_path'
       and old.published_snapshot ->> 'recording_path' is distinct from new.recording_path then
      insert into private.storage_trash (path) values (old.published_snapshot ->> 'recording_path') on conflict do nothing;
    end if;
  elsif new.deleted_at is not null and old.deleted_at is null then
    insert into private.storage_trash (path) select jsonb_array_elements_text(old.screenshot_paths) on conflict do nothing;
  end if;
  return null;
end $$;

-- Same as before; the tombstone also drops the approved snapshot, which holds the steps and test data.
create or replace function public.delete_test_case(p_workspace uuid, p_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  tc public.test_cases;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    return;
  end if;
  if tc.author_id is distinct from auth.uid() and my not in ('owner', 'admin') then
    raise exception 'Only the person who submitted this test case, an admin or the owner can delete it.' using errcode = '42501';
  end if;
  update public.test_cases set deleted_at = now(), steps = '[]', data_sets = '[]', objective = '', preconditions = '',
    recording = null, approvals = '[]', published_snapshot = null
    where workspace_id = p_workspace and id = p_id returning * into tc;
  perform private.review_step(tc, 'deleted');
  perform private.log(p_workspace, 'test_cases', 'Deleted ' || private.quoted(tc.title), jsonb_build_object('test_case', tc.id));
end $$;

revoke all on function public.edit_approved_test_case(uuid, text),
  public.submit_web_test_case(uuid, text, integer),
  public.review_test_case(uuid, text, text, text, integer)
  from public, anon;
grant execute on function public.edit_approved_test_case(uuid, text),
  public.submit_web_test_case(uuid, text, integer),
  public.review_test_case(uuid, text, text, text, integer)
  to authenticated;
