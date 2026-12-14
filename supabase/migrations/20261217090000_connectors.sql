-- Connectors: Jira Cloud (OAuth 2.0 3LO) and MCP server (personal tokens + read-only tools).
-- Run this after 20261216110000_published_ci_and_rollout.sql.

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check
  check (kind in ('members', 'test_cases', 'rules', 'sign_in', 'workspace', 'suites', 'runs', 'retention', 'scans', 'settings', 'ci', 'connectors'));

-- ---------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------

create table if not exists public.connector_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  jira_project_key text,
  jira_project_name text,
  jira_issue_type_id text,
  jira_issue_type_name text,
  jira_priority text,
  jira_field_defaults jsonb not null default '{}' check (jsonb_typeof(jira_field_defaults) = 'object'),
  jira_allowed_roles text[] not null default array['owner', 'admin', 'reviewer', 'tester']::text[],
  jira_attach_screenshot boolean not null default false,
  mcp_enabled boolean not null default false,
  mcp_allowed_tools text[] not null default array['test_cases', 'runs', 'scans']::text[],
  mcp_token_days integer not null default 90 check (mcp_token_days between 1 and 365),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create trigger connector_settings_touch before update on public.connector_settings
  for each row execute function private.touch_updated_at();

create table if not exists private.jira_connections (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  status text not null default 'connected' check (status in ('pending', 'connected', 'needs_reconnect')),
  cloud_id text,
  site_url text,
  site_name text,
  account_name text,
  available_sites jsonb not null default '[]' check (jsonb_typeof(available_sites) = 'array'),
  access_token_enc text not null,
  refresh_token_enc text not null,
  expires_at timestamptz not null,
  token_version integer not null default 1,
  connected_by uuid references auth.users (id) on delete set null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists private.jira_oauth_states (
  state_hash text primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists jira_oauth_states_exp on private.jira_oauth_states (expires_at);

create table if not exists public.jira_issue_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  request_id text not null,
  fingerprint text not null,
  issue_key text,
  issue_url text,
  summary text not null default '',
  source text not null check (source in ('bug_report', 'regression_run')),
  state text not null default 'creating' check (state in ('creating', 'created', 'unknown')),
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (workspace_id, request_id)
);
create index if not exists jira_issue_links_fp on public.jira_issue_links (workspace_id, fingerprint, created_at desc);

create table if not exists private.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  token_hash text not null unique,
  hint text not null,
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists mcp_tokens_ws on private.mcp_tokens (workspace_id, created_at desc);

create table if not exists private.mcp_calls (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  token_id uuid not null references private.mcp_tokens (id) on delete cascade,
  tool text not null,
  ok boolean not null,
  called_at timestamptz not null default now()
);
create index if not exists mcp_calls_rate on private.mcp_calls (token_id, called_at desc);

-- ---------------------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------------------

alter table public.connector_settings enable row level security;
alter table public.jira_issue_links enable row level security;
revoke all on public.connector_settings, public.jira_issue_links from anon, authenticated;

create policy connector_settings_read on public.connector_settings for select to authenticated
  using (private.my_role(workspace_id) is not null);
grant select on public.connector_settings to authenticated;

create policy jira_issue_links_read on public.jira_issue_links for select to authenticated
  using (private.my_role(workspace_id) is not null);
grant select on public.jira_issue_links to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- User-facing RPCs
-- ---------------------------------------------------------------------------------------------------------

create or replace function public.get_connector_settings(p_workspace uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.connector_settings;
  j private.jira_connections;
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select * into s from public.connector_settings where workspace_id = p_workspace;
  select * into j from private.jira_connections where workspace_id = p_workspace;

  return jsonb_build_object(
    'jiraProjectKey', s.jira_project_key,
    'jiraProjectName', s.jira_project_name,
    'jiraIssueTypeId', s.jira_issue_type_id,
    'jiraIssueTypeName', s.jira_issue_type_name,
    'jiraPriority', s.jira_priority,
    'jiraFieldDefaults', coalesce(s.jira_field_defaults, '{}'::jsonb),
    'jiraAllowedRoles', coalesce(to_jsonb(s.jira_allowed_roles), '["owner","admin","reviewer","tester"]'::jsonb),
    'jiraAttachScreenshot', coalesce(s.jira_attach_screenshot, false),
    'mcpEnabled', coalesce(s.mcp_enabled, false),
    'mcpAllowedTools', coalesce(to_jsonb(s.mcp_allowed_tools), '["test_cases","runs","scans"]'::jsonb),
    'mcpTokenDays', coalesce(s.mcp_token_days, 90),
    'jiraConnection', case
      when j.workspace_id is null then jsonb_build_object('status', 'not_connected')
      else jsonb_build_object(
        'status', j.status,
        'siteUrl', j.site_url,
        'siteName', j.site_name,
        'accountName', j.account_name,
        'availableSites', j.available_sites,
        'connectedAt', j.connected_at
      )
    end
  );
end $$;

create or replace function public.save_connector_settings(p_workspace uuid, p_patch jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_days integer;
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);

  if p_patch ? 'mcpTokenDays' then
    v_days := (p_patch ->> 'mcpTokenDays')::integer;
    if v_days < 1 or v_days > 365 then
      raise exception 'MCP token lifetime must be between 1 and 365 days.' using errcode = '22023';
    end if;
  end if;

  if p_patch ? 'jiraAllowedRoles' and not coalesce((p_patch -> 'jiraAllowedRoles') <@ '["owner","admin","reviewer","tester"]'::jsonb, false) then
    raise exception 'Unknown role in the list of who can create issues.' using errcode = '22023';
  end if;
  if p_patch ? 'mcpAllowedTools' and not coalesce((p_patch -> 'mcpAllowedTools') <@ '["test_cases","runs","scans","screenshots"]'::jsonb, false) then
    raise exception 'Unknown AI tool category.' using errcode = '22023';
  end if;

  insert into public.connector_settings (workspace_id, updated_by)
  values (p_workspace, auth.uid())
  on conflict (workspace_id) do nothing;

  update public.connector_settings set
    jira_project_key = case when p_patch ? 'jiraProjectKey' then nullif(btrim(p_patch ->> 'jiraProjectKey'), '') else jira_project_key end,
    jira_project_name = case when p_patch ? 'jiraProjectName' then nullif(btrim(p_patch ->> 'jiraProjectName'), '') else jira_project_name end,
    jira_issue_type_id = case when p_patch ? 'jiraIssueTypeId' then nullif(btrim(p_patch ->> 'jiraIssueTypeId'), '') else jira_issue_type_id end,
    jira_issue_type_name = case when p_patch ? 'jiraIssueTypeName' then nullif(btrim(p_patch ->> 'jiraIssueTypeName'), '') else jira_issue_type_name end,
    jira_priority = case when p_patch ? 'jiraPriority' then nullif(btrim(p_patch ->> 'jiraPriority'), '') else jira_priority end,
    jira_field_defaults = case when p_patch ? 'jiraFieldDefaults' then coalesce(p_patch -> 'jiraFieldDefaults', '{}'::jsonb) else jira_field_defaults end,
    jira_allowed_roles = case when p_patch ? 'jiraAllowedRoles' then array(select jsonb_array_elements_text(p_patch -> 'jiraAllowedRoles')) else jira_allowed_roles end,
    jira_attach_screenshot = case when p_patch ? 'jiraAttachScreenshot' then coalesce((p_patch ->> 'jiraAttachScreenshot')::boolean, false) else jira_attach_screenshot end,
    mcp_enabled = case when p_patch ? 'mcpEnabled' then coalesce((p_patch ->> 'mcpEnabled')::boolean, false) else mcp_enabled end,
    mcp_allowed_tools = case when p_patch ? 'mcpAllowedTools' then array(select jsonb_array_elements_text(p_patch -> 'mcpAllowedTools')) else mcp_allowed_tools end,
    mcp_token_days = coalesce(v_days, mcp_token_days),
    updated_by = auth.uid()
  where workspace_id = p_workspace;

  perform private.log(p_workspace, 'connectors', 'Updated connector settings', '{}'::jsonb);
  return public.get_connector_settings(p_workspace);
end $$;

create or replace function public.create_mcp_token(p_workspace uuid, p_name text)
returns table (id uuid, token text, hint text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_days integer;
  v_token text;
  v_id uuid;
  v_exp timestamptz;
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if btrim(coalesce(p_name, '')) = '' then
    raise exception 'Give this token a name so you remember where it is used.' using errcode = '22023';
  end if;

  v_days := coalesce((select s.mcp_token_days from public.connector_settings s where s.workspace_id = p_workspace), 90);

  v_token := 'bhmcp_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_exp := now() + make_interval(days => v_days);

  insert into private.mcp_tokens (workspace_id, user_id, name, token_hash, hint, expires_at)
  values (p_workspace, auth.uid(), btrim(p_name), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(v_token, 11), v_exp)
  returning mcp_tokens.id into v_id;

  perform private.log(p_workspace, 'connectors', 'Created MCP token ' || btrim(p_name), jsonb_build_object('token', v_id));
  return query select v_id, v_token, left(v_token, 11), v_exp;
end $$;

create or replace function public.list_mcp_tokens(p_workspace uuid)
returns table (
  id uuid,
  name text,
  hint text,
  user_id uuid,
  user_name text,
  created_at timestamptz,
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  is_mine boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  my public.workspace_role;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return query
    select
      t.id, t.name, t.hint, t.user_id, private.name_of(t.user_id),
      t.created_at, t.last_used_at, t.expires_at, t.revoked_at,
      (t.user_id = auth.uid()) as is_mine
    from private.mcp_tokens t
    where t.workspace_id = p_workspace
      and (my in ('owner', 'admin') or t.user_id = auth.uid())
    order by t.revoked_at is not null, t.created_at desc;
end $$;

create or replace function public.revoke_mcp_token(p_workspace uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  t private.mcp_tokens;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select * into t from private.mcp_tokens where workspace_id = p_workspace and id = p_id for update;
  if not found or t.revoked_at is not null then
    raise exception 'This MCP token does not exist or was already revoked.' using errcode = 'P0002';
  end if;
  if t.user_id <> auth.uid() and my not in ('owner', 'admin') then
    raise exception 'You can revoke only your own MCP tokens.' using errcode = '42501';
  end if;
  update private.mcp_tokens set revoked_at = now(), revoked_by = auth.uid() where id = p_id;
  perform private.log(p_workspace, 'connectors', 'Revoked MCP token ' || t.name, jsonb_build_object('token', p_id));
end $$;

create or replace function public.list_jira_issue_links(p_workspace uuid, p_limit integer default 25)
returns setof public.jira_issue_links
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return query
    select * from public.jira_issue_links
    where workspace_id = p_workspace
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 25), 100));
end $$;

revoke all on function
  public.get_connector_settings(uuid),
  public.save_connector_settings(uuid, jsonb),
  public.create_mcp_token(uuid, text),
  public.list_mcp_tokens(uuid),
  public.revoke_mcp_token(uuid, uuid),
  public.list_jira_issue_links(uuid, integer)
from public, anon;

grant execute on function
  public.get_connector_settings(uuid),
  public.save_connector_settings(uuid, jsonb),
  public.create_mcp_token(uuid, text),
  public.list_mcp_tokens(uuid),
  public.revoke_mcp_token(uuid, uuid),
  public.list_jira_issue_links(uuid, integer)
to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Server-only RPCs (service_role) for Jira & MCP Edge Functions
-- ---------------------------------------------------------------------------------------------------------

create or replace function public.jira_create_oauth_state(p_workspace uuid, p_user uuid, p_state_hash text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.jira_oauth_states where expires_at < now();
  insert into private.jira_oauth_states (state_hash, workspace_id, user_id, expires_at)
  values (p_state_hash, p_workspace, p_user, now() + interval '10 minutes');
end $$;

create or replace function public.jira_consume_oauth_state(p_state_hash text)
returns table (workspace_id uuid, user_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  return query
    delete from private.jira_oauth_states
    where state_hash = p_state_hash and expires_at >= now()
    returning jira_oauth_states.workspace_id, jira_oauth_states.user_id;
end $$;

-- Saved project, issue type and field values belong to one Jira site.
create function private.jira_forget_project(p_workspace uuid) returns void
language sql security definer set search_path = '' as $$
  update public.connector_settings set
    jira_project_key = null, jira_project_name = null, jira_issue_type_id = null, jira_issue_type_name = null,
    jira_priority = null, jira_field_defaults = '{}'
  where workspace_id = p_workspace
$$;

create or replace function public.jira_save_connection(
  p_workspace uuid,
  p_user uuid,
  p_status text,
  p_cloud_id text,
  p_site_url text,
  p_site_name text,
  p_account_name text,
  p_available_sites jsonb,
  p_access_enc text,
  p_refresh_enc text,
  p_expires_at timestamptz
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.jira_connections c where c.workspace_id = p_workspace and c.cloud_id is distinct from p_cloud_id) then
    perform private.jira_forget_project(p_workspace);
  end if;

  insert into private.jira_connections (
    workspace_id, status, cloud_id, site_url, site_name, account_name, available_sites,
    access_token_enc, refresh_token_enc, expires_at, token_version, connected_by, connected_at
  )
  values (
    p_workspace, p_status, p_cloud_id, p_site_url, p_site_name, p_account_name, coalesce(p_available_sites, '[]'::jsonb),
    p_access_enc, p_refresh_enc, p_expires_at, 1, p_user, now()
  )
  on conflict (workspace_id) do update set
    status = excluded.status,
    cloud_id = excluded.cloud_id,
    site_url = excluded.site_url,
    site_name = excluded.site_name,
    account_name = excluded.account_name,
    available_sites = excluded.available_sites,
    access_token_enc = excluded.access_token_enc,
    refresh_token_enc = excluded.refresh_token_enc,
    expires_at = excluded.expires_at,
    token_version = private.jira_connections.token_version + 1,
    connected_by = excluded.connected_by,
    connected_at = now(),
    updated_at = now();

  insert into public.activity_log (workspace_id, actor_id, kind, message, detail)
  values (p_workspace, p_user, 'connectors', 'Connected Jira site ' || coalesce(p_site_name, p_site_url, 'pending'), '{}'::jsonb);
end $$;

create or replace function public.jira_get_connection(p_workspace uuid)
returns table (
  workspace_id uuid,
  status text,
  cloud_id text,
  site_url text,
  site_name text,
  account_name text,
  available_sites jsonb,
  access_token_enc text,
  refresh_token_enc text,
  expires_at timestamptz,
  token_version integer
)
language sql security definer set search_path = '' as $$
  select workspace_id, status, cloud_id, site_url, site_name, account_name, available_sites,
         access_token_enc, refresh_token_enc, expires_at, token_version
  from private.jira_connections
  where workspace_id = p_workspace;
$$;

-- Version-checked token save so concurrent refreshes do not overwrite each other.
create or replace function public.jira_save_tokens(
  p_workspace uuid,
  p_expected_version integer,
  p_access_enc text,
  p_refresh_enc text,
  p_expires_at timestamptz,
  p_status text default 'connected'
)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_updated integer;
begin
  update private.jira_connections set
    access_token_enc = coalesce(p_access_enc, access_token_enc),
    refresh_token_enc = coalesce(p_refresh_enc, refresh_token_enc),
    expires_at = coalesce(p_expires_at, expires_at),
    status = p_status,
    token_version = token_version + 1,
    updated_at = now()
  where workspace_id = p_workspace and token_version = p_expected_version;
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end $$;

create or replace function public.jira_choose_site(
  p_workspace uuid,
  p_cloud_id text,
  p_site_url text,
  p_site_name text
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update private.jira_connections set
    cloud_id = p_cloud_id,
    site_url = p_site_url,
    site_name = p_site_name,
    status = 'connected',
    updated_at = now()
  where workspace_id = p_workspace;
end $$;

create or replace function public.jira_disconnect(p_workspace uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.jira_connections where workspace_id = p_workspace;
  insert into public.activity_log (workspace_id, actor_id, kind, message, detail)
  values (p_workspace, p_user, 'connectors', 'Disconnected Jira', '{}'::jsonb);
end $$;

-- Idempotent request reservation for issue creation.
create or replace function public.jira_reserve_request(
  p_workspace uuid,
  p_request_id text,
  p_fingerprint text,
  p_summary text,
  p_source text,
  p_user uuid,
  p_user_name text
)
returns table (already_existed boolean, state text, issue_key text, issue_url text)
language plpgsql security definer set search_path = '' as $$
declare
  v_existing public.jira_issue_links;
  v_count integer;
begin
  -- One reservation at a time per person, so two clicks cannot race past the checks below.
  perform pg_advisory_xact_lock(hashtext(p_user::text));

  select * into v_existing from public.jira_issue_links l
  where l.workspace_id = p_workspace and l.request_id = p_request_id;
  if found then
    return query select true, v_existing.state, v_existing.issue_key, v_existing.issue_url;
    return;
  end if;

  -- Per-user hourly rate limit: at most 30 issues an hour.
  select count(*) into v_count from public.jira_issue_links l
  where l.created_by = p_user and l.created_at > now() - interval '1 hour';
  if v_count >= 30 then
    raise exception 'You have reached the hourly limit of 30 Jira issues. Wait a little before creating another.'
      using errcode = '22023';
  end if;

  insert into public.jira_issue_links (workspace_id, request_id, fingerprint, summary, source, state, created_by, created_by_name)
  values (p_workspace, p_request_id, p_fingerprint, p_summary, p_source, 'creating', p_user, p_user_name);

  return query select false, 'creating'::text, null::text, null::text;
end $$;

-- Jira definitely refused the request, so nothing was created and the same request may be sent again.
create or replace function public.jira_release_request(p_workspace uuid, p_request_id text)
returns void
language sql security definer set search_path = '' as $$
  delete from public.jira_issue_links where workspace_id = p_workspace and request_id = p_request_id and state = 'creating'
$$;

create or replace function public.jira_save_link(
  p_workspace uuid,
  p_request_id text,
  p_state text,
  p_issue_key text,
  p_issue_url text,
  p_user uuid
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.jira_issue_links set
    state = p_state,
    issue_key = p_issue_key,
    issue_url = p_issue_url
  where workspace_id = p_workspace and request_id = p_request_id;

  if p_state = 'created' and p_issue_key is not null then
    insert into public.activity_log (workspace_id, actor_id, kind, message, detail)
    values (p_workspace, p_user, 'connectors', 'Created Jira issue ' || p_issue_key, jsonb_build_object('issueKey', p_issue_key));
  end if;
end $$;

create or replace function public.jira_find_by_fingerprint(p_workspace uuid, p_fingerprint text)
returns table (issue_key text, issue_url text, state text, created_at timestamptz)
language sql security definer set search_path = '' as $$
  select issue_key, issue_url, state, created_at
  from public.jira_issue_links
  where workspace_id = p_workspace and fingerprint = p_fingerprint and state = 'created' and issue_key is not null
  order by created_at desc
  limit 1;
$$;

-- MCP token verification, membership/role check, and 60 calls/min rate limiting.
create or replace function public.mcp_authorize(p_token_hash text, p_tool text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t private.mcp_tokens;
  r public.workspace_role;
  s public.connector_settings;
  v_calls integer;
begin
  select * into t from private.mcp_tokens where token_hash = lower(p_token_hash);
  if not found or t.revoked_at is not null or t.expires_at < now() then
    return jsonb_build_object('ok', false, 'status', 401, 'code', 'invalid_token', 'message', 'This MCP token is invalid, expired, or revoked.');
  end if;

  select role into r from public.workspace_members where workspace_id = t.workspace_id and user_id = t.user_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 403, 'code', 'not_member', 'message', 'You are no longer a member of this workspace.');
  end if;

  select * into s from public.connector_settings where workspace_id = t.workspace_id;
  if not found or not s.mcp_enabled then
    return jsonb_build_object('ok', false, 'status', 403, 'code', 'mcp_disabled', 'message', 'AI tools (MCP) are turned off for this workspace.');
  end if;

  if p_tool is not null and not (p_tool = any(s.mcp_allowed_tools)) then
    return jsonb_build_object('ok', false, 'status', 403, 'code', 'tool_disabled', 'message', 'This tool category is disabled by workspace settings.');
  end if;

  select count(*) into v_calls from private.mcp_calls
  where token_id = t.id and called_at > now() - interval '1 minute';
  if v_calls >= 60 then
    return jsonb_build_object('ok', false, 'status', 429, 'code', 'rate_limited', 'message', 'Rate limit exceeded (60 calls per minute).');
  end if;

  update private.mcp_tokens set last_used_at = now() where id = t.id;
  if p_tool is not null then
    insert into private.mcp_calls (workspace_id, token_id, tool, ok) values (t.workspace_id, t.id, p_tool, true);
  end if;

  return jsonb_build_object(
    'ok', true,
    'workspaceId', t.workspace_id,
    'userId', t.user_id,
    'role', r,
    'allowedTools', to_jsonb(s.mcp_allowed_tools)
  );
end $$;

-- Read-only MCP query functions (always scoped to p_workspace).
create or replace function public.mcp_list_test_cases(p_workspace uuid, p_status text default null, p_text text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb)
  from (
    select id, title, status, revision, updated_at
    from public.test_cases
    where workspace_id = p_workspace and deleted_at is null
      and (p_status is null or status = p_status)
      and (p_text is null or title ilike '%' || p_text || '%')
    order by updated_at desc
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    offset greatest(0, coalesce(p_offset, 0))
  ) x;
$$;

create or replace function public.mcp_get_test_case(p_workspace uuid, p_id text)
returns jsonb
language sql security definer set search_path = '' as $$
  select row_to_json(x)::jsonb
  from (
    select id, title, objective, preconditions, status, revision, published_snapshot, steps, updated_at
    from public.test_cases
    where workspace_id = p_workspace and id = p_id and deleted_at is null
    limit 1
  ) x;
$$;

create or replace function public.mcp_list_suites(p_workspace uuid, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb)
  from (
    select id, name, base_url, items, updated_at
    from public.suites
    where workspace_id = p_workspace and deleted_at is null
    order by name
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    offset greatest(0, coalesce(p_offset, 0))
  ) x;
$$;

create or replace function public.mcp_list_runs(p_workspace uuid, p_suite text default null, p_since timestamptz default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb)
  from (
    select r.id, r.suite_id, s.name as suite_name, r.outcome, r.summary, r.started_at, r.duration_ms,
           private.name_of(r.created_by) as ran_by
    from public.regression_runs r
    left join public.suites s on s.workspace_id = r.workspace_id and s.id = r.suite_id
    where r.workspace_id = p_workspace and r.deleted_at is null
      and (p_since is null or r.started_at >= p_since)
      and (p_suite is null or r.suite_id = p_suite or s.name ilike '%' || p_suite || '%')
    order by r.started_at desc
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    offset greatest(0, coalesce(p_offset, 0))
  ) x;
$$;

create or replace function public.mcp_get_run(p_workspace uuid, p_run_id text)
returns jsonb
language sql security definer set search_path = '' as $$
  select row_to_json(x)::jsonb
  from (
    select id, suite_id, outcome, summary, started_at, duration_ms, private.name_of(created_by) as ran_by, results
    from public.regression_runs
    where workspace_id = p_workspace and id = p_run_id and deleted_at is null
    limit 1
  ) x;
$$;

create or replace function public.mcp_list_scans(p_workspace uuid, p_origin text default null, p_limit integer default 20, p_offset integer default 0)
returns jsonb
language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(row_to_json(x)), '[]'::jsonb)
  from (
    select id, origin, mode, status, issue_count, summary, started_at
    from public.scan_reports
    where workspace_id = p_workspace and deleted_at is null
      and (p_origin is null or origin ilike '%' || p_origin || '%')
    order by started_at desc
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    offset greatest(0, coalesce(p_offset, 0))
  ) x;
$$;

-- The issues themselves are in the report file; the Edge Function reads report_path and adds them.
create or replace function public.mcp_get_scan(p_workspace uuid, p_scan_id text)
returns jsonb
language sql security definer set search_path = '' as $$
  select row_to_json(x)::jsonb
  from (
    select id, origin, target, mode, status, issue_count, summary, started_at, report_path
    from public.scan_reports
    where workspace_id = p_workspace and id = p_scan_id and deleted_at is null
    limit 1
  ) x;
$$;

revoke all on function
  public.jira_create_oauth_state(uuid, uuid, text),
  public.jira_consume_oauth_state(text),
  public.jira_save_connection(uuid, uuid, text, text, text, text, text, jsonb, text, text, timestamptz),
  public.jira_get_connection(uuid),
  public.jira_save_tokens(uuid, integer, text, text, timestamptz, text),
  public.jira_choose_site(uuid, text, text, text),
  public.jira_disconnect(uuid, uuid),
  public.jira_reserve_request(uuid, text, text, text, text, uuid, text),
  public.jira_save_link(uuid, text, text, text, text, uuid),
  public.jira_find_by_fingerprint(uuid, text),
  public.jira_release_request(uuid, text),
  public.mcp_authorize(text, text),
  public.mcp_list_test_cases(uuid, text, text, integer, integer),
  public.mcp_get_test_case(uuid, text),
  public.mcp_list_suites(uuid, integer, integer),
  public.mcp_list_runs(uuid, text, timestamptz, integer, integer),
  public.mcp_get_run(uuid, text),
  public.mcp_list_scans(uuid, text, integer, integer),
  public.mcp_get_scan(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.jira_create_oauth_state(uuid, uuid, text),
  public.jira_consume_oauth_state(text),
  public.jira_save_connection(uuid, uuid, text, text, text, text, text, jsonb, text, text, timestamptz),
  public.jira_get_connection(uuid),
  public.jira_save_tokens(uuid, integer, text, text, timestamptz, text),
  public.jira_choose_site(uuid, text, text, text),
  public.jira_disconnect(uuid, uuid),
  public.jira_reserve_request(uuid, text, text, text, text, uuid, text),
  public.jira_save_link(uuid, text, text, text, text, uuid),
  public.jira_find_by_fingerprint(uuid, text),
  public.jira_release_request(uuid, text),
  public.mcp_authorize(text, text),
  public.mcp_list_test_cases(uuid, text, text, integer, integer),
  public.mcp_get_test_case(uuid, text),
  public.mcp_list_suites(uuid, integer, integer),
  public.mcp_list_runs(uuid, text, timestamptz, integer, integer),
  public.mcp_get_run(uuid, text),
  public.mcp_list_scans(uuid, text, integer, integer),
  public.mcp_get_scan(uuid, text)
to service_role;

-- ---------------------------------------------------------------------------------------------------------
-- Removing a member ends their tokens for good, and history follows the workspace's log retention
-- ---------------------------------------------------------------------------------------------------------

create function private.revoke_member_tokens() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update private.mcp_tokens set revoked_at = now()
  where workspace_id = old.workspace_id and user_id = old.user_id and revoked_at is null;
  return old;
end $$;

create trigger workspace_members_revoke_tokens after delete on public.workspace_members
  for each row execute function private.revoke_member_tokens();

-- A separate job, so this migration does not replace private.apply_retention().
create function private.purge_connector_history() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  calls integer;
  links integer;
begin
  delete from private.mcp_calls c using public.workspace_settings s
  where s.workspace_id = c.workspace_id and s.keep_log_days > 0 and c.called_at < now() - make_interval(days => s.keep_log_days);
  get diagnostics calls = row_count;
  delete from public.jira_issue_links l using public.workspace_settings s
  where s.workspace_id = l.workspace_id and s.keep_log_days > 0 and l.created_at < now() - make_interval(days => s.keep_log_days);
  get diagnostics links = row_count;
  return calls + links;
end $$;

revoke all on function private.jira_forget_project(uuid), private.revoke_member_tokens(), private.purge_connector_history() from public;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('bhramastra-connector-history', '37 3 * * *', 'select private.purge_connector_history()');
  end if;
end $$;
