-- Running a shared suite from the Admin Console (docs/web-runs-design.md).
-- Run this after 20261218100000_jira_server_read_access.sql.
--
-- The console queues a request; the extension of the SAME person picks it up and runs it with its own
-- companion. A request holds ids only, never addresses, code or passwords, and nobody can make another
-- person's computer run something. The tables are private: everything goes through the functions below.

create table private.run_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  suite_id text not null,
  suite_name text not null,
  -- Null runs the whole suite.
  test_case_ids jsonb check (test_case_ids is null or jsonb_typeof(test_case_ids) = 'array'),
  status text not null default 'queued' check (status in ('queued', 'running', 'finished', 'error', 'cancelled')),
  cancel_requested boolean not null default false,
  done integer not null default 0,
  total integer not null default 0,
  run_id text,
  message text,
  created_at timestamptz not null default now(),
  heartbeat_at timestamptz,
  finished_at timestamptz
);
create index run_requests_mine on private.run_requests (workspace_id, requested_by, created_at desc);

-- When each person's extension last asked for work, so the console can say whether it is listening.
create table private.run_agents (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create function private.require_member(p_workspace uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
end $$;

-- Closes requests nobody will finish, and drops the person's old ones.
create function private.expire_run_requests(p_workspace uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.run_requests
     set status = 'error', finished_at = now(),
         message = 'Not picked up. Open the Bhramastra side panel, choose this workspace and run it again.'
   where workspace_id = p_workspace and requested_by = p_user and status = 'queued'
     and created_at < now() - interval '30 minutes';
  update private.run_requests
     set status = 'error', finished_at = now(),
         message = 'Lost contact with the side panel that was running this. Keep it open until the run ends.'
   where workspace_id = p_workspace and requested_by = p_user and status = 'running'
     and heartbeat_at < now() - interval '2 minutes';
  delete from private.run_requests
   where workspace_id = p_workspace and requested_by = p_user and created_at < now() - interval '7 days';
end $$;

create function public.request_suite_run(p_workspace uuid, p_suite_id text, p_test_case_ids jsonb default null)
returns uuid language plpgsql security definer set search_path = '' as $$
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

  insert into private.run_requests (workspace_id, requested_by, suite_id, suite_name, test_case_ids)
  values (p_workspace, auth.uid(), p_suite_id, v_suite.name, p_test_case_ids)
  returning id into v_id;
  return v_id;
end $$;

-- The console's view: the caller's own requests, newest first, and when their extension was last seen.
create function public.run_queue(p_workspace uuid) returns jsonb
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
        'id', r.id, 'suiteId', r.suite_id, 'suiteName', r.suite_name, 'testCaseIds', r.test_case_ids,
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

create function public.cancel_run_request(p_workspace uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_member(p_workspace);
  update private.run_requests
     set status = case when status = 'queued' then 'cancelled' else status end,
         finished_at = case when status = 'queued' then now() else finished_at end,
         cancel_requested = true
   where workspace_id = p_workspace and id = p_id and requested_by = auth.uid() and status in ('queued', 'running');
end $$;

-- The extension asks for work: the caller's oldest waiting request, one at a time.
create function public.claim_run_request(p_workspace uuid) returns jsonb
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
    'testCaseIds', v_request.test_case_ids);
end $$;

-- Progress while running. True tells the extension to stop: the person cancelled, or the request was closed.
create function public.update_run_request(p_workspace uuid, p_id uuid, p_done integer, p_total integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_cancel boolean;
begin
  perform private.require_member(p_workspace);
  insert into private.run_agents (workspace_id, user_id) values (p_workspace, auth.uid())
  on conflict (workspace_id, user_id) do update set seen_at = now();
  update private.run_requests
     set done = greatest(0, p_done), total = greatest(0, p_total), heartbeat_at = now()
   where workspace_id = p_workspace and id = p_id and requested_by = auth.uid() and status = 'running'
  returning cancel_requested into v_cancel;
  return coalesce(v_cancel, true);
end $$;

create function public.finish_run_request(
  p_workspace uuid, p_id uuid, p_status text, p_run_id text default null, p_message text default null
) returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_member(p_workspace);
  if p_status not in ('finished', 'error', 'cancelled') then
    raise exception 'Unknown run status.' using errcode = '22023';
  end if;
  update private.run_requests
     set status = p_status, run_id = left(p_run_id, 200), message = left(p_message, 500), finished_at = now(),
         done = case when p_status = 'finished' then total else done end
   where workspace_id = p_workspace and id = p_id and requested_by = auth.uid() and status = 'running';
end $$;

revoke all on function public.request_suite_run(uuid, text, jsonb), public.run_queue(uuid),
  public.cancel_run_request(uuid, uuid), public.claim_run_request(uuid),
  public.update_run_request(uuid, uuid, integer, integer),
  public.finish_run_request(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.request_suite_run(uuid, text, jsonb), public.run_queue(uuid),
  public.cancel_run_request(uuid, uuid), public.claim_run_request(uuid),
  public.update_run_request(uuid, uuid, integer, integer),
  public.finish_run_request(uuid, uuid, text, text, text) to authenticated;
