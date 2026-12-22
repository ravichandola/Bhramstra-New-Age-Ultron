-- Shared API Workbench history and kept response bodies (docs/plans/workbench/15-history-and-kept-bodies.md).
-- Run this after 20261231120000_api_saved_request_assertions.sql.
-- History is local by default. A person shares one entry on purpose. The request snapshot passes the same check as a
-- saved request (secrets are names only). A body is stored only when the workspace retention is above 0 days and the
-- sender asks for it; the body itself lives in Storage and this database holds only a reference with an expiry.

-- Created here with `if not exists` so this and the hosted-secrets migration can be applied in either order.
alter table public.workspace_settings
  add column if not exists api_retention_days int not null default 0 check (api_retention_days between 0 and 90);

create table private.api_history (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  content jsonb not null,
  status integer check (status is null or status between 100 and 599),
  timings jsonb not null default '{}'::jsonb check (jsonb_typeof(timings) = 'object' and octet_length(timings::text) <= 2048),
  runner text not null check (runner in ('browser', 'companion', 'cloud')),
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index api_history_recent on private.api_history (workspace_id, created_at desc, id);

-- A reference to the stored body. The bytes are in Storage; deleting the row hides the body at once and a sweep
-- removes the object. Never holds the body itself.
create table private.api_history_bodies (
  history_id uuid primary key references private.api_history (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  storage_path text not null check (char_length(storage_path) between 1 and 512),
  size_bytes bigint not null check (size_bytes >= 0),
  content_type text not null check (char_length(content_type) <= 200),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index api_history_bodies_expiry on private.api_history_bodies (expires_at);

alter table private.api_history enable row level security;
alter table private.api_history_bodies enable row level security;
revoke all on private.api_history, private.api_history_bodies from public, anon, authenticated;

create or replace function public.api_history_share(
  p_workspace uuid,
  p_content jsonb,
  p_status integer,
  p_timings jsonb,
  p_runner text,
  p_include_body boolean default false,
  p_body_ref jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_days integer;
  v_path text;
  v_size bigint;
  v_type text;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  perform private.api_checked_content(p_content);
  if p_runner is null or p_runner not in ('browser', 'companion', 'cloud') then
    raise exception 'Say which runner sent this request.' using errcode = '22023';
  end if;
  if p_status is not null and p_status not between 100 and 599 then
    raise exception 'That is not a status code.' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_timings, '{}'::jsonb)) is distinct from 'object' or octet_length(coalesce(p_timings, '{}'::jsonb)::text) > 2048 then
    raise exception 'The timings are not valid.' using errcode = '22023';
  end if;
  if (select count(*) from private.api_history where workspace_id = p_workspace) >= 1000 then
    raise exception 'Shared history holds 1000 entries. Delete some before sharing more.' using errcode = '22023';
  end if;

  select s.api_retention_days into v_days from public.workspace_settings s where s.workspace_id = p_workspace;
  if coalesce(p_include_body, false) then
    if coalesce(v_days, 0) <= 0 then
      raise exception 'Response bodies are not stored in this workspace. An admin can allow it in the workspace settings.' using errcode = '22023';
    end if;
    if jsonb_typeof(p_body_ref) is distinct from 'object' then
      raise exception 'The response body was not uploaded, so it cannot be shared.' using errcode = '22023';
    end if;
    v_path := p_body_ref ->> 'path';
    v_type := coalesce(p_body_ref ->> 'contentType', 'application/octet-stream');
    if jsonb_typeof(p_body_ref -> 'size') is distinct from 'number' then
      raise exception 'The response body was not uploaded, so it cannot be shared.' using errcode = '22023';
    end if;
    v_size := (p_body_ref ->> 'size')::bigint;
    if v_path is null or v_path not like p_workspace::text || '/api-history/%' or v_path like '%..%'
       or v_size < 0 or v_size > 25 * 1024 * 1024 or char_length(v_type) > 200 then
      raise exception 'The response body reference is not valid.' using errcode = '22023';
    end if;
  elsif p_body_ref is not null and p_body_ref <> 'null'::jsonb then
    raise exception 'Tick "Include the response body" to share a body.' using errcode = '22023';
  end if;

  insert into private.api_history (workspace_id, content, status, timings, runner, created_by, created_by_name)
  values (p_workspace, p_content, p_status, coalesce(p_timings, '{}'::jsonb), p_runner, auth.uid(), private.name_of(auth.uid()))
  returning id into v_id;
  if v_path is not null then
    insert into private.api_history_bodies (history_id, workspace_id, storage_path, size_bytes, content_type, expires_at)
    values (v_id, p_workspace, v_path, v_size, v_type, now() + make_interval(days => v_days));
  end if;
  perform private.api_log_event(p_workspace, 'workbench.history.shared', 'Shared an API history entry',
    jsonb_build_object('history', v_id, 'body', v_path is not null));
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.api_history_list(p_workspace uuid, p_before timestamptz default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', x.id, 'method', x.content -> 'definition' ->> 'method', 'url', x.content -> 'definition' ->> 'url',
        'status', x.status, 'timings', x.timings, 'runner', x.runner, 'createdAt', x.created_at,
        'createdByName', x.created_by_name, 'mine', x.created_by is not distinct from auth.uid(),
        'bodyState', case when b.history_id is null then 'none' when b.expires_at <= now() then 'expired' else 'kept' end
      ) order by x.created_at desc, x.id)
      from (select * from private.api_history
             where workspace_id = p_workspace and (p_before is null or created_at < p_before)
             order by created_at desc, id limit least(greatest(coalesce(p_limit, 50), 1), 100)) x
      left join private.api_history_bodies b on b.history_id = x.id), '[]'::jsonb);
