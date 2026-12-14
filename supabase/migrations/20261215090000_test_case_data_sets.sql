-- Data sets: one recorded journey, run once per row of values (see docs/test-maintenance-design.md, section 3).
--
-- A row is { id, name, enabled, values: { <action id>: <typed value> }, outcome?: { stepId, assertion, value,
-- stopAfter } }. Rows are part of the reviewed test case, so they travel with submit_test_case like the steps do:
-- they are written only through that function and cleared when the test case is deleted. The extension redacts
-- the values before upload, the same way it redacts step text.
-- Run this after 20261214090000_team_metrics_and_ci.sql.

alter table public.test_cases
  add column data_sets jsonb not null default '[]' check (jsonb_typeof(data_sets) = 'array');

-- Same as before, plus p_case -> 'data_sets' (an array, at most 200 rows and 256 KB).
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
    author_name, author_checked, reviewer_id, reviewer_name, review_comment, round, approvals_needed, approvals, recording,
    recording_path, generated_at, submitted_at, decided_at, created_by, deleted_at)
  values (p_workspace, v_id, v_title, coalesce(p_case ->> 'objective', ''), coalesce(p_case ->> 'preconditions', ''), v_steps,
    v_data_sets, case when s.approvals_required = 0 then 'approved' else 'submitted' end,
    auth.uid(), private.name_of(auth.uid()), coalesce((p_case ->> 'author_checked')::boolean, false),
    null, null, null, v_round, greatest(s.approvals_required, 1), '[]', v_recording, v_path,
    case when p_case ? 'generated_at' then to_timestamp((p_case ->> 'generated_at')::double precision / 1000) end,
    now(), case when s.approvals_required = 0 then now() end, auth.uid(), null)
  on conflict (workspace_id, id) do update set
    title = excluded.title, objective = excluded.objective, preconditions = excluded.preconditions, steps = excluded.steps,
    data_sets = excluded.data_sets,
    status = excluded.status, author_id = excluded.author_id, author_name = excluded.author_name,
    author_checked = excluded.author_checked, reviewer_id = null, reviewer_name = null, review_comment = null,
    round = excluded.round, approvals_needed = excluded.approvals_needed, approvals = '[]',
    recording = excluded.recording, recording_path = excluded.recording_path,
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

-- Same as before; the tombstone also drops the test data, which can hold personal values.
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
    recording = null, approvals = '[]'
    where workspace_id = p_workspace and id = p_id returning * into tc;
  perform private.review_step(tc, 'deleted');
  perform private.log(p_workspace, 'test_cases', 'Deleted ' || private.quoted(tc.title), jsonb_build_object('test_case', tc.id));
end $$;

-- Same as before, plus each test case's data sets, so a CI export runs every row.
create or replace function public.ci_suites(p_token_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_token private.ci_tokens;
  v_result jsonb;
begin
  select * into v_token from private.ci_tokens t where t.token_hash = lower(p_token_hash) and t.revoked_at is null;
  if not found then
    return null;
  end if;
  update private.ci_tokens set last_used_at = now() where id = v_token.id;

  select jsonb_build_object(
    'workspace', jsonb_build_object('id', w.id, 'name', w.name),
    'suites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'baseUrl', s.base_url, 'login', s.login,
        'testCases', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', c.id, 'title', c.title, 'objective', c.objective, 'preconditions', c.preconditions, 'steps', c.steps,
            'dataSets', c.data_sets,
            'mode', item->>'mode', 'approvedAt', c.decided_at, 'recording', c.recording, 'recordingPath', c.recording_path
          ) order by (item->>'order')::numeric nulls last)
          from jsonb_array_elements(s.items) item
          join public.test_cases c on c.workspace_id = s.workspace_id and c.id = item->>'testCaseId'
          where c.status = 'approved' and c.deleted_at is null and coalesce((item->>'enabled')::boolean, true)
        ), '[]'::jsonb)
      ) order by s.name, s.id)
      from public.suites s where s.workspace_id = w.id and s.deleted_at is null
    ), '[]'::jsonb)
  ) into v_result
  from public.workspaces w where w.id = v_token.workspace_id;
  return v_result;
end;
$$;

-- `create or replace` keeps the grants; restated so this file reads on its own.
revoke all on function public.submit_test_case(uuid, jsonb, jsonb, text), public.delete_test_case(uuid, text) from public, anon;
grant execute on function public.submit_test_case(uuid, jsonb, jsonb, text), public.delete_test_case(uuid, text) to authenticated;
revoke all on function public.ci_suites(text) from public, anon, authenticated;
grant execute on function public.ci_suites(text) to service_role;
