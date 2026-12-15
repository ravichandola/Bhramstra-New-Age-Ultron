-- Running a shared API suite from the Admin Console (docs/api-automation-design.md).
-- Run this after 20261221090000_features_and_api_suites.sql.
--
-- Same queue and same rule as browser runs: the request holds ids only, and the extension of the SAME person
-- runs its own copy of the suite with the sign-in it has in memory.

alter table private.run_requests add column if not exists kind text not null default 'ui' check (kind in ('ui', 'api'));
alter table private.run_requests add column if not exists allow_writes boolean not null default false;

create function public.request_api_run(p_workspace uuid, p_suite_id text, p_allow_writes boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_id uuid;
begin
  perform private.require_feature(p_workspace, 'apiSuites');
  select name into v_name from private.api_suites where workspace_id = p_workspace and id = p_suite_id;
  if not found then
    raise exception 'This suite is no longer shared with the workspace.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('run_requests:' || auth.uid()::text));
  perform private.expire_run_requests(p_workspace, auth.uid());
  if exists (select 1 from private.run_requests
              where workspace_id = p_workspace and requested_by = auth.uid() and suite_id = p_suite_id
                and status in ('queued', 'running')) then
    raise exception 'You already have a run of this suite waiting or running.' using errcode = '22023';
  end if;
  if (select count(*) from private.run_requests
       where workspace_id = p_workspace and requested_by = auth.uid() and status = 'queued') >= 5 then
    raise exception 'Five runs are already waiting. Cancel one or let them finish.' using errcode = '22023';
  end if;

  insert into private.run_requests (workspace_id, requested_by, suite_id, suite_name, kind, allow_writes)
  values (p_workspace, auth.uid(), p_suite_id, left(v_name, 300), 'api', coalesce(p_allow_writes, false))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.run_queue(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_member(p_workspace);
  perform private.expire_run_requests(p_workspace, auth.uid());
  return jsonb_build_object(
    'runnerSeenSecondsAgo', (
      select floor(extract(epoch from now() - a.seen_at))::integer from private.run_agents a
       where a.workspace_id = p_workspace and a.user_id = auth.uid()
    ),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'kind', r.kind, 'suiteId', r.suite_id, 'suiteName', r.suite_name, 'workers', r.workers,
        'testCaseIds', r.test_case_ids,
        'status', r.status, 'cancelRequested', r.cancel_requested, 'done', r.done, 'total', r.total,
        'runId', r.run_id, 'message', r.message, 'createdAt', r.created_at, 'finishedAt', r.finished_at
      ) order by r.created_at desc)
      from (
        select * from private.run_requests
         where workspace_id = p_workspace and requested_by = auth.uid()
         order by created_at desc limit 20
      ) r
    ), '[]'::jsonb)
  );
end $$;

-- An extension from before API runs asks without kinds and is only given browser runs.
-- No default for p_kinds: with one, the two functions could not be told apart.
create function public.claim_run_request(p_workspace uuid, p_kinds text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_request private.run_requests;
begin
  perform private.require_member(p_workspace);
  insert into private.run_agents (workspace_id, user_id) values (p_workspace, auth.uid())
  on conflict (workspace_id, user_id) do update set seen_at = now();

  perform pg_advisory_xact_lock(hashtext('run_requests:' || auth.uid()::text));
  perform private.expire_run_requests(p_workspace, auth.uid());
  if exists (select 1 from private.run_requests
              where workspace_id = p_workspace and requested_by = auth.uid() and status = 'running') then
    return null;
  end if;

  update private.run_requests set status = 'running', heartbeat_at = now()
   where id = (
     select id from private.run_requests
      where workspace_id = p_workspace and requested_by = auth.uid() and status = 'queued' and kind = any (p_kinds)
      order by created_at limit 1
   )
  returning * into v_request;
  if v_request.id is null then
    return null;
  end if;
  return jsonb_build_object('id', v_request.id, 'kind', v_request.kind, 'suiteId', v_request.suite_id,
    'suiteName', v_request.suite_name, 'workers', v_request.workers, 'testCaseIds', v_request.test_case_ids,
    'allowWrites', v_request.allow_writes);
end $$;

create or replace function public.claim_run_request(p_workspace uuid) returns jsonb
language sql security definer set search_path = '' as $$ select public.claim_run_request(p_workspace, array['ui']) $$;

revoke all on function public.request_api_run(uuid, text, boolean), public.claim_run_request(uuid, text[]) from public, anon;
grant execute on function public.request_api_run(uuid, text, boolean), public.claim_run_request(uuid, text[]) to authenticated;
