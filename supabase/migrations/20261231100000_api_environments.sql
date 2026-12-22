-- Shared API Workbench environments and admin-controlled allowed hosts (docs/plans/workbench/05-environments-and-hosts.md).
-- Run this after 20261231090000_api_roles_and_activity.sql.
-- Values store plain non-credential strings or {secret: name} slots only; secret values never reach the server.

create table private.api_environments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  runner text not null default 'browser' check (runner in ('browser', 'companion', 'cloud')),
  allowed_hosts text[] not null default '{}'::text[],
  kind text not null default 'development' check (kind in ('local', 'development', 'test', 'staging', 'production')),
  disposable boolean not null default false,
  head_revision integer not null default 1 check (head_revision >= 1),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  unique (workspace_id, id)
);
create index api_environments_live on private.api_environments (workspace_id) where deleted_at is null;

create table private.api_environment_revisions (
  workspace_id uuid not null,
  environment_id uuid not null,
  revision integer not null check (revision >= 1),
  values jsonb not null default '[]'::jsonb,
  content_hash text not null,
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  primary key (workspace_id, environment_id, revision),
  foreign key (workspace_id, environment_id) references private.api_environments (workspace_id, id) on delete cascade
);

alter table private.api_environments enable row level security;
alter table private.api_environment_revisions enable row level security;
revoke all on private.api_environments, private.api_environment_revisions from public, anon, authenticated;

create trigger api_environments_write before insert or update on private.api_environments
  for each row execute function private.shared_row_write();
create trigger api_environment_revisions_immutable before update on private.api_environment_revisions
  for each row execute function private.api_revision_immutable();

-- Mirrors packages/api-core/src/credentialNames.ts.
create or replace function private.api_is_credential_name(p_name text) returns boolean
language sql immutable set search_path = '' as $$
  select regexp_replace(
    regexp_replace(coalesce(p_name, ''), '([a-z0-9])([A-Z])', '\1-\2', 'g'),
    '([A-Z])([A-Z][a-z])', '\1-\2', 'g'
  ) ~* '(^|[-_.])([a-z]*(token|secret)|xapikey|apikey|auth|authorization|cookie|credentials?|password|passwd|pwd|secret|token|api[-_]?key|key|signature|sig|jwt|bearer|session|sid|otp|pin)($|[-_.])'
$$;

