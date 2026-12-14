-- Features switched off per person, and API suites shared with a workspace
-- (docs/feature-access.md, docs/api-automation-design.md).
-- Run this after 20261220090000_run_options.sql.

-- Only what is switched OFF is stored, so a new person and a new feature start switched on.
create table private.disabled_features (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  feature text not null check (feature ~ '^[A-Za-z]{2,40}$'),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id, feature)
);

create table private.api_suites (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  name text not null check (char_length(name) between 1 and 300),
  -- Requests and checks. The extension keeps credentials in memory and never puts them in a suite.
  suite jsonb not null check (jsonb_typeof(suite) = 'object' and octet_length(suite::text) <= 4194304),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id)
);

create table private.api_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  suite_id text not null,
  run_by uuid references auth.users (id) on delete set null,
  -- Title, verdict, status and time of each case. No requests and no response bodies.
  results jsonb not null check (jsonb_typeof(results) = 'array' and octet_length(results::text) <= 2097152),
  passed integer not null,
  failed integer not null,
  review integer not null,
  skipped integer not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, suite_id) references private.api_suites (workspace_id, id) on delete cascade
);
create index api_runs_newest on private.api_runs (workspace_id, suite_id, created_at desc);

create function private.require_feature(p_workspace uuid, p_feature text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_member(p_workspace);
  if exists (select 1 from private.disabled_features
              where workspace_id = p_workspace and user_id = auth.uid() and feature = p_feature) then
    raise exception 'This feature is switched off for you. Ask a workspace admin.' using errcode = '42501';
  end if;
end $$;

-- ---- Features ----

create function public.my_features(p_workspace uuid) returns text[]
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_member(p_workspace);
  return coalesce((select array_agg(feature order by feature) from private.disabled_features
                    where workspace_id = p_workspace and user_id = auth.uid()), '{}');
end $$;

create function public.feature_access(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  return coalesce((
    select jsonb_agg(jsonb_build_object('userId', user_id, 'disabled', features))
      from (select user_id, jsonb_agg(feature order by feature) as features
              from private.disabled_features where workspace_id = p_workspace group by user_id) f
  ), '[]'::jsonb);
end $$;

create function public.set_feature(p_workspace uuid, p_user uuid, p_feature text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  theirs public.workspace_role;
begin
  my := private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  select role into theirs from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if theirs is null then
    raise exception 'That person is not a member of this workspace.' using errcode = '22023';
  end if;
  if theirs = 'owner' and my <> 'owner' then
    raise exception 'Only the owner can change the owner''s features.' using errcode = '42501';
  end if;
  if p_enabled then
    delete from private.disabled_features where workspace_id = p_workspace and user_id = p_user and feature = p_feature;
  else
    insert into private.disabled_features (workspace_id, user_id, feature, updated_by)
    values (p_workspace, p_user, p_feature, auth.uid()) on conflict do nothing;
  end if;
  if found then
    perform private.log(p_workspace, 'members',
      (case when p_enabled then 'Switched on ' else 'Switched off ' end) || p_feature || ' for ' || private.name_of(p_user),
      jsonb_build_object('user', p_user, 'feature', p_feature, 'enabled', p_enabled));
  end if;
end $$;

-- ---- API suites ----

create function public.save_api_suite(p_workspace uuid, p_id text, p_name text, p_suite jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  v_author uuid;
begin
  perform private.require_feature(p_workspace, 'apiSuites');
  my := private.my_role(p_workspace);
  select updated_by into v_author from private.api_suites where workspace_id = p_workspace and id = p_id;
  if found and v_author is distinct from auth.uid() and my not in ('owner', 'admin') then
    raise exception 'Someone else shared this suite. Only they, an admin or the owner can replace it.' using errcode = '42501';
  end if;
  insert into private.api_suites (workspace_id, id, name, suite, updated_by)
  values (p_workspace, p_id, p_name, p_suite, auth.uid())
  on conflict (workspace_id, id) do update
    set name = excluded.name, suite = excluded.suite, updated_by = excluded.updated_by, updated_at = now();
end $$;

create function public.api_suites(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_feature(p_workspace, 'apiSuites');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name, 'suite', s.suite, 'updatedAt', s.updated_at, 'updatedBy', private.name_of(s.updated_by),
      'runs', coalesce((
        select jsonb_agg(jsonb_build_object('id', r.id, 'at', r.created_at, 'by', private.name_of(r.run_by),
                 'passed', r.passed, 'failed', r.failed, 'review', r.review, 'skipped', r.skipped,
                 'failures', (select coalesce(jsonb_agg(x ->> 'title'), '[]'::jsonb) from jsonb_array_elements(r.results) x where x ->> 'verdict' = 'failed'))
                 order by r.created_at desc)
          from (select * from private.api_runs where workspace_id = s.workspace_id and suite_id = s.id order by created_at desc limit 20) r
      ), '[]'::jsonb)
    ) order by s.updated_at desc)
    from private.api_suites s where s.workspace_id = p_workspace
  ), '[]'::jsonb);
end $$;

create function public.delete_api_suite(p_workspace uuid, p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  delete from private.api_suites where workspace_id = p_workspace and id = p_id;
end $$;

-- A run of a suite the workspace does not have is ignored: it stays on that person's computer.
create function public.record_api_run(p_workspace uuid, p_suite_id text, p_results jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_feature(p_workspace, 'apiSuites');
  if not exists (select 1 from private.api_suites where workspace_id = p_workspace and id = p_suite_id) then
    return;
  end if;
  insert into private.api_runs (workspace_id, suite_id, run_by, results, passed, failed, review, skipped)
  select p_workspace, p_suite_id, auth.uid(), p_results,
         count(*) filter (where x ->> 'verdict' = 'passed'), count(*) filter (where x ->> 'verdict' = 'failed'),
         count(*) filter (where x ->> 'verdict' = 'review'), count(*) filter (where x ->> 'verdict' = 'skipped')
    from jsonb_array_elements(p_results) x;
  delete from private.api_runs where id in (
    select id from private.api_runs where workspace_id = p_workspace and suite_id = p_suite_id
     order by created_at desc offset 50);
end $$;

revoke all on function public.my_features(uuid), public.feature_access(uuid), public.set_feature(uuid, uuid, text, boolean),
  public.save_api_suite(uuid, text, text, jsonb), public.api_suites(uuid), public.delete_api_suite(uuid, text),
  public.record_api_run(uuid, text, jsonb) from public, anon;
grant execute on function public.my_features(uuid), public.feature_access(uuid), public.set_feature(uuid, uuid, text, boolean),
  public.save_api_suite(uuid, text, text, jsonb), public.api_suites(uuid), public.delete_api_suite(uuid, text),
  public.record_api_run(uuid, text, jsonb) to authenticated;
