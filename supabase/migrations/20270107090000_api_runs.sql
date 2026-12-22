-- API Workbench runs, job queue and schedules (docs/plans/workbench/12-runs-worker-and-schedules.md, ADR-022).
-- Run this after 20270101090000_api_suites.sql.
-- Postgres is the queue: a job is claimed with `for update skip locked`, holds a 60 second lease, and every worker write
-- carries the attempt number as a fencing token. Rows hold ids, statuses, timings, hashes and short verdict texts only:
-- never a header, body, token or variable value.

create table private.api_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  suite_id uuid not null,
  suite_revision integer not null check (suite_revision >= 1),
  environment_id uuid,
  environment_revision integer,
  runner text not null check (runner in ('cloud', 'local')),
  runner_version text,
  trigger text not null default 'manual' check (trigger in ('manual', 'schedule')),
  schedule_id uuid,
  state text not null default 'queued' check (state in ('queued', 'running', 'completed', 'cancelled', 'failed')),
  verdict text check (verdict in ('passed', 'failed', 'needs_attention', 'cancelled')),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  cancel_requested boolean not null default false,
  -- Whether the request in flight had left when the run was cancelled. Null until known.
  cancel_sent boolean,
  last_event_seq bigint not null default 0,
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (workspace_id, id),
  unique (workspace_id, created_by, idempotency_key),
  foreign key (workspace_id, suite_id) references private.api_suites (workspace_id, id) on delete cascade
);
create index api_runs_recent on private.api_runs (workspace_id, created_at desc);
create index api_runs_suite on private.api_runs (workspace_id, suite_id, created_at desc);

-- One row per attempt at a step. `row_index` is the data row (0 for a suite without a data file).
-- outcome 'pending' means the step started and has no result yet; 'unknown' means a write may have happened.
create table private.api_run_steps (
  workspace_id uuid not null,
  run_id uuid not null,
  row_index integer not null default 0 check (row_index >= 0),
  step text not null check (char_length(step) between 1 and 64),
  attempt integer not null default 1 check (attempt >= 1),
  outcome text not null check (outcome in ('pending', 'response', 'config_error', 'transport_error', 'timeout', 'cancelled', 'unknown', 'skipped')),
  status integer check (status between 100 and 599),
  sent boolean not null default false,
  duration_ms integer check (duration_ms >= 0),
  verdict text check (verdict in ('passed', 'failed', 'needs_attention', 'skipped')),
  body_hash text check (body_hash is null or char_length(body_hash) <= 128),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (workspace_id, run_id, row_index, step, attempt),
  foreign key (workspace_id, run_id) references private.api_runs (workspace_id, id) on delete cascade
);

create table private.api_assertion_results (
  workspace_id uuid not null,
  run_id uuid not null,
  row_index integer not null default 0,
  step text not null,
  attempt integer not null default 1,
  idx integer not null check (idx >= 0),
  verdict text not null check (verdict in ('passed', 'failed', 'not_checked')),
  expected jsonb check (expected is null or pg_column_size(expected) <= 2000),
  actual text check (actual is null or char_length(actual) <= 500),
  primary key (workspace_id, run_id, row_index, step, attempt, idx),
  foreign key (workspace_id, run_id) references private.api_runs (workspace_id, id) on delete cascade
);

create table private.api_run_events (
  workspace_id uuid not null,
  run_id uuid not null,
  seq bigint not null check (seq >= 1),
  type text not null check (type in (
    'run_queued', 'run_started', 'run_resumed', 'row_started', 'step_started', 'step_sent', 'step_finished',
    'row_finished', 'cancel_requested', 'run_finished')),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 4096),
  created_at timestamptz not null default now(),
  primary key (workspace_id, run_id, seq),
  foreign key (workspace_id, run_id) references private.api_runs (workspace_id, id) on delete cascade,
  -- A backstop: an event is ids, statuses and timings. These names mean someone put content in it.
  check (data::text !~* '"(body|headers?|authorization|cookie|token|secret|password|value|url)"\s*:')
);

-- Plan 15 (history) may create this table too (LLD section 11). Both use "if not exists" with the same columns.
create table if not exists private.api_artifacts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  run_id uuid,
  object_key text not null,
  media_type text not null,
  sha256 text not null,
  bytes bigint not null check (bytes >= 0),
  expires_at timestamptz,
  redacted boolean not null default true
);

