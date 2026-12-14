-- TCM-06 & TCM-07: Published revision resolution in CI suites, workspace feature gate, and rollout counters.
-- Run this after 20261216100000_test_case_revisions.sql.

alter table public.workspace_settings
  add column if not exists tcm_enabled boolean not null default true;

-- Rollout health counters (counts only; never step content or secrets).
create table if not exists public.tcm_rollout_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('handoff_failed', 'save_failed', 'publish_failed')),
  created_at timestamptz not null default now()
);
create index if not exists tcm_rollout_events_ws on public.tcm_rollout_events (workspace_id, created_at desc);

alter table public.tcm_rollout_events enable row level security;
revoke all on public.tcm_rollout_events from anon, authenticated;

create or replace function public.record_tcm_event(p_workspace uuid, p_kind text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if p_kind not in ('handoff_failed', 'save_failed', 'publish_failed') then
    raise exception 'Unknown rollout event kind.' using errcode = '22023';
  end if;
  insert into public.tcm_rollout_events (workspace_id, kind) values (p_workspace, p_kind);
end $$;

revoke all on function public.record_tcm_event(uuid, text) from public, anon;
grant execute on function public.record_tcm_event(uuid, text) to authenticated;

-- Update ci_suites so approved revisions stay runnable even while a replacement draft is in progress.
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
          select jsonb_agg(
            case
              when c.status <> 'approved' and c.published_snapshot is not null then
                jsonb_build_object(
                  'id', c.id,
                  'revision', coalesce((c.published_snapshot->>'revision')::integer, c.revision),
                  'title', coalesce(c.published_snapshot->>'title', c.title),
                  'objective', coalesce(c.published_snapshot->>'objective', c.objective),
                  'preconditions', coalesce(c.published_snapshot->>'preconditions', c.preconditions),
                  'steps', coalesce(c.published_snapshot->'steps', c.steps),
                  'dataSets', coalesce(c.published_snapshot->'data_sets', c.data_sets),
                  'mode', item->>'mode',
                  'approvedAt', coalesce(c.published_snapshot->>'decided_at', c.decided_at::text),
                  'recording', c.published_snapshot->'recording',
                  'recordingPath', c.published_snapshot->>'recording_path'
                )
              else
                jsonb_build_object(
                  'id', c.id,
                  'revision', c.revision,
                  'title', c.title,
                  'objective', c.objective,
                  'preconditions', c.preconditions,
                  'steps', c.steps,
                  'dataSets', c.data_sets,
                  'mode', item->>'mode',
                  'approvedAt', c.decided_at,
                  'recording', c.recording,
                  'recordingPath', c.recording_path
                )
            end
            order by (item->>'order')::numeric nulls last
          )
          from jsonb_array_elements(s.items) item
          join public.test_cases c on c.workspace_id = s.workspace_id and c.id = item->>'testCaseId'
          where (c.status = 'approved' or c.published_snapshot is not null)
            and c.deleted_at is null
            and coalesce((item->>'enabled')::boolean, true)
        ), '[]'::jsonb)
      ) order by s.name, s.id)
      from public.suites s where s.workspace_id = w.id and s.deleted_at is null
    ), '[]'::jsonb)
  ) into v_result
  from public.workspaces w where w.id = v_token.workspace_id;
  return v_result;
end;
$$;

revoke all on function public.ci_suites(text) from public, anon, authenticated;
grant execute on function public.ci_suites(text) to service_role;
