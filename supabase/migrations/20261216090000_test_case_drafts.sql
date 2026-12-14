-- TCM-02: Share and save workspace drafts with optimistic concurrency (revision token).
-- Run this after 20261215110000_reusable_blocks.sql.

alter table public.test_cases
  add column if not exists revision integer not null default 1;

-- Share a local draft to the workspace without submitting it for review.
-- Retrying an initial share (p_expected_revision is null, round = 0, revision = 1, same author) is idempotent.
create or replace function public.share_test_case_draft(
  p_workspace uuid,
  p_case jsonb,
  p_recording jsonb default null,
  p_recording_path text default null,
  p_expected_revision integer default null
)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  s public.workspace_settings;
  tc public.test_cases;
  v_id text := btrim(coalesce(p_case ->> 'id', ''));
  v_title text := coalesce(p_case ->> 'title', '');
  v_steps jsonb := coalesce(p_case -> 'steps', '[]');
  v_data_sets jsonb := coalesce(p_case -> 'data_sets', '[]');
  v_recording jsonb;
  v_path text;
  v_is_retry boolean := false;
  v_next_rev integer := 1;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if v_id = '' then
    raise exception 'This test case has no id. Reload the panel and try again.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_steps) <> 'array' then
    raise exception 'The steps of this test case are not a list. Update Bhramastra and try again.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_data_sets) <> 'array' then
    raise exception 'The test data of this test case is not a list. Update Bhramastra and try again.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_data_sets) > 200 or octet_length(v_data_sets::text) > 262144 then
    raise exception 'This test case has too much test data. Keep at most 200 rows and try again.' using errcode = '22023';
  end if;

  select * into s from public.workspace_settings where workspace_id = p_workspace;
  select * into tc from public.test_cases where workspace_id = p_workspace and id = v_id for update;

  if found and tc.deleted_at is null then
    if tc.status <> 'draft' then
      raise exception 'This test case is not a draft and cannot be overwritten.' using errcode = '22023';
    end if;
    if p_expected_revision is not null then
      if tc.revision <> p_expected_revision then
        raise exception 'This draft was updated by someone else. Reload or review the latest changes before saving.'
          using errcode = '40001';
      end if;
      v_next_rev := tc.revision + 1;
    else
      if tc.round = 0 and tc.revision = 1 and tc.author_id = auth.uid() then
        v_is_retry := true;
        v_next_rev := tc.revision;
      else
        raise exception 'This draft already exists in the workspace and was updated. Reload to get the latest version.'
          using errcode = '40001';
      end if;
    end if;
  end if;

  if s.attach_recording then
    if p_recording_path is not null then
      if p_recording_path not like p_workspace::text || '/test-cases/%' then
        raise exception 'The recording file is not in this workspace. Try again.' using errcode = '22023';
      end if;
      v_path := p_recording_path;
    elsif p_recording is not null then
      if octet_length(p_recording::text) > 262144 then
        raise exception 'This recording is too large to send this way. Update Bhramastra and try again.' using errcode = '22023';
      end if;
      v_recording := p_recording;
    elsif found and tc.deleted_at is null then
      v_recording := tc.recording;
      v_path := tc.recording_path;
    end if;
  end if;

  insert into public.test_cases as t (
    workspace_id, id, title, objective, preconditions, steps, data_sets, status,
    author_id, author_name, author_checked, round, revision,
    recording, recording_path, generated_at, created_by, deleted_at
  )
  values (
    p_workspace, v_id, v_title, coalesce(p_case ->> 'objective', ''), coalesce(p_case ->> 'preconditions', ''),
    v_steps, v_data_sets, 'draft',
    auth.uid(), private.name_of(auth.uid()), coalesce((p_case ->> 'author_checked')::boolean, false), 0, 1,
    v_recording, v_path,
    case when p_case ? 'generated_at' then to_timestamp((p_case ->> 'generated_at')::double precision / 1000) end,
    auth.uid(), null
  )
  on conflict (workspace_id, id) do update set
    title = excluded.title,
    objective = excluded.objective,
    preconditions = excluded.preconditions,
    steps = excluded.steps,
    data_sets = excluded.data_sets,
    status = 'draft',
    author_checked = excluded.author_checked,
    revision = v_next_rev,
    -- The inline recording and the file are one value: a new one of either kind replaces both.
    recording = case when excluded.recording is null and excluded.recording_path is null then t.recording else excluded.recording end,
    recording_path = case when excluded.recording is null and excluded.recording_path is null then t.recording_path else excluded.recording_path end,
    generated_at = coalesce(excluded.generated_at, t.generated_at),
    deleted_at = null
  returning * into tc;

  if not v_is_retry and v_next_rev = 1 then
    perform private.log(p_workspace, 'test_cases', 'Shared draft ' || private.quoted(tc.title), jsonb_build_object('test_case', tc.id));
  end if;

  return tc;