create table private.api_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  run_id uuid not null,
  kind text not null check (kind in ('cloud', 'local')),
  -- WB-EXT-06: the worker looks this up in its handler table, so a new kind of job needs no change here.
  handler text not null default 'suite_run' check (handler ~ '^[a-z][a-z0-9_]{0,62}$'),
  owner uuid references auth.users (id) on delete cascade,
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed', 'cancelled')),
  available_at timestamptz not null default now(),
  lease_until timestamptz,
  attempt integer not null default 0 check (attempt >= 0),
  worker_id text check (worker_id is null or char_length(worker_id) <= 100),
  error_class text check (error_class is null or char_length(error_class) <= 64),
  created_at timestamptz not null default now(),
  check (kind = 'cloud' or owner is not null),
  foreign key (workspace_id, run_id) references private.api_runs (workspace_id, id) on delete cascade
);
create index api_jobs_queue on private.api_jobs (kind, available_at) where state = 'queued';
create unique index api_jobs_one_per_run on private.api_jobs (run_id);

-- Only an approved suite revision runs on a schedule. It repeats every `every_minutes` (5 or more); a window
-- that was missed while nothing ran is run once, not once per missed slot.
create table private.api_schedules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  suite_id uuid not null,
  environment_id uuid,
  every_minutes integer not null check (every_minutes between 5 and 10080),
  enabled boolean not null default true,
  next_run_at timestamptz not null,
  last_run_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, suite_id) references private.api_suites (workspace_id, id) on delete cascade
);
create index api_schedules_due on private.api_schedules (next_run_at) where enabled;

alter table private.api_runs enable row level security;
alter table private.api_run_steps enable row level security;
alter table private.api_assertion_results enable row level security;
alter table private.api_run_events enable row level security;
alter table private.api_artifacts enable row level security;
alter table private.api_jobs enable row level security;
alter table private.api_schedules enable row level security;
revoke all on private.api_runs, private.api_run_steps, private.api_assertion_results, private.api_run_events,
  private.api_artifacts, private.api_jobs, private.api_schedules from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Starting, listing, opening and cancelling a run (people)

create function private.api_run_json(r private.api_runs) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'suiteId', r.suite_id, 'suiteRevision', r.suite_revision, 'environmentId', r.environment_id,
    'environmentRevision', r.environment_revision, 'runner', r.runner, 'trigger', r.trigger, 'state', r.state,
    'verdict', r.verdict, 'cancelRequested', r.cancel_requested, 'cancelSent', r.cancel_sent,
    'lastEventSeq', r.last_event_seq, 'createdAt', r.created_at, 'startedAt', r.started_at, 'finishedAt', r.finished_at,
    'createdByName', r.created_by_name)
$$;