end $$;

create or replace function public.api_history_get(p_workspace uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  h private.api_history;
  b private.api_history_bodies;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  select * into h from private.api_history where workspace_id = p_workspace and id = p_id;
  if not found then
    raise exception 'That history entry no longer exists.' using errcode = 'P0002';
  end if;
  select * into b from private.api_history_bodies where history_id = p_id;
  return jsonb_build_object(
    'id', h.id, 'content', h.content, 'status', h.status, 'timings', h.timings, 'runner', h.runner,
    'createdAt', h.created_at, 'createdByName', h.created_by_name,
    'body', case when b.history_id is null then null else jsonb_build_object(
      'path', case when b.expires_at <= now() then null else b.storage_path end,
      'size', b.size_bytes, 'contentType', b.content_type, 'expiresAt', b.expires_at, 'expired', b.expires_at <= now()) end);
end $$;

create or replace function public.api_history_delete(p_workspace uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid;
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  select created_by into v_owner from private.api_history where workspace_id = p_workspace and id = p_id for update;
  if not found then
    raise exception 'That history entry no longer exists.' using errcode = 'P0002';
  end if;
  if v_owner is distinct from auth.uid() then
    -- Another person's entry: only who may change workspace settings (owner, admin).
    begin
      perform private.require_workbench_action(p_workspace, 'settings.write');
    exception when insufficient_privilege then
      raise exception 'You can delete your own history entries. An admin can delete any.' using errcode = '42501';
    end;
  end if;
  delete from private.api_history where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(p_workspace, 'workbench.history.deleted', 'Deleted an API history entry',
    jsonb_build_object('history', p_id));
end $$;

-- What the share dialog needs to know: may a body be stored here, and for how long.
create or replace function public.api_history_settings(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return jsonb_build_object('retentionDays',
    coalesce((select s.api_retention_days from public.workspace_settings s where s.workspace_id = p_workspace), 0));
end $$;

revoke all on function public.api_history_settings(uuid) from public, anon;
grant execute on function public.api_history_settings(uuid) to authenticated;

revoke all on function public.api_history_share(uuid, jsonb, integer, jsonb, text, boolean, jsonb),
  public.api_history_list(uuid, timestamptz, integer),
  public.api_history_get(uuid, uuid),
  public.api_history_delete(uuid, uuid)
  from public, anon;
grant execute on function public.api_history_share(uuid, jsonb, integer, jsonb, text, boolean, jsonb),
  public.api_history_list(uuid, timestamptz, integer),
  public.api_history_get(uuid, uuid),
  public.api_history_delete(uuid, uuid)
  to authenticated;