end $$;

-- Save edits to an existing workspace draft from the web editor (or extension), enforcing revision token.
create or replace function public.save_test_case_draft(
  p_workspace uuid,
  p_id text,
  p_case jsonb,
  p_expected_revision integer
)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  tc public.test_cases;
  v_steps jsonb;
  v_data_sets jsonb;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if p_expected_revision is null then
    raise exception 'Missing draft revision token. Reload and try again.' using errcode = '22023';
  end if;

  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    raise exception 'This test case was deleted or is not shared in this workspace.' using errcode = 'P0002';
  end if;
  if tc.status <> 'draft' then
    raise exception 'This test case is no longer a draft and cannot be saved here.' using errcode = '22023';
  end if;
  if tc.revision <> p_expected_revision then
    raise exception 'This draft was updated by someone else. Reload or review the latest changes before saving.'
      using errcode = '40001';
  end if;

  v_steps := case when p_case ? 'steps' then p_case -> 'steps' else tc.steps end;
  v_data_sets := case when p_case ? 'data_sets' then p_case -> 'data_sets' else tc.data_sets end;

  if jsonb_typeof(v_steps) <> 'array' then
    raise exception 'The steps of this test case are not a list.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_data_sets) <> 'array' then
    raise exception 'The test data of this test case is not a list.' using errcode = '22023';
  end if;

  update public.test_cases set
    title = case when p_case ? 'title' then coalesce(p_case ->> 'title', '') else title end,
    objective = case when p_case ? 'objective' then coalesce(p_case ->> 'objective', '') else objective end,
    preconditions = case when p_case ? 'preconditions' then coalesce(p_case ->> 'preconditions', '') else preconditions end,
    steps = v_steps,
    data_sets = v_data_sets,
    author_checked = case when p_case ? 'author_checked' then coalesce((p_case ->> 'author_checked')::boolean, false) else author_checked end,
    revision = tc.revision + 1
  where workspace_id = p_workspace and id = p_id
  returning * into tc;

  return tc;
end $$;

