-- Environment auth profiles (docs/plans/workbench/07-auth-profiles-and-overrides.md, WB-EXT-01).
-- Run this after 20261231100000_api_environments.sql.
-- Profiles store named auth configurations (secret slots only, never values, never nested profiles).

alter table private.api_environment_revisions
  add column auth_profiles jsonb not null default '{}'::jsonb;

create or replace function private.api_auth_ok(p_auth jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_type text := p_auth ->> 'type';
  v_values jsonb := p_auth -> 'values';
begin
  if jsonb_typeof(p_auth) is distinct from 'object' then
    return false;
  end if;
  if v_type = 'none' then
    return (select count(*) from jsonb_object_keys(p_auth)) = 1;
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p_auth) k) is distinct from array['type', 'values'] then
    return false;
  end if;
  if jsonb_typeof(v_values) is distinct from 'object' then
    return false;
  end if;
  if v_type = 'bearer' then
    return coalesce((select array_agg(k order by k) from jsonb_object_keys(v_values) k) = array['token']
       and private.api_secret_slot_ok(v_values -> 'token'), false);
  elsif v_type = 'api_key' then
    return coalesce((select array_agg(k order by k) from jsonb_object_keys(v_values) k) = array['location', 'name', 'value']
       and (v_values ->> 'location') in ('header', 'query')
       and jsonb_typeof(v_values -> 'name') = 'string'
       and char_length(btrim(v_values ->> 'name')) between 1 and 256
       and private.api_secret_slot_ok(v_values -> 'value'), false);
  elsif v_type = 'basic' then
    return coalesce((select array_agg(k order by k) from jsonb_object_keys(v_values) k) = array['password', 'username']
       and jsonb_typeof(v_values -> 'username') = 'string'
       and char_length(v_values ->> 'username') <= 256
       and private.api_secret_slot_ok(v_values -> 'password'), false);
  elsif v_type = 'oauth2' then
    return private.api_oauth2_values_ok(v_values);
  elsif v_type = 'profile' then
    return coalesce((select array_agg(k order by k) from jsonb_object_keys(v_values) k) = array['name']
       and jsonb_typeof(v_values -> 'name') = 'string'
       and (v_values ->> 'name') ~ '^[a-z][a-z0-9_-]{0,39}$', false);
  end if;
  return false;
end $$;

create or replace function private.api_checked_content(p_content jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_content) is distinct from 'object'
     or p_content -> 'format' is distinct from '1'::jsonb
     or jsonb_typeof(p_content -> 'definition') is distinct from 'object'
     or jsonb_typeof(p_content -> 'variables') is distinct from 'array' then
    raise exception 'This is not a saved request.' using errcode = '22023';
  end if;
  if (p_content -> 'definition') ? 'id' or (p_content -> 'definition') ? 'revision' then
    raise exception 'A saved request cannot carry its own id or revision.' using errcode = '22023';
  end if;
  -- coalesce: a missing auth gives null, and `not null` would let it through.
  if not coalesce(private.api_auth_ok(p_content -> 'definition' -> 'auth'), false) then
    raise exception 'Authentication can only name a secret or auth profile (none, bearer, api_key, basic, oauth2 or profile). The value is never saved.' using errcode = '22023';
  end if;
  if not coalesce(private.api_body_ok(p_content -> 'definition' -> 'body'), false) then
    raise exception 'Saved requests can have no body, a text body, a form body, a multipart body or a binary body with file metadata only.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_content -> 'variables') > 100 then
    raise exception 'A request can have 100 variables.' using errcode = '22023';
  end if;
  if octet_length(p_content::text) > 288 * 1024 then
    raise exception 'This request is too large to save.' using errcode = '22023';
  end if;
end $$;