-- Appends one event with the next sequence number. Callers hold the run row lock.
create function private.api_run_event(p_run uuid, p_type text, p_data jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_seq bigint;
  v_ws uuid;
begin
  update private.api_runs set last_event_seq = last_event_seq + 1 where id = p_run returning last_event_seq, workspace_id into v_seq, v_ws;
  insert into private.api_run_events (workspace_id, run_id, seq, type, data) values (v_ws, p_run, v_seq, p_type, coalesce(p_data, '{}'::jsonb));
end $$;

create function private.api_run_create(
  p_workspace uuid, p_suite uuid, p_revision integer, p_environment uuid, p_runner text, p_key text,
  p_trigger text, p_schedule uuid, p_user uuid
) returns private.api_runs
language plpgsql security definer set search_path = '' as $$
declare
  r private.api_runs;
  v_env_rev integer;
begin
  if p_environment is not null then
    select head_revision into v_env_rev from private.api_environments
     where workspace_id = p_workspace and id = p_environment and deleted_at is null;
    if not found then
      raise exception 'That environment does not exist.' using errcode = 'P0002';
    end if;
  end if;
  insert into private.api_runs (workspace_id, suite_id, suite_revision, environment_id, environment_revision, runner,
                                trigger, schedule_id, idempotency_key, created_by, created_by_name)
  values (p_workspace, p_suite, p_revision, p_environment, v_env_rev, p_runner, p_trigger, p_schedule, p_key, p_user,
          private.name_of(p_user))
  on conflict (workspace_id, created_by, idempotency_key) do nothing
  returning * into r;
  if r.id is null then
    select * into r from private.api_runs where workspace_id = p_workspace and created_by = p_user and idempotency_key = p_key;
    return r;
  end if;
  insert into private.api_jobs (workspace_id, run_id, kind, owner)
  values (p_workspace, r.id, p_runner, case when p_runner = 'local' then p_user end);
  perform private.api_run_event(r.id, 'run_queued', jsonb_build_object('runner', p_runner));
  select * into r from private.api_runs where id = r.id;
  return r;
end $$;

create function public.api_run_start(
  p_workspace uuid, p_suite uuid, p_revision integer, p_environment uuid, p_runner text, p_idempotency_key text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.api_suites;
  r private.api_runs;
  v_existing boolean;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  if p_runner not in ('cloud', 'local') then
    raise exception 'The runner is cloud or local.' using errcode = '22023';
  end if;
  if coalesce(p_idempotency_key, '') = '' then
    raise exception 'A run needs an idempotency key.' using errcode = '22023';
  end if;
  select * into s from private.api_suites where workspace_id = p_workspace and id = p_suite and deleted_at is null;
  if not found then
    raise exception 'That suite does not exist.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from private.api_suite_revisions where workspace_id = p_workspace and suite_id = p_suite and revision = p_revision) then
    raise exception 'That revision does not exist.' using errcode = 'P0002';
  end if;
  -- The cloud runs only what a reviewer approved; the Computer may run any revision, as the person who runs it.
  if p_runner = 'cloud' and s.approved_revision is distinct from p_revision then
    raise exception 'Only the approved revision runs in the cloud.' using errcode = '22023';
  end if;
  select exists (select 1 from private.api_runs where workspace_id = p_workspace and created_by = auth.uid() and idempotency_key = p_idempotency_key)
    into v_existing;
  if not v_existing and (select count(*) from private.api_runs where workspace_id = p_workspace and state in ('queued', 'running')) >= 50 then
    raise exception 'Too many runs are waiting. Let some finish first.' using errcode = '22023';
  end if;
  r := private.api_run_create(p_workspace, p_suite, p_revision, p_environment, p_runner, p_idempotency_key, 'manual', null, auth.uid());
  if not v_existing then
    perform private.api_log_event(p_workspace, 'workbench.run.started', 'Started a run of the API suite "' || s.name || '"',
      jsonb_build_object('run', r.id, 'suite', p_suite, 'revision', p_revision, 'runner', p_runner));
  end if;
  return private.api_run_json(r) || jsonb_build_object('deduplicated', v_existing);
end $$;

create function public.api_run_list(p_workspace uuid, p_suite uuid default null, p_before timestamptz default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return coalesce((
    select jsonb_agg(private.api_run_json(x) order by x.created_at desc, x.id)
      from (select * from private.api_runs
             where workspace_id = p_workspace and (p_suite is null or suite_id = p_suite)
               and (p_before is null or created_at < p_before)
             order by created_at desc, id limit least(greatest(coalesce(p_limit, 50), 1), 100)) x), '[]'::jsonb);
end $$;

create function private.api_run_detail(p_workspace uuid, p_run uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'run', private.api_run_json(r),
    'steps', coalesce((select jsonb_agg(jsonb_build_object(
        'rowIndex', s.row_index, 'step', s.step, 'attempt', s.attempt, 'outcome', s.outcome, 'status', s.status, 'sent', s.sent,
        'durationMs', s.duration_ms, 'verdict', s.verdict, 'bodyHash', s.body_hash) order by s.row_index, s.started_at, s.step, s.attempt)
        from (select * from private.api_run_steps where workspace_id = r.workspace_id and run_id = r.id
               order by row_index, started_at limit 2000) s), '[]'::jsonb),
    'assertions', coalesce((select jsonb_agg(jsonb_build_object(
        'rowIndex', a.row_index, 'step', a.step, 'attempt', a.attempt, 'index', a.idx, 'verdict', a.verdict,
        'expected', a.expected, 'actual', a.actual) order by a.row_index, a.step, a.attempt, a.idx)
        from (select * from private.api_assertion_results where workspace_id = r.workspace_id and run_id = r.id
               order by row_index, step, attempt, idx limit 5000) a), '[]'::jsonb))
  from private.api_runs r where r.workspace_id = p_workspace and r.id = p_run
$$;

create function public.api_run_open(p_workspace uuid, p_run uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  v := private.api_run_detail(p_workspace, p_run);
  if v is null then
    raise exception 'That run does not exist.' using errcode = 'P0002';
  end if;
  return v;
end $$;

-- Events after a sequence number, so a reloaded page continues where it stopped.
create function public.api_run_events_after(p_workspace uuid, p_run uuid, p_after_seq bigint default 0, p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r private.api_runs;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  select * into r from private.api_runs where workspace_id = p_workspace and id = p_run;
  if not found then
    raise exception 'That run does not exist.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('run', private.api_run_json(r), 'events', coalesce((
    select jsonb_agg(jsonb_build_object('seq', e.seq, 'type', e.type, 'data', e.data, 'at', e.created_at) order by e.seq)
      from (select * from private.api_run_events
             where workspace_id = p_workspace and run_id = p_run and seq > greatest(coalesce(p_after_seq, 0), 0)
             order by seq limit least(greatest(coalesce(p_limit, 200), 1), 500)) e), '[]'::jsonb));
end $$;

create function public.api_run_cancel(p_workspace uuid, p_run uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r private.api_runs;
  j private.api_jobs;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  select * into r from private.api_runs where workspace_id = p_workspace and id = p_run for update;
  if not found then
    raise exception 'That run does not exist.' using errcode = 'P0002';
  end if;
  if r.state in ('completed', 'cancelled', 'failed') then
    return private.api_run_json(r);
  end if;
  select * into j from private.api_jobs where run_id = p_run for update;
  if j.state = 'queued' then
    -- Nothing started, so nothing left the building.
    update private.api_jobs set state = 'cancelled' where id = j.id;
    update private.api_runs set cancel_requested = true, cancel_sent = false, state = 'cancelled', verdict = 'cancelled', finished_at = now()
     where id = p_run;
    perform private.api_run_event(p_run, 'run_finished', jsonb_build_object('verdict', 'cancelled', 'sent', false));
  else
    update private.api_runs set cancel_requested = true where id = p_run;
    perform private.api_run_event(p_run, 'cancel_requested');
  end if;
  perform private.api_log_event(p_workspace, 'workbench.run.cancelled', 'Cancelled a run',
    jsonb_build_object('run', p_run, 'suite', r.suite_id));
  select * into r from private.api_runs where id = p_run;
  return private.api_run_json(r);
end $$;

-- The last run of the same suite revision and environment revision that passed, and what differs from it.
create function public.api_run_compare(p_workspace uuid, p_run uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r private.api_runs;
  b private.api_runs;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  select * into r from private.api_runs where workspace_id = p_workspace and id = p_run;
  if not found then
    raise exception 'That run does not exist.' using errcode = 'P0002';
  end if;
  select * into b from private.api_runs
   where workspace_id = p_workspace and suite_id = r.suite_id and suite_revision = r.suite_revision
     and environment_id is not distinct from r.environment_id and environment_revision is not distinct from r.environment_revision
     and verdict = 'passed' and id <> r.id and created_at < r.created_at
   order by created_at desc, id limit 1;
  if not found then
    return jsonb_build_object('baseline', null, 'differences', '[]'::jsonb);
  end if;
  return jsonb_build_object('baseline', private.api_run_json(b), 'differences', coalesce((
    with last_step as (
      select distinct on (run_id, row_index, step) * from private.api_run_steps
       where workspace_id = p_workspace and run_id in (r.id, b.id) order by run_id, row_index, step, attempt desc),
    verdicts as (
      select run_id, row_index, step, attempt, string_agg(verdict, ',' order by idx) as v
        from private.api_assertion_results where workspace_id = p_workspace and run_id in (r.id, b.id)
       group by run_id, row_index, step, attempt)
    select jsonb_agg(jsonb_build_object(
        'rowIndex', coalesce(n.row_index, o.row_index), 'step', coalesce(n.step, o.step),
        'status', jsonb_build_array(o.status, n.status), 'outcome', jsonb_build_array(o.outcome, n.outcome),
        'verdict', jsonb_build_array(o.verdict, n.verdict), 'durationMs', jsonb_build_array(o.duration_ms, n.duration_ms),
        'assertions', jsonb_build_array(ov.v, nv.v), 'bodyHash', jsonb_build_array(o.body_hash, n.body_hash))
      order by coalesce(n.row_index, o.row_index), coalesce(n.step, o.step))
      from (select * from last_step where run_id = r.id) n
      full join (select * from last_step where run_id = b.id) o on o.row_index = n.row_index and o.step = n.step
      left join verdicts nv on nv.run_id = n.run_id and nv.row_index = n.row_index and nv.step = n.step and nv.attempt = n.attempt
      left join verdicts ov on ov.run_id = o.run_id and ov.row_index = o.row_index and ov.step = o.step and ov.attempt = o.attempt
     where (o.status, o.outcome, o.verdict, o.body_hash, ov.v) is distinct from (n.status, n.outcome, n.verdict, n.body_hash, nv.v)
  ), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- The queue. Cloud functions are for the service role (the worker); local functions are for the person who owns the job.

create function private.api_job_claim(p_kind text, p_owner uuid, p_workspace uuid, p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j private.api_jobs;
  r private.api_runs;
begin
  -- A lease that ran out puts the job back in the queue; after 3 attempts it fails and the run needs attention.
  update private.api_jobs
     set state = case when attempt >= 3 then 'failed' else 'queued' end,
         error_class = case when attempt >= 3 then 'lease_expired' else error_class end,
         available_at = now(), lease_until = null
   where kind = p_kind and state = 'running' and lease_until < now()
     and (p_workspace is null or workspace_id = p_workspace) and (p_owner is null or owner = p_owner);
  update private.api_runs x set state = 'failed', verdict = 'needs_attention', finished_at = now()
    from private.api_jobs jj where jj.run_id = x.id and jj.state = 'failed' and x.state in ('queued', 'running');

  update private.api_jobs set state = 'running', lease_until = now() + interval '60 seconds', attempt = attempt + 1, worker_id = left(p_worker, 100)
   where id = (
     select q.id from private.api_jobs q
       join public.workspace_settings ws on ws.workspace_id = q.workspace_id and ws.api_workbench
      where q.kind = p_kind and q.state = 'queued' and q.available_at <= now()
        and (p_workspace is null or q.workspace_id = p_workspace) and (p_owner is null or q.owner = p_owner)
      order by q.available_at, q.id for update of q skip locked limit 1)
  returning * into j;
  if not found then
    return null;
  end if;
  select * into r from private.api_runs where id = j.run_id for update;
  if r.cancel_requested then
    update private.api_jobs set state = 'cancelled' where id = j.id;
    update private.api_runs set state = 'cancelled', verdict = 'cancelled', cancel_sent = coalesce(cancel_sent, false), finished_at = now() where id = r.id;
    return null;
  end if;
  update private.api_runs set state = 'running', started_at = coalesce(started_at, now()) where id = r.id;
  perform private.api_run_event(r.id, case when j.attempt = 1 then 'run_started' else 'run_resumed' end, jsonb_build_object('attempt', j.attempt));
  return jsonb_build_object(
    'jobId', j.id, 'runId', r.id, 'workspaceId', j.workspace_id, 'handler', j.handler, 'attempt', j.attempt,
    'leaseUntil', j.lease_until, 'suiteId', r.suite_id, 'suiteRevision', r.suite_revision,
    'environmentId', r.environment_id, 'environmentRevision', r.environment_revision,
    'steps', (select v.steps from private.api_suite_revisions v where v.workspace_id = r.workspace_id and v.suite_id = r.suite_id and v.revision = r.suite_revision),
    'data', (select v.data from private.api_suite_revisions v where v.workspace_id = r.workspace_id and v.suite_id = r.suite_id and v.revision = r.suite_revision),
    'lastEventSeq', (select last_event_seq from private.api_runs where id = r.id),
    -- What earlier attempts already did, so a restart skips finished steps and never repeats a write that may have happened.
    'resume', coalesce((select jsonb_agg(jsonb_build_object('rowIndex', s.row_index, 'step', s.step, 'outcome', s.outcome, 'sent', s.sent))
                         from private.api_run_steps s where s.workspace_id = r.workspace_id and s.run_id = r.id), '[]'::jsonb));
end $$;

-- The one check every worker write passes: this attempt still holds an unexpired lease on a running job.
create function private.api_job_fenced(p_job uuid, p_attempt integer, p_owner uuid) returns private.api_jobs
language plpgsql security definer set search_path = '' as $$
declare j private.api_jobs;
begin
  select * into j from private.api_jobs where id = p_job for update;
  if not found or j.state <> 'running' or j.attempt is distinct from p_attempt or j.lease_until is null or j.lease_until <= now()
     or (p_owner is not null and j.owner is distinct from p_owner) then
    raise exception 'This job is no longer yours.' using errcode = '40001';
  end if;
  return j;
end $$;

create function private.api_job_heartbeat(p_job uuid, p_attempt integer, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j private.api_jobs;
  c boolean;
begin
  j := private.api_job_fenced(p_job, p_attempt, p_owner);
  update private.api_jobs set lease_until = now() + interval '60 seconds' where id = p_job returning lease_until into j.lease_until;
  select cancel_requested into c from private.api_runs where id = j.run_id;
  return jsonb_build_object('leaseUntil', j.lease_until, 'cancelRequested', c);
end $$;

-- p_batch: { events: [{seq?, type, data}], steps: [...], assertions: [...] }. Sequence numbers are given by the database.
create function private.api_job_record(p_job uuid, p_attempt integer, p_owner uuid, p_batch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j private.api_jobs;
  e jsonb;
  s jsonb;
  a jsonb;
begin
  j := private.api_job_fenced(p_job, p_attempt, p_owner);
  if jsonb_array_length(coalesce(p_batch -> 'events', '[]')) > 200 or jsonb_array_length(coalesce(p_batch -> 'steps', '[]')) > 200
     or jsonb_array_length(coalesce(p_batch -> 'assertions', '[]')) > 500 then
    raise exception 'That batch is too large.' using errcode = '22023';
  end if;
  perform 1 from private.api_runs where id = j.run_id for update;
  for s in select * from jsonb_array_elements(coalesce(p_batch -> 'steps', '[]')) loop
    insert into private.api_run_steps (workspace_id, run_id, row_index, step, attempt, outcome, status, sent, duration_ms, verdict, body_hash, finished_at)
    values (j.workspace_id, j.run_id, coalesce((s ->> 'rowIndex')::int, 0), s ->> 'step', coalesce((s ->> 'attempt')::int, 1),
            s ->> 'outcome', (s ->> 'status')::int, coalesce((s ->> 'sent')::boolean, false), (s ->> 'durationMs')::int,
            s ->> 'verdict', s ->> 'bodyHash', case when s ->> 'outcome' <> 'pending' then now() end)
    on conflict (workspace_id, run_id, row_index, step, attempt) do update
      set outcome = excluded.outcome, status = excluded.status, sent = private.api_run_steps.sent or excluded.sent,
          duration_ms = excluded.duration_ms, verdict = excluded.verdict, body_hash = excluded.body_hash, finished_at = excluded.finished_at
      where private.api_run_steps.outcome = 'pending';
  end loop;
  for a in select * from jsonb_array_elements(coalesce(p_batch -> 'assertions', '[]')) loop
    insert into private.api_assertion_results (workspace_id, run_id, row_index, step, attempt, idx, verdict, expected, actual)
    values (j.workspace_id, j.run_id, coalesce((a ->> 'rowIndex')::int, 0), a ->> 'step', coalesce((a ->> 'attempt')::int, 1),
            (a ->> 'index')::int, a ->> 'verdict', a -> 'expected', a ->> 'actual')
    on conflict do nothing;
  end loop;
  for e in select * from jsonb_array_elements(coalesce(p_batch -> 'events', '[]')) loop
    perform private.api_run_event(j.run_id, e ->> 'type', e -> 'data');
  end loop;
  return jsonb_build_object('lastEventSeq', (select last_event_seq from private.api_runs where id = j.run_id));
end $$;

create function private.api_job_finish(p_job uuid, p_attempt integer, p_owner uuid, p_verdict text, p_error_class text, p_cancel_sent boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  j private.api_jobs;
  r private.api_runs;
  v_verdict text;
begin
  j := private.api_job_fenced(p_job, p_attempt, p_owner);
  if p_verdict not in ('passed', 'failed', 'needs_attention', 'cancelled') then
    raise exception 'That verdict is not known.' using errcode = '22023';
  end if;
  select * into r from private.api_runs where id = j.run_id for update;
  v_verdict := case when r.cancel_requested and p_verdict = 'cancelled' then 'cancelled' else p_verdict end;
  update private.api_jobs set state = case when p_error_class is not null then 'failed' else 'done' end,
         error_class = left(p_error_class, 64), lease_until = null where id = p_job;
  update private.api_runs set state = case when v_verdict = 'cancelled' then 'cancelled' when p_error_class is not null then 'failed' else 'completed' end,
         verdict = v_verdict, finished_at = now(),
         cancel_sent = case when v_verdict = 'cancelled' then coalesce(p_cancel_sent, false) else cancel_sent end
   where id = j.run_id;
  perform private.api_run_event(j.run_id, 'run_finished', jsonb_build_object('verdict', v_verdict));
  select * into r from private.api_runs where id = j.run_id;
  return private.api_run_json(r);
end $$;

-- Cloud (service role only).
create function public.api_cloud_job_claim(p_worker text) returns jsonb
language sql security definer set search_path = '' as $$ select private.api_job_claim('cloud', null, null, p_worker) $$;
create function public.api_cloud_job_heartbeat(p_job uuid, p_attempt integer) returns jsonb
language sql security definer set search_path = '' as $$ select private.api_job_heartbeat(p_job, p_attempt, null) $$;
create function public.api_cloud_job_record(p_job uuid, p_attempt integer, p_batch jsonb) returns jsonb
language sql security definer set search_path = '' as $$ select private.api_job_record(p_job, p_attempt, null, p_batch) $$;
create function public.api_cloud_job_finish(p_job uuid, p_attempt integer, p_verdict text, p_error_class text, p_cancel_sent boolean) returns jsonb
language sql security definer set search_path = '' as $$ select private.api_job_finish(p_job, p_attempt, null, p_verdict, p_error_class, p_cancel_sent) $$;

-- Local (the person who owns the job, from the extension).
create function public.api_local_job_claim(p_workspace uuid, p_worker text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return private.api_job_claim('local', auth.uid(), p_workspace, p_worker);
end $$;
create function public.api_local_job_heartbeat(p_workspace uuid, p_job uuid, p_attempt integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return private.api_job_heartbeat(p_job, p_attempt, auth.uid());
end $$;
create function public.api_local_job_record(p_workspace uuid, p_job uuid, p_attempt integer, p_batch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return private.api_job_record(p_job, p_attempt, auth.uid(), p_batch);
end $$;
create function public.api_local_job_finish(p_workspace uuid, p_job uuid, p_attempt integer, p_verdict text, p_error_class text, p_cancel_sent boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return private.api_job_finish(p_job, p_attempt, auth.uid(), p_verdict, p_error_class, p_cancel_sent);
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Schedules

create function public.api_schedule_list(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'suiteId', x.suite_id, 'environmentId', x.environment_id,
      'everyMinutes', x.every_minutes, 'enabled', x.enabled, 'nextRunAt', x.next_run_at, 'lastRunAt', x.last_run_at) order by x.created_at, x.id)
    from private.api_schedules x where x.workspace_id = p_workspace), '[]'::jsonb);
end $$;

create function public.api_schedule_create(p_workspace uuid, p_suite uuid, p_environment uuid, p_every_minutes integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.api_suites;
  v_id uuid;
begin
  perform private.require_workbench_action(p_workspace, 'suite.write');
  if p_every_minutes is null or p_every_minutes < 5 or p_every_minutes > 10080 then
    raise exception 'A schedule repeats every 5 minutes to 7 days.' using errcode = '22023';
  end if;
  select * into s from private.api_suites where workspace_id = p_workspace and id = p_suite and deleted_at is null;
  if not found then
    raise exception 'That suite does not exist.' using errcode = 'P0002';
  end if;
  if s.approved_revision is null then
    raise exception 'Only an approved suite can run on a schedule. Ask a reviewer to approve a revision first.' using errcode = '22023';
  end if;
  if (select count(*) from private.api_schedules where workspace_id = p_workspace) >= 50 then
    raise exception 'A workspace can hold 50 schedules.' using errcode = '22023';
  end if;
  insert into private.api_schedules (workspace_id, suite_id, environment_id, every_minutes, next_run_at, created_by)
  values (p_workspace, p_suite, p_environment, p_every_minutes, now() + make_interval(mins => p_every_minutes), auth.uid())
  returning id into v_id;
  perform private.api_log_event(p_workspace, 'workbench.schedule.created', 'Scheduled the API suite "' || s.name || '"',
    jsonb_build_object('schedule', v_id, 'suite', p_suite, 'everyMinutes', p_every_minutes));
  return (select jsonb_build_object('id', x.id, 'suiteId', x.suite_id, 'environmentId', x.environment_id, 'everyMinutes', x.every_minutes,
      'enabled', x.enabled, 'nextRunAt', x.next_run_at, 'lastRunAt', x.last_run_at) from private.api_schedules x where x.id = v_id);
end $$;

create function public.api_schedule_set_enabled(p_workspace uuid, p_id uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare s private.api_schedules;
begin
  perform private.require_workbench_action(p_workspace, 'suite.write');
  select * into s from private.api_schedules where workspace_id = p_workspace and id = p_id for update;
  if not found then
    raise exception 'That schedule does not exist.' using errcode = 'P0002';
  end if;
  if p_enabled and not exists (select 1 from private.api_suites where workspace_id = p_workspace and id = s.suite_id and approved_revision is not null and deleted_at is null) then
    raise exception 'Only an approved suite can run on a schedule.' using errcode = '22023';
  end if;
  update private.api_schedules set enabled = p_enabled,
         next_run_at = case when p_enabled then now() + make_interval(mins => every_minutes) else next_run_at end
   where id = p_id;
  perform private.api_log_event(p_workspace, 'workbench.schedule.updated', case when p_enabled then 'Turned a schedule on' else 'Turned a schedule off' end,
    jsonb_build_object('schedule', p_id, 'enabled', p_enabled));
end $$;

create function public.api_schedule_delete(p_workspace uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'suite.write');
  delete from private.api_schedules where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(p_workspace, 'workbench.schedule.deleted', 'Deleted a schedule', jsonb_build_object('schedule', p_id));
end $$;

-- Called every minute by the worker loop or pg_cron (service role). A schedule that is due starts one cloud run of the
-- approved revision, then moves to the first slot after now, so a missed window runs once. A suite that is no longer
-- approved switches its schedule off.
create function public.api_schedule_tick() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  s private.api_schedules;
  v_rev integer;
  v_started integer := 0;
  v_next timestamptz;
begin
  for s in
    select x.* from private.api_schedules x
      join public.workspace_settings ws on ws.workspace_id = x.workspace_id and ws.api_workbench
     where x.enabled and x.next_run_at <= now() order by x.next_run_at for update of x skip locked limit 100
  loop
    select approved_revision into v_rev from private.api_suites where workspace_id = s.workspace_id and id = s.suite_id and deleted_at is null;
    v_next := s.next_run_at + make_interval(mins => s.every_minutes * (floor(extract(epoch from (now() - s.next_run_at)) / (s.every_minutes * 60))::int + 1));
    if v_rev is null then
      update private.api_schedules set enabled = false where id = s.id;
      continue;
    end if;
    perform private.api_run_create(s.workspace_id, s.suite_id, v_rev, s.environment_id, 'cloud',
      'schedule:' || s.id || ':' || floor(extract(epoch from s.next_run_at))::bigint, 'schedule', s.id, s.created_by);
    update private.api_schedules set last_run_at = now(), next_run_at = v_next where id = s.id;
    v_started := v_started + 1;
  end loop;
  return v_started;
end $$;

revoke all on function private.api_run_json(private.api_runs), private.api_run_event(uuid, text, jsonb),
  private.api_run_create(uuid, uuid, integer, uuid, text, text, text, uuid, uuid), private.api_run_detail(uuid, uuid),
  private.api_job_claim(text, uuid, uuid, text), private.api_job_fenced(uuid, integer, uuid), private.api_job_heartbeat(uuid, integer, uuid),
  private.api_job_record(uuid, integer, uuid, jsonb), private.api_job_finish(uuid, integer, uuid, text, text, boolean)
  from public, anon, authenticated;

revoke all on function public.api_run_start(uuid, uuid, integer, uuid, text, text), public.api_run_list(uuid, uuid, timestamptz, integer),
  public.api_run_open(uuid, uuid), public.api_run_events_after(uuid, uuid, bigint, integer), public.api_run_cancel(uuid, uuid),
  public.api_run_compare(uuid, uuid), public.api_cloud_job_claim(text), public.api_cloud_job_heartbeat(uuid, integer),
  public.api_cloud_job_record(uuid, integer, jsonb), public.api_cloud_job_finish(uuid, integer, text, text, boolean),
  public.api_local_job_claim(uuid, text), public.api_local_job_heartbeat(uuid, uuid, integer),
  public.api_local_job_record(uuid, uuid, integer, jsonb), public.api_local_job_finish(uuid, uuid, integer, text, text, boolean),
  public.api_schedule_list(uuid), public.api_schedule_create(uuid, uuid, uuid, integer), public.api_schedule_set_enabled(uuid, uuid, boolean),
  public.api_schedule_delete(uuid, uuid), public.api_schedule_tick() from public, anon, authenticated;

grant execute on function public.api_run_start(uuid, uuid, integer, uuid, text, text), public.api_run_list(uuid, uuid, timestamptz, integer),
  public.api_run_open(uuid, uuid), public.api_run_events_after(uuid, uuid, bigint, integer), public.api_run_cancel(uuid, uuid),
  public.api_run_compare(uuid, uuid), public.api_local_job_claim(uuid, text), public.api_local_job_heartbeat(uuid, uuid, integer),
  public.api_local_job_record(uuid, uuid, integer, jsonb), public.api_local_job_finish(uuid, uuid, integer, text, text, boolean),
  public.api_schedule_list(uuid), public.api_schedule_create(uuid, uuid, uuid, integer), public.api_schedule_set_enabled(uuid, uuid, boolean),
  public.api_schedule_delete(uuid, uuid) to authenticated;
grant execute on function public.api_cloud_job_claim(text), public.api_cloud_job_heartbeat(uuid, integer),
  public.api_cloud_job_record(uuid, integer, jsonb), public.api_cloud_job_finish(uuid, integer, text, text, boolean),
  public.api_schedule_tick() to service_role;