-- Keep revision monotonic when submitting for review.
create or replace function public.submit_test_case(p_workspace uuid, p_case jsonb, p_recording jsonb default null,
  p_recording_path text default null)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  s public.workspace_settings;
  tc public.test_cases;
  v_id text := btrim(coalesce(p_case ->> 'id', ''));
  v_title text := btrim(coalesce(p_case ->> 'title', ''));
  v_steps jsonb := coalesce(p_case -> 'steps', '[]');
  v_data_sets jsonb := coalesce(p_case -> 'data_sets', '[]');
  v_recording jsonb;
  v_path text;
  v_round integer;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if v_id = '' then
    raise exception 'This test case has no id. Reload the panel and submit again.' using errcode = '22023';
  end if;
  if v_title = '' then
    raise exception 'Write a summary of what is being tested before submitting.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_steps) <> 'array' or jsonb_array_length(v_steps) = 0 then
    raise exception 'Keep at least one step before submitting.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_data_sets) <> 'array' then
    raise exception 'The test data of this test case is not a list. Update Bhramastra and submit again.' using errcode = '22023';
  end if;
  if jsonb_array_length(v_data_sets) > 200 or octet_length(v_data_sets::text) > 262144 then
    raise exception 'This test case has too much test data. Keep at most 200 rows and submit again.' using errcode = '22023';
  end if;
  select * into s from public.workspace_settings where workspace_id = p_workspace;

  select * into tc from public.test_cases where workspace_id = p_workspace and id = v_id for update;
  if found and tc.deleted_at is null then
    if tc.status = 'submitted' then
      raise exception 'This test case is already waiting for review.' using errcode = '22023';
    end if;
    if tc.status = 'approved' then
      raise exception 'This test case is already authorized and cannot be submitted again.' using errcode = '22023';
    end if;
    if tc.author_id is distinct from auth.uid() and my not in ('owner', 'admin') then
      raise exception 'Only the person who submitted this test case, an admin or the owner can submit it again.'
        using errcode = '42501';
    end if;
    -- A shared draft can be edited on the web. Submitting an older copy would overwrite those edits.
    if tc.status = 'draft' and p_case ? 'expected_revision' and tc.revision <> (p_case ->> 'expected_revision')::integer then
      raise exception 'This draft was updated by someone else. Discard your edits or save them to the workspace, then submit again.'
        using errcode = '22023';
    end if;
  end if;
  v_round := coalesce(tc.round, 0) + 1;

  if s.attach_recording then
    if p_recording_path is not null then
      if p_recording_path not like p_workspace::text || '/test-cases/%' then
        raise exception 'The recording file is not in this workspace. Submit again.' using errcode = '22023';
      end if;
      v_path := p_recording_path;
    elsif p_recording is not null then
      if octet_length(p_recording::text) > 262144 then
        raise exception 'This recording is too large to send this way. Update Bhramastra and submit again.' using errcode = '22023';
      end if;
      v_recording := p_recording;
    end if;
  end if;

  insert into public.test_cases as t (workspace_id, id, title, objective, preconditions, steps, data_sets, status, author_id,
    author_name, author_checked, reviewer_id, reviewer_name, review_comment, round, revision, approvals_needed, approvals, recording,
    recording_path, generated_at, submitted_at, decided_at, created_by, deleted_at)
  values (p_workspace, v_id, v_title, coalesce(p_case ->> 'objective', ''), coalesce(p_case ->> 'preconditions', ''), v_steps,
    v_data_sets, case when s.approvals_required = 0 then 'approved' else 'submitted' end,
    auth.uid(), private.name_of(auth.uid()), coalesce((p_case ->> 'author_checked')::boolean, false),
    null, null, null, v_round, 1, greatest(s.approvals_required, 1), '[]', v_recording, v_path,
    case when p_case ? 'generated_at' then to_timestamp((p_case ->> 'generated_at')::double precision / 1000) end,
    now(), case when s.approvals_required = 0 then now() end, auth.uid(), null)
  on conflict (workspace_id, id) do update set
    title = excluded.title, objective = excluded.objective, preconditions = excluded.preconditions, steps = excluded.steps,
    data_sets = excluded.data_sets,
    status = excluded.status, author_id = excluded.author_id, author_name = excluded.author_name,
    author_checked = excluded.author_checked, reviewer_id = null, reviewer_name = null, review_comment = null,
    round = excluded.round, revision = t.revision + 1, approvals_needed = excluded.approvals_needed, approvals = '[]',
    recording = case when excluded.recording is null and excluded.recording_path is null then t.recording else excluded.recording end,
    recording_path = case when excluded.recording is null and excluded.recording_path is null then t.recording_path else excluded.recording_path end,
    generated_at = coalesce(excluded.generated_at, t.generated_at), submitted_at = excluded.submitted_at,
    decided_at = excluded.decided_at, deleted_at = null
  returning * into tc;

  perform private.review_step(tc, 'submitted');
  if tc.status = 'approved' then
    perform private.log(p_workspace, 'test_cases', 'Submitted ' || private.quoted(tc.title)
      || '. It was authorized at once because this workspace needs no review.', jsonb_build_object('test_case', tc.id));
  else
    perform private.log(p_workspace, 'test_cases', 'Submitted ' || private.quoted(tc.title) || ' for review',
      jsonb_build_object('test_case', tc.id, 'round', tc.round));
  end if;
  return tc;
end $$;

revoke all on function public.share_test_case_draft(uuid, jsonb, jsonb, text, integer),
  public.save_test_case_draft(uuid, text, jsonb, integer)
  from public, anon;
grant execute on function public.share_test_case_draft(uuid, jsonb, jsonb, text, integer),
  public.save_test_case_draft(uuid, text, jsonb, integer)
  to authenticated;