-- Match JavaScript trim whitespace and count supplementary characters as two UTF-16 code units.
create or replace function private.api_profile_text_fits(p_value text, p_min int, p_max int, p_trim boolean) returns boolean
language sql immutable set search_path = '' as $$
  select char_length(value)
         + char_length(regexp_replace(value collate "C", U&'[^\+010000-\+10FFFF]', '', 'g'))
         between p_min and p_max
  from (select case when p_trim then
    btrim(p_value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
  else p_value end as value) fields;
$$;

-- Mirrors packages/api-contracts/src/environment.ts authProfilesSchema (max 20 profiles, 32 KiB, no cycles, secret slots only).
create or replace function private.api_checked_auth_profiles(p_profiles jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_key text;
  v_val jsonb;
  v_values jsonb;
  v_count integer := 0;
begin
  if jsonb_typeof(p_profiles) is distinct from 'object' then
    raise exception 'Auth profiles must be an object.' using errcode = '22023';
  end if;
  for v_key, v_val in select key, value from jsonb_each(p_profiles) loop
    v_count := v_count + 1;
    if v_count > 20 then
      raise exception 'An environment can define up to 20 auth profiles.' using errcode = '22023';
    end if;
    if v_key !~ '^[a-z][a-z0-9_-]{0,39}$' then
      raise exception 'Invalid auth profile name. Use lower-case letters, digits, underscores or hyphens.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_val) is distinct from 'object' or (v_val ->> 'type') = 'profile' then
      raise exception 'An auth profile cannot reference another profile.' using errcode = '22023';
    end if;
    if not coalesce(private.api_auth_ok(v_val), false) then
      raise exception 'Auth profiles must only name secrets (none, bearer, api_key, basic or oauth2). Values are never saved.' using errcode = '22023';
    end if;
    -- Opening a revision must accept every profile that this RPC can save.
    v_values := v_val -> 'values';
    if ((v_val ->> 'type') = 'api_key' and not private.api_profile_text_fits(v_values ->> 'name', 1, 256, true))
       or ((v_val ->> 'type') = 'basic' and not private.api_profile_text_fits(v_values ->> 'username', 0, 256, false))
       or ((v_val ->> 'type') = 'oauth2' and (
         not private.api_profile_text_fits(v_values ->> 'tokenUrl', 1, 2048, true)
         or not private.api_profile_text_fits(v_values ->> 'authUrl',
           case when v_values ->> 'grant' = 'authorization_code' then 1 else 0 end, 2048, true)
         or not private.api_profile_text_fits(v_values ->> 'clientId', 1, 256, true)
         or not private.api_profile_text_fits(v_values ->> 'audience', 0, 256, true)
       )) then
      raise exception 'Invalid auth profile fields.' using errcode = '22023';
    end if;
  end loop;
  if octet_length(p_profiles::text) > 32 * 1024 then
    raise exception 'Auth profiles are too large.' using errcode = '22023';
  end if;
end $$;

create or replace function private.api_env_opened(p_workspace uuid, p_id uuid, p_revision integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e private.api_environments;
  r private.api_environment_revisions;
begin
  select * into e from private.api_environments where workspace_id = p_workspace and id = p_id and deleted_at is null;
  if not found then
    raise exception 'That environment no longer exists.' using errcode = 'P0002';
  end if;
  select * into r from private.api_environment_revisions
   where workspace_id = p_workspace and environment_id = p_id and revision = coalesce(p_revision, e.head_revision);
  if not found then
    raise exception 'That environment revision does not exist.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'id', e.id, 'name', e.name, 'runner', e.runner, 'allowedHosts', to_jsonb(e.allowed_hosts),
    'kind', e.kind, 'disposable', e.disposable,
    'revision', r.revision, 'headRevision', e.head_revision,
    'contentHash', r.content_hash, 'createdAt', r.created_at, 'createdByName', r.created_by_name,
    'values', r.values,
    'authProfiles', r.auth_profiles
  );
end $$;

drop function if exists public.api_environment_save(uuid, uuid, text, text, text[], text, boolean, jsonb, integer);

create or replace function public.api_environment_save(
  p_workspace uuid,
  p_id uuid,
  p_name text,
  p_runner text,
  p_allowed_hosts text[],
  p_kind text,
  p_disposable boolean,
  p_values jsonb,
  p_expected_revision integer default null,
  p_auth_profiles jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_hosts text[];
  v_hash text;
  v_content jsonb;
  v_id uuid;
  v_next integer;
  v_prev private.api_environments;
  v_prev_rev private.api_environment_revisions;
  v_profiles jsonb;
  v_fields text[] := '{}'::text[];
begin
  perform private.require_workbench_action(p_workspace, 'environment.write');
  v_name := private.api_checked_name(p_name);
  if p_runner is null or p_runner not in ('browser', 'companion', 'cloud') then
    raise exception 'Invalid runner choice.' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('local', 'development', 'test', 'staging', 'production') then
    raise exception 'Invalid environment kind.' using errcode = '22023';
  end if;
  if p_disposable is null then
    raise exception 'Say whether this environment is disposable.' using errcode = '22023';
  end if;
  v_hosts := private.api_checked_allowed_hosts(p_allowed_hosts);
  perform private.api_checked_env_values(p_values);
  if p_id is null then
    v_profiles := coalesce(p_auth_profiles, '{}'::jsonb);
  else
    if p_expected_revision is null or p_expected_revision < 1 then
      raise exception 'Say which revision you started from.' using errcode = '22023';
    end if;
    select * into v_prev from private.api_environments where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
    if not found then
      raise exception 'That environment no longer exists.' using errcode = 'P0002';
    end if;

    if p_runner is distinct from v_prev.runner or v_hosts is distinct from v_prev.allowed_hosts then
      perform private.require_workbench_action(p_workspace, 'environment.hosts');
    end if;
    select * into v_prev_rev from private.api_environment_revisions
     where workspace_id = p_workspace and environment_id = p_id and revision = v_prev.head_revision;
    -- Older clients omit this argument. Only an explicit empty object clears saved profiles.
    v_profiles := coalesce(p_auth_profiles, v_prev_rev.auth_profiles);
    if v_profiles is distinct from v_prev_rev.auth_profiles then
      perform private.require_workbench_action(p_workspace, 'secret_ref.write');
    end if;
  end if;

  perform private.api_checked_auth_profiles(v_profiles);
  v_content := jsonb_build_object(
    'name', v_name, 'runner', p_runner, 'allowedHosts', to_jsonb(v_hosts),
    'kind', p_kind, 'disposable', p_disposable, 'values', p_values
  );
  -- Keep the hash of pre-profile revisions comparable when no profiles are saved.
  if v_profiles <> '{}'::jsonb then
    v_content := v_content || jsonb_build_object('authProfiles', v_profiles);
  end if;
  v_hash := private.api_content_hash(v_content);

  if p_id is null then
    if p_runner <> 'browser' or coalesce(array_length(v_hosts, 1), 0) > 0 then
      perform private.require_workbench_action(p_workspace, 'environment.hosts');
    end if;
    if v_profiles <> '{}'::jsonb then
      perform private.require_workbench_action(p_workspace, 'secret_ref.write');
    end if;
    if (select count(*) from private.api_environments where workspace_id = p_workspace and deleted_at is null) >= 100 then
      raise exception 'A workspace can hold up to 100 environments.' using errcode = '22023';
    end if;
    insert into private.api_environments (workspace_id, name, runner, allowed_hosts, kind, disposable, head_revision)
    values (p_workspace, v_name, p_runner, v_hosts, p_kind, p_disposable, 1)
    returning id into v_id;
    insert into private.api_environment_revisions (workspace_id, environment_id, revision, values, auth_profiles, content_hash, created_by, created_by_name)
    values (p_workspace, v_id, 1, p_values, v_profiles, v_hash, auth.uid(), private.name_of(auth.uid()));
    perform private.api_log_event(
      p_workspace,
      'workbench.environment.created',
      'Created the API environment "' || v_name || '"',
      jsonb_build_object('environment', v_id, 'revision', 1)
    );
    return jsonb_build_object('status', 'saved', 'environment', private.api_env_opened(p_workspace, v_id));
  end if;

  if v_hash = v_prev_rev.content_hash then
    return jsonb_build_object('status', 'unchanged', 'environment', private.api_env_opened(p_workspace, p_id));
  end if;
  if v_prev.head_revision <> p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'head', private.api_env_opened(p_workspace, p_id));
  end if;

  if v_name is distinct from v_prev.name then v_fields := array_append(v_fields, 'name'); end if;
  if p_runner is distinct from v_prev.runner then v_fields := array_append(v_fields, 'runner'); end if;
  if v_hosts is distinct from v_prev.allowed_hosts then v_fields := array_append(v_fields, 'allowedHosts'); end if;
  if p_kind is distinct from v_prev.kind then v_fields := array_append(v_fields, 'kind'); end if;
  if p_disposable is distinct from v_prev.disposable then v_fields := array_append(v_fields, 'disposable'); end if;
  if p_values is distinct from v_prev_rev.values then v_fields := array_append(v_fields, 'values'); end if;
  if v_profiles is distinct from v_prev_rev.auth_profiles then v_fields := array_append(v_fields, 'authProfiles'); end if;

  v_next := v_prev.head_revision + 1;
  update private.api_environments
     set name = v_name, runner = p_runner, allowed_hosts = v_hosts, kind = p_kind, disposable = p_disposable, head_revision = v_next
   where workspace_id = p_workspace and id = p_id;
  insert into private.api_environment_revisions (workspace_id, environment_id, revision, values, auth_profiles, content_hash, created_by, created_by_name)
  values (p_workspace, p_id, v_next, p_values, v_profiles, v_hash, auth.uid(), private.name_of(auth.uid()));
  perform private.api_log_event(
    p_workspace,
    'workbench.environment.updated',
    'Saved the API environment "' || v_name || '" (revision ' || v_next || ')',
    jsonb_build_object('environment', p_id, 'revision', v_next, 'fields', to_jsonb(v_fields))
  );
  return jsonb_build_object('status', 'saved', 'environment', private.api_env_opened(p_workspace, p_id));
end $$;

create or replace function public.api_environment_delete(p_workspace uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_env private.api_environments;
begin
  perform private.require_workbench_action(p_workspace, 'environment.write');
  select * into v_env from private.api_environments where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    raise exception 'That environment no longer exists.' using errcode = 'P0002';
  end if;
  if v_env.runner <> 'browser' or coalesce(array_length(v_env.allowed_hosts, 1), 0) > 0 then
    perform private.require_workbench_action(p_workspace, 'environment.hosts');
  end if;
  if exists (
    select 1 from private.api_environment_revisions
    where workspace_id = p_workspace and environment_id = p_id and revision = v_env.head_revision
      and auth_profiles <> '{}'::jsonb
  ) then
    perform private.require_workbench_action(p_workspace, 'secret_ref.write');
  end if;
  update private.api_environments set deleted_at = now(), deleted_by = auth.uid() where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(
    p_workspace,
    'workbench.environment.deleted',
    'Deleted the API environment "' || v_env.name || '"',
    jsonb_build_object('environment', p_id)
  );
end $$;

revoke all on function private.api_auth_ok(jsonb),
  private.api_checked_content(jsonb),
  private.api_profile_text_fits(text, int, int, boolean),
  private.api_checked_auth_profiles(jsonb),
  private.api_env_opened(uuid, uuid, integer)
  from public, anon, authenticated;

revoke all on function public.api_environment_save(uuid, uuid, text, text, text[], text, boolean, jsonb, integer, jsonb)
  from public, anon;
grant execute on function public.api_environment_save(uuid, uuid, text, text, text[], text, boolean, jsonb, integer, jsonb)
  to authenticated;