-- Exact host or *.domain (optional :port). No bare *, schemes, paths or whitespace.
create or replace function private.api_allowed_host_ok(p_pattern text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_raw text := lower(btrim(coalesce(p_pattern, '')));
  v_host text;
  v_port text;
  v_domain text;
  v_labels text[];
  v_label text;
  v_octet text;
begin
  if v_raw = '' or char_length(v_raw) > 253 or v_raw ~ '[\s/?#@\\]' then
    return false;
  end if;
  if left(v_raw, 1) = '[' then
    if position(']' in v_raw) = 0 then return false; end if;
    v_host := split_part(v_raw, ']', 1) || ']';
    v_port := substring(v_raw from char_length(v_host) + 1);
    if v_host !~ '^\[[0-9a-f:]+\]$' then return false; end if;
    if v_port <> '' then
      if left(v_port, 1) <> ':' then return false; end if;
      v_port := substring(v_port from 2);
      if v_port !~ '^\d{1,5}$' or v_port::integer not between 1 and 65535 then return false; end if;
    end if;
    return true;
  end if;

  if position(':' in v_raw) > 0 then
    v_host := split_part(v_raw, ':', 1);
    v_port := substring(v_raw from char_length(v_host) + 2);
    if position(':' in v_port) > 0 then return false; end if;
    if v_port !~ '^\d{1,5}$' or v_port::integer not between 1 and 65535 then return false; end if;
  else
    v_host := v_raw;
  end if;

  if v_host = '' or v_host = '*' then return false; end if;
  if left(v_host, 2) = '*.' then
    v_domain := substring(v_host from 3);
    if position('*' in v_domain) > 0 or position('.' in v_domain) = 0 then return false; end if;
    v_labels := string_to_array(v_domain, '.');
    foreach v_label in array v_labels loop
      if v_label !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' then return false; end if;
    end loop;
    return true;
  end if;
  if position('*' in v_host) > 0 then return false; end if;
  if v_host = 'localhost' then return true; end if;
  if v_host ~ '^\d{1,3}(\.\d{1,3}){3}$' then
    foreach v_octet in array string_to_array(v_host, '.') loop
      if v_octet::integer not between 0 and 255 then return false; end if;
    end loop;
    return true;
  end if;
  v_labels := string_to_array(v_host, '.');
  foreach v_label in array v_labels loop
    if v_label !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' then return false; end if;
  end loop;
  return true;
end $$;

create or replace function private.api_checked_allowed_hosts(p_hosts text[]) returns text[]
language plpgsql immutable set search_path = '' as $$
declare
  v_out text[] := '{}'::text[];
  v_host text;
  v_norm text;
begin
  if p_hosts is null then return v_out; end if;
  if coalesce(array_length(p_hosts, 1), 0) > 100 then
    raise exception 'An environment can list up to 100 allowed hosts.' using errcode = '22023';
  end if;
  foreach v_host in array p_hosts loop
    v_norm := lower(btrim(coalesce(v_host, '')));
    if not private.api_allowed_host_ok(v_norm) then
      raise exception 'Invalid allowed host "%". Use an exact host or *.domain (no bare *).', coalesce(v_host, '') using errcode = '22023';
    end if;
    if not (v_norm = any (v_out)) then
      v_out := array_append(v_out, v_norm);
    end if;
  end loop;
  return v_out;
end $$;

create or replace function private.api_checked_env_values(p_values jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_item jsonb;
  v_keys text[];
  v_seen text[] := '{}'::text[];
  v_key text;
  v_val jsonb;
  v_secret_keys text[];
begin
  if jsonb_typeof(p_values) is distinct from 'array' then
    raise exception 'Environment values must be a list.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_values) > 100 then
    raise exception 'An environment can have up to 100 variables.' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_values) loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Invalid environment variable entry.' using errcode = '22023';
    end if;
    v_keys := (select array_agg(k order by k collate "C") from jsonb_object_keys(v_item) k);
    if v_keys is distinct from array['enabled', 'key', 'value']
       or jsonb_typeof(v_item -> 'enabled') is distinct from 'boolean'
       or jsonb_typeof(v_item -> 'key') is distinct from 'string' then
      raise exception 'Invalid environment variable entry.' using errcode = '22023';
    end if;
    v_key := btrim(v_item ->> 'key');
    if char_length(v_key) not between 1 and 256 or left(v_key, 1) = '$' or v_key = any (v_seen) then
      raise exception 'Use unique variable names (1 to 256 characters, not starting with $).' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_key);
    v_val := v_item -> 'value';
    if jsonb_typeof(v_val) = 'string' then
      if char_length(v_val #>> '{}') > 8192 then
        raise exception 'Variable "%" is too long.', v_key using errcode = '22023';
      end if;
      if private.api_is_credential_name(v_key) and btrim(v_val #>> '{}') <> '' then
        raise exception 'Variable "%" looks like a credential. Use a secret reference instead of saving its value.', v_key using errcode = '22023';
      end if;
    elsif jsonb_typeof(v_val) = 'object' then
      v_secret_keys := (select array_agg(k order by k collate "C") from jsonb_object_keys(v_val) k);
      if v_secret_keys is distinct from array['secret']
         or jsonb_typeof(v_val -> 'secret') is distinct from 'string'
         or (v_val ->> 'secret') !~ '^[a-z][a-z0-9_]{0,39}$' then
        raise exception 'Secret references must contain a valid secret name.' using errcode = '22023';
      end if;
    else
      raise exception 'Invalid value for variable "%".', v_key using errcode = '22023';
    end if;
  end loop;
  if octet_length(p_values::text) > 256 * 1024 then
    raise exception 'Environment values are too large.' using errcode = '22023';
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
    'values', r.values
  );
end $$;

create or replace function public.api_environment_list(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', e.id, 'name', e.name, 'runner', e.runner, 'allowedHosts', to_jsonb(e.allowed_hosts),
        'kind', e.kind, 'disposable', e.disposable,
        'headRevision', e.head_revision, 'updatedAt', e.updated_at,
        'updatedByName', private.name_of(e.updated_by)
      ) order by lower(e.name), e.name, e.id)
      from private.api_environments e
     where e.workspace_id = p_workspace and e.deleted_at is null
  ), '[]'::jsonb);
end $$;

