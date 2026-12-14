-- Console runs: the tests of one run can go side by side (docs/web-runs-design.md).
-- Run this after 20261219090000_run_requests.sql. Safe to run again.

alter table private.run_requests add column if not exists workers integer not null default 1 check (workers between 1 and 8);

-- Earlier shapes of the function, including one that also took manual suites.
drop function if exists public.request_suite_run(uuid, text, jsonb);
drop function if exists public.request_suite_run(uuid, text, jsonb, text, integer);
alter table private.run_requests drop column if exists suite_kind;

create or replace function public.request_suite_run(
  p_workspace uuid, p_suite_id text, p_test_case_ids jsonb default null, p_workers integer default 1
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_suite public.suites;
  v_id uuid;
begin
  perform private.require_member(p_workspace);
  select * into v_suite from public.suites
   where workspace_id = p_workspace and id = p_suite_id and deleted_at is null;
  if not found then
    raise exception 'This suite is no longer shared with the workspace.' using errcode = '22023';
  end if;
  if p_workers is null or p_workers not between 1 and 8 then
    raise exception 'Between 1 and 8 tests can run at a time.' using errcode = '22023';
  end if;

  if p_test_case_ids is not null then
    if jsonb_typeof(p_test_case_ids) <> 'array' or jsonb_array_length(p_test_case_ids) not between 1 and 200
       or exists (
         select 1 from jsonb_array_elements(p_test_case_ids) wanted
          where not exists (select 1 from jsonb_array_elements(v_suite.items) item where item -> 'testCaseId' = wanted)
       ) then
      raise exception 'Those test cases are not in this suite any more. Reload and try again.' using errcode = '22023';
    end if;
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

  insert into private.run_requests (workspace_id, requested_by, suite_id, suite_name, workers, test_case_ids)
  values (p_workspace, auth.uid(), p_suite_id, v_suite.name, p_workers, p_test_case_ids)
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
        'id', r.id, 'suiteId', r.suite_id, 'suiteName', r.suite_name, 'workers', r.workers,
        'testCaseIds', r.test_case_ids,
        'status', r.status, 'cancelRequested', r.cancel_requested, 'done', r.done, 'total', r.total,
        'runId', r.run_id, 'message', r.message, 'createdAt', r.created_at, 'finishedAt', r.finished_at
      ) order by r.created_at desc)
      from (
        select * from private.run_requests
         where workspace_id = p_workspace and requested_by = auth.uid()
         order by created_at desc limit 10
      ) r
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.claim_run_request(p_workspace uuid) returns jsonb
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
      where workspace_id = p_workspace and requested_by = auth.uid() and status = 'queued'
      order by created_at limit 1
   )
  returning * into v_request;
  if v_request.id is null then
    return null;
  end if;
  return jsonb_build_object('id', v_request.id, 'suiteId', v_request.suite_id, 'suiteName', v_request.suite_name,
    'workers', v_request.workers, 'testCaseIds', v_request.test_case_ids);
end $$;

revoke all on function public.request_suite_run(uuid, text, jsonb, integer) from public, anon;
grant execute on function public.request_suite_run(uuid, text, jsonb, integer) to authenticated;
