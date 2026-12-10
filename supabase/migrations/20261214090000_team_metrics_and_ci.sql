-- Phase 5: team metrics from the Web Vitals in shared test case recordings, and CI tokens to pull approved suites.
--
-- Metrics: when a tester submits a test case, the extension sends a short list of the Web Vitals measured while
-- recording it (page path, metric, value, rating). Nothing else from the recording is used.
-- CI tokens: an owner or admin creates a token for a workspace; only its SHA-256 hash is stored. A CI job sends the
-- token to the `ci-suites` Edge Function, which looks it up with the service role and returns the approved suites.
-- Run this after 20261213090000_scans_and_shared_settings.sql.

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check
  check (kind in ('members', 'test_cases', 'rules', 'sign_in', 'workspace', 'suites', 'runs', 'retention', 'scans', 'settings', 'ci'));

-- Web Vitals ------------------------------------------------------------------------------------------------------

create table public.test_case_vitals (
  workspace_id uuid not null,
  test_case_id text not null,
  page text not null check (char_length(page) between 1 and 300),
  metric text not null check (metric in ('LCP', 'INP', 'CLS', 'FCP', 'TTFB')),
  value double precision not null check (value >= 0 and value < 1e7),
  rating text not null check (rating in ('good', 'needs-improvement', 'poor')),
  recorded_at timestamptz not null default now(),
  recorded_by uuid references auth.users (id) on delete set null,
  foreign key (workspace_id, test_case_id) references public.test_cases (workspace_id, id) on delete cascade
);
create index test_case_vitals_by_workspace on public.test_case_vitals (workspace_id, recorded_at);
create index test_case_vitals_by_case on public.test_case_vitals (workspace_id, test_case_id);

alter table public.test_case_vitals enable row level security;
create policy test_case_vitals_read on public.test_case_vitals for select to authenticated
  using (private.my_role(workspace_id) is not null);
grant select on public.test_case_vitals to authenticated;

-- The author of a shared test case replaces its vitals (each submit sends the latest recording's).
create function public.record_test_case_vitals(p_workspace uuid, p_id text, p_vitals jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_author uuid;
  v_count integer;
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select author_id into v_author from public.test_cases where workspace_id = p_workspace and id = p_id and deleted_at is null;
  if not found then
    raise exception 'This test case is not shared in this workspace. Submit it first.' using errcode = 'P0002';
  end if;
  if v_author is distinct from auth.uid() then
    raise exception 'Only the author of a test case sends its Web Vitals.' using errcode = '42501';
  end if;
  if p_vitals is null or jsonb_typeof(p_vitals) <> 'array' then
    raise exception 'Web Vitals must be a list.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_vitals) > 200 then
    raise exception 'Send at most 200 Web Vitals for one test case.' using errcode = '22023';
  end if;

  delete from public.test_case_vitals where workspace_id = p_workspace and test_case_id = p_id;
  insert into public.test_case_vitals (workspace_id, test_case_id, page, metric, value, rating, recorded_by)
  select p_workspace, p_id, left(coalesce(nullif(btrim(v->>'page'), ''), '/'), 300), v->>'metric', (v->>'value')::double precision, v->>'rating', auth.uid()
  from jsonb_array_elements(p_vitals) v;
  get diagnostics v_count = row_count;
  return v_count;
exception
  when check_violation or invalid_text_representation or not_null_violation then
    raise exception 'Some Web Vitals were not valid: each needs a page, a metric (LCP, INP, CLS, FCP or TTFB), a value and a rating.' using errcode = '22023';
end;
$$;

-- The 75th percentile per page and metric over the last p_days, from test cases that are still shared.
create function public.team_metrics(p_workspace uuid, p_days integer default 30)
returns table (page text, metric text, samples integer, p75 double precision, good_share double precision, test_cases integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return query
    select v.page, v.metric, count(*)::integer,
      percentile_cont(0.75) within group (order by v.value),
      avg(case when v.rating = 'good' then 1.0 else 0.0 end)::double precision,
      count(distinct v.test_case_id)::integer
    from public.test_case_vitals v
    join public.test_cases c on c.workspace_id = v.workspace_id and c.id = v.test_case_id and c.deleted_at is null
    where v.workspace_id = p_workspace
      and v.recorded_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 365)))
    group by v.page, v.metric
    order by v.page, v.metric;
end;
$$;

-- CI tokens -------------------------------------------------------------------------------------------------------

create table private.ci_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- SHA-256 of the token, hex. The token itself is shown once and never stored.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- The first characters, so people can tell tokens apart.
  hint text not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null
);
create index ci_tokens_by_workspace on private.ci_tokens (workspace_id);
revoke all on private.ci_tokens from public, anon, authenticated;

create function public.create_ci_token(p_workspace uuid, p_name text)
returns table (id uuid, token text) language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
  v_id uuid;
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80 then
    raise exception 'Give the token a name of up to 80 characters, such as the CI job that uses it.' using errcode = '22023';
  end if;
  if (select count(*) from private.ci_tokens t where t.workspace_id = p_workspace and t.revoked_at is null) >= 20 then
    raise exception 'This workspace has 20 CI tokens. Revoke one you no longer use first.' using errcode = '22023';
  end if;
  -- Two random UUIDs: 244 random bits.
  v_token := 'bhci_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into private.ci_tokens (workspace_id, name, token_hash, hint, created_by)
  values (p_workspace, btrim(p_name), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(v_token, 10), auth.uid())
  returning ci_tokens.id into v_id;
  perform private.log(p_workspace, 'ci', 'Created the CI token ' || btrim(p_name), jsonb_build_object('token', v_id));
  return query select v_id, v_token;
end;
$$;

create function public.list_ci_tokens(p_workspace uuid)
returns table (id uuid, name text, hint text, created_by_name text, created_at timestamptz, last_used_at timestamptz, revoked_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  return query
    select t.id, t.name, t.hint, case when t.created_by is null then null else private.name_of(t.created_by) end, t.created_at, t.last_used_at, t.revoked_at
    from private.ci_tokens t where t.workspace_id = p_workspace
    order by t.revoked_at is not null, t.created_at desc;
end;
$$;

create function public.revoke_ci_token(p_workspace uuid, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  update private.ci_tokens t set revoked_at = now(), revoked_by = auth.uid()
  where t.workspace_id = p_workspace and t.id = p_id and t.revoked_at is null
  returning t.name into v_name;
  if v_name is null then
    raise exception 'This CI token does not exist or was already revoked.' using errcode = 'P0002';
  end if;
  perform private.log(p_workspace, 'ci', 'Revoked the CI token ' || v_name, jsonb_build_object('token', p_id));
end;
$$;

-- For the ci-suites Edge Function only (service role). Returns null for an unknown or revoked token.
-- Each suite lists its enabled items whose test case is approved, in order, with the steps and the recording
-- (inline, or a file path the function turns into a short-lived link).
create function public.ci_suites(p_token_hash text)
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

revoke all on function public.record_test_case_vitals(uuid, text, jsonb), public.team_metrics(uuid, integer),
  public.create_ci_token(uuid, text), public.list_ci_tokens(uuid), public.revoke_ci_token(uuid, uuid) from public, anon;
grant execute on function public.record_test_case_vitals(uuid, text, jsonb), public.team_metrics(uuid, integer),
  public.create_ci_token(uuid, text), public.list_ci_tokens(uuid), public.revoke_ci_token(uuid, uuid) to authenticated;
revoke all on function public.ci_suites(text) from public, anon, authenticated;
grant execute on function public.ci_suites(text) to service_role;