create or replace function public.api_environment_get(p_workspace uuid, p_id uuid, p_revision integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return private.api_env_opened(p_workspace, p_id, p_revision);
end $$;

create or replace function public.api_environment_save(
  p_workspace uuid,
  p_id uuid,
  p_name text,
  p_runner text,
  p_allowed_hosts text[],
  p_kind text,
  p_disposable boolean,
  p_values jsonb,
  p_expected_revision integer default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_hosts text[];
  v_hash text;
  v_id uuid;
  v_next integer;
  v_prev private.api_environments;
  v_prev_hash text;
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
  v_hash := private.api_content_hash(jsonb_build_object(
    'name', v_name, 'runner', p_runner, 'allowedHosts', to_jsonb(v_hosts),
    'kind', p_kind, 'disposable', p_disposable, 'values', p_values
  ));

  if p_id is null then
    if p_runner <> 'browser' or coalesce(array_length(v_hosts, 1), 0) > 0 then
      perform private.require_workbench_action(p_workspace, 'environment.hosts');
    end if;
    if (select count(*) from private.api_environments where workspace_id = p_workspace and deleted_at is null) >= 100 then
      raise exception 'A workspace can hold up to 100 environments.' using errcode = '22023';
    end if;
    insert into private.api_environments (workspace_id, name, runner, allowed_hosts, kind, disposable, head_revision)
    values (p_workspace, v_name, p_runner, v_hosts, p_kind, p_disposable, 1)
    returning id into v_id;
    insert into private.api_environment_revisions (workspace_id, environment_id, revision, values, content_hash, created_by, created_by_name)
    values (p_workspace, v_id, 1, p_values, v_hash, auth.uid(), private.name_of(auth.uid()));
    perform private.api_log_event(
      p_workspace,
      'workbench.environment.created',
      'Created the API environment "' || v_name || '"',
      jsonb_build_object('environment', v_id, 'revision', 1)
    );
    return jsonb_build_object('status', 'saved', 'environment', private.api_env_opened(p_workspace, v_id));
  end if;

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

  select content_hash into v_prev_hash from private.api_environment_revisions
   where workspace_id = p_workspace and environment_id = p_id and revision = v_prev.head_revision;
  if v_hash = v_prev_hash then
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
  if p_values is distinct from (
    select values from private.api_environment_revisions
     where workspace_id = p_workspace and environment_id = p_id and revision = v_prev.head_revision
  ) then
    v_fields := array_append(v_fields, 'values');
  end if;

  v_next := v_prev.head_revision + 1;
  update private.api_environments
     set name = v_name, runner = p_runner, allowed_hosts = v_hosts, kind = p_kind, disposable = p_disposable, head_revision = v_next
   where workspace_id = p_workspace and id = p_id;
  insert into private.api_environment_revisions (workspace_id, environment_id, revision, values, content_hash, created_by, created_by_name)
  values (p_workspace, p_id, v_next, p_values, v_hash, auth.uid(), private.name_of(auth.uid()));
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
  -- Deleting an environment with host restrictions requires admin/owner so restrictions cannot be bypassed.
  if v_env.runner <> 'browser' or coalesce(array_length(v_env.allowed_hosts, 1), 0) > 0 then
    perform private.require_workbench_action(p_workspace, 'environment.hosts');
  end if;
  update private.api_environments set deleted_at = now(), deleted_by = auth.uid() where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(
    p_workspace,
    'workbench.environment.deleted',
    'Deleted the API environment "' || v_env.name || '"',
    jsonb_build_object('environment', p_id)
  );
end $$;

revoke all on function private.api_is_credential_name(text),
  private.api_allowed_host_ok(text),
  private.api_checked_allowed_hosts(text[]),
  private.api_checked_env_values(jsonb),
  private.api_env_opened(uuid, uuid, integer)
  from public, anon, authenticated;

revoke all on function public.api_environment_list(uuid),
  public.api_environment_get(uuid, uuid, integer),
  public.api_environment_save(uuid, uuid, text, text, text[], text, boolean, jsonb, integer),
  public.api_environment_delete(uuid, uuid)
  from public, anon;
grant execute on function public.api_environment_list(uuid),
  public.api_environment_get(uuid, uuid, integer),
  public.api_environment_save(uuid, uuid, text, text, text[], text, boolean, jsonb, integer),
  public.api_environment_delete(uuid, uuid)
  to authenticated;
