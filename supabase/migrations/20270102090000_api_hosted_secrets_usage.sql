-- API Workbench hosted secrets, usage metering, retention and proof of domain control
-- (docs/plans/workbench/14-hosted-secrets-usage-retention.md). Run this after 20261231120000_api_saved_request_assertions.sql.
--
-- Secret values live only in Supabase Vault. They go in through api_secret_set and come out only through
-- public.api_secret_resolve, which only the service role can run (the hosted worker, plans 09 and 12).
-- No RPC an admin or tester can run returns a value; supabase/tests/apiHostedSecrets.test.ts scans for that.

do $$
begin
  -- Supabase Vault ships with the platform. A plain Postgres (the PGlite tests) does not have it.
  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create extension if not exists supabase_vault;
  end if;
end $$;

-- The only three doors to Vault. Tests that run without Vault replace these three functions with a fake; nothing
-- else in this file names the vault schema. The errors are generic on purpose: they must never carry a value.
create or replace function private.api_vault_put(p_name text, p_value text, p_existing uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_existing is null then
    select vault.create_secret(p_value, p_name, 'Bhramastra API Workbench') into v_id;
  else
    perform vault.update_secret(p_existing, p_value);
    v_id := p_existing;
  end if;
  return v_id;
end $$;

create or replace function private.api_vault_get(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_value text;
begin
  select decrypted_secret into v_value from vault.decrypted_secrets where id = p_id;
  return v_value;
end $$;

create or replace function private.api_vault_remove(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = p_id;
end $$;

-- Which secret names a hosted run may use, per environment. The value is only in Vault.
create table private.api_secret_refs (
  workspace_id uuid not null,
  environment_id uuid not null,
  key text not null check (char_length(key) between 1 and 200 and key !~ '[[:cntrl:]]'),
  vault_secret_id uuid not null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, environment_id, key),
  foreign key (workspace_id, environment_id) references private.api_environments (workspace_id, id) on delete cascade
);

-- One line per resolution by the worker: the name and the run, never the value.
create table private.api_secret_resolutions (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  environment_id uuid not null,
  key text not null,
  run_id uuid,
  resolved_at timestamptz not null default now()
);
create index api_secret_resolutions_workspace on private.api_secret_resolutions (workspace_id, resolved_at desc);

create table private.api_usage (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  day date not null,
  sends bigint not null default 0 check (sends >= 0),
  run_seconds bigint not null default 0 check (run_seconds >= 0),
  stored_bytes bigint not null default 0 check (stored_bytes >= 0),
  primary key (workspace_id, day)
);

-- Proof that the workspace controls a host, to raise the per-host rate limit (plan 09).
create table private.api_domain_proofs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  host text not null check (char_length(host) between 3 and 253),
  token text not null,
  status text not null default 'pending' check (status in ('pending', 'verified', 'failed')),
  method text check (method in ('dns', 'well-known')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  verified_at timestamptz,
  expires_at timestamptz,
  unique (workspace_id, host)
);

alter table private.api_secret_refs enable row level security;
alter table private.api_secret_resolutions enable row level security;
alter table private.api_usage enable row level security;
alter table private.api_domain_proofs enable row level security;
revoke all on private.api_secret_refs, private.api_secret_resolutions, private.api_usage, private.api_domain_proofs
  from public, anon, authenticated;

alter table public.workspace_settings
  add column api_retention_days integer not null default 0 check (api_retention_days between 0 and 90);

create or replace function private.api_retention_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.api_log_event(
    new.workspace_id,
    'workbench.settings.updated',
    'Changed how long API response bodies are kept to ' || new.api_retention_days || ' days',
    jsonb_build_object('fields', jsonb_build_array('api_retention_days'), 'days', new.api_retention_days)
  );
  return new;
end $$;

create trigger api_retention_changed
  after update of api_retention_days on public.workspace_settings
  for each row when (old.api_retention_days is distinct from new.api_retention_days)
  execute function private.api_retention_changed();

-- Secrets: set, list names, delete. Admin or owner only. Nothing here returns a value.

create or replace function private.api_secret_key_checked(p_key text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_key text := btrim(coalesce(p_key, ''));
begin
  if char_length(v_key) not between 1 and 200 or v_key ~ '[[:cntrl:]]' then
    raise exception 'A secret name is 1 to 200 characters, with no control characters.' using errcode = '22023';
  end if;
  return v_key;
end $$;

create or replace function private.api_live_environment(p_workspace uuid, p_environment uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  perform 1 from private.api_environments where workspace_id = p_workspace and id = p_environment and deleted_at is null;
  if not found then
    raise exception 'That environment no longer exists.' using errcode = 'P0002';
  end if;
end $$;

create or replace function public.api_secret_set(p_workspace uuid, p_environment uuid, p_key text, p_value text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_existing uuid;
  v_id uuid;
  v_at timestamptz := now();
begin
  perform private.require_workbench_action(p_workspace, 'secret_ref.write');
  v_key := private.api_secret_key_checked(p_key);
  if p_value is null or p_value = '' then
    raise exception 'Enter a value to store.' using errcode = '22023';
  end if;
  if octet_length(p_value) > 65536 then
    raise exception 'A secret value can be 64 KB at most.' using errcode = '22023';
  end if;
  perform private.api_live_environment(p_workspace, p_environment);

  select vault_secret_id into v_existing from private.api_secret_refs
   where workspace_id = p_workspace and environment_id = p_environment and key = v_key for update;
  begin
    v_id := private.api_vault_put('api:' || p_workspace || ':' || p_environment || ':' || v_key, p_value, v_existing);
  exception when others then
    -- Never pass the original message on: it could carry the value.
    raise exception 'The secret could not be stored. Try again in a moment.' using errcode = 'XX000';
  end;

  insert into private.api_secret_refs (workspace_id, environment_id, key, vault_secret_id, updated_by, updated_at)
  values (p_workspace, p_environment, v_key, v_id, auth.uid(), v_at)
  on conflict (workspace_id, environment_id, key)
  do update set vault_secret_id = excluded.vault_secret_id, updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  perform private.api_log_event(
    p_workspace,
    'workbench.secret.set',
    case when v_existing is null then 'Set the hosted secret "' else 'Replaced the hosted secret "' end || v_key || '"',
    jsonb_build_object('environment', p_environment, 'key', v_key, 'replaced', v_existing is not null)
  );
  return jsonb_build_object('key', v_key, 'hasValue', true, 'updatedAt', v_at);
end $$;

create or replace function public.api_secret_list(p_workspace uuid, p_environment uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'secret_ref.write');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'key', r.key, 'hasValue', r.vault_secret_id is not null, 'updatedAt', r.updated_at,
        'updatedByName', private.name_of(r.updated_by)) order by r.key)
      from private.api_secret_refs r
     where r.workspace_id = p_workspace and r.environment_id = p_environment), '[]'::jsonb);
end $$;

create or replace function public.api_secret_delete(p_workspace uuid, p_environment uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_id uuid;
begin
  perform private.require_workbench_action(p_workspace, 'secret_ref.write');
  v_key := private.api_secret_key_checked(p_key);
  delete from private.api_secret_refs
   where workspace_id = p_workspace and environment_id = p_environment and key = v_key
  returning vault_secret_id into v_id;
  if not found then
    raise exception 'That secret no longer exists.' using errcode = 'P0002';
  end if;
  begin
    perform private.api_vault_remove(v_id);
  exception when others then
    raise exception 'The secret could not be removed. Try again in a moment.' using errcode = 'XX000';
  end;
  perform private.api_log_event(
    p_workspace,
    'workbench.secret.deleted',
    'Deleted the hosted secret "' || v_key || '"',
    jsonb_build_object('environment', p_environment, 'key', v_key)
  );
end $$;

-- The one function that returns values. Service role only: the hosted worker calls it for one run. It logs the
-- names it resolved and the run, and returns the names it could not find so the run can stop before sending.
create or replace function public.api_secret_resolve(p_workspace uuid, p_environment uuid, p_run uuid, p_keys text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_values jsonb := '{}'::jsonb;
  v_missing text[] := '{}'::text[];
  v_key text;
  v_id uuid;
  v_value text;
begin
  if (select api_workbench from public.workspace_settings where workspace_id = p_workspace) is distinct from true then
    raise exception 'API Workbench is disabled for this workspace.' using errcode = '42501';
  end if;
  for v_key in select distinct k from unnest(coalesce(p_keys, '{}'::text[])) as k loop
    select vault_secret_id into v_id from private.api_secret_refs
     where workspace_id = p_workspace and environment_id = p_environment and key = v_key;
    v_value := case when v_id is null then null else private.api_vault_get(v_id) end;
    if v_value is null then
      v_missing := v_missing || v_key;
    else
      v_values := v_values || jsonb_build_object(v_key, v_value);
      insert into private.api_secret_resolutions (workspace_id, environment_id, key, run_id)
      values (p_workspace, p_environment, v_key, p_run);
    end if;
    v_id := null;
  end loop;
  return jsonb_build_object('values', v_values, 'missing', to_jsonb(v_missing));
end $$;

-- Usage: the gateway and the worker add to today's row (service role). Admins read it.

create or replace function public.api_usage_add(
  p_workspace uuid,
  p_sends bigint default 0,
  p_run_seconds bigint default 0,
  p_stored_bytes bigint default 0,
  p_day date default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_keep integer;
begin
  if least(coalesce(p_sends, 0), coalesce(p_run_seconds, 0), coalesce(p_stored_bytes, 0)) < 0 then
    raise exception 'Usage can only go up.' using errcode = '22023';
  end if;
  select api_retention_days into v_keep from public.workspace_settings where workspace_id = p_workspace;
  if not found then
    raise exception 'That workspace does not exist.' using errcode = 'P0002';
  end if;
  insert into private.api_usage (workspace_id, day, sends, run_seconds, stored_bytes)
  values (p_workspace, coalesce(p_day, (now() at time zone 'utc')::date), coalesce(p_sends, 0), coalesce(p_run_seconds, 0),
          -- With retention 0 nothing is kept, so no stored bytes are counted.
          case when v_keep = 0 then 0 else coalesce(p_stored_bytes, 0) end)
  on conflict (workspace_id, day) do update
    set sends = private.api_usage.sends + excluded.sends,
        run_seconds = private.api_usage.run_seconds + excluded.run_seconds,
        stored_bytes = private.api_usage.stored_bytes + excluded.stored_bytes;
end $$;

create or replace function public.api_usage_list(p_workspace uuid, p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'settings.write');
  return coalesce((
    select jsonb_agg(jsonb_build_object('day', u.day, 'sends', u.sends, 'runSeconds', u.run_seconds,
                                        'storedBytes', u.stored_bytes) order by u.day desc)
      from private.api_usage u
     where u.workspace_id = p_workspace
       and u.day > (now() at time zone 'utc')::date - least(greatest(coalesce(p_days, 30), 1), 366)), '[]'::jsonb);
end $$;

-- Retention: admins choose how long kept response bodies stay. 0 means they are not kept.

create or replace function public.api_retention_get(p_workspace uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'settings.write');
  return (select api_retention_days from public.workspace_settings where workspace_id = p_workspace);
end $$;

create or replace function public.api_retention_set(p_workspace uuid, p_days integer) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'settings.write');
  if p_days is null or p_days not between 0 and 90 then
    raise exception 'Keep response bodies for 0 to 90 days.' using errcode = '22023';
  end if;
  update public.workspace_settings set api_retention_days = p_days where workspace_id = p_workspace;
  return p_days;
end $$;

-- Deletes kept bodies older than each workspace's setting. Plan 15 creates private.api_artifacts
-- (workspace_id uuid, created_at timestamptz, bytes bigint); until then there is nothing to delete. The worker
-- removes the stored objects for the rows reported back. p_now is a parameter so tests can use a fake clock.
create or replace function public.api_retention_cleanup(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_rows bigint := 0;
  v_bytes bigint := 0;
begin
  if to_regclass('private.api_artifacts') is null then
    return jsonb_build_object('deleted', 0, 'bytes', 0);
  end if;
  execute $q$
    with gone as (
      delete from private.api_artifacts a
        using public.workspace_settings s
       where s.workspace_id = a.workspace_id
         and a.created_at < $1 - make_interval(days => s.api_retention_days)
      returning a.bytes)
    select count(*), coalesce(sum(bytes), 0) from gone
  $q$ into v_rows, v_bytes using p_now;
  return jsonb_build_object('deleted', v_rows, 'bytes', v_bytes);
end $$;

-- Proof of domain control. The admin starts, adds the record, and the gateway reports what it found.

create or replace function private.api_host_checked(p_host text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_host text := lower(btrim(coalesce(p_host, '')));
begin
  if v_host !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
     or char_length(v_host) > 253 or v_host ~ '^[0-9.]+$' then
    raise exception 'Enter a host name such as api.example.com, without a scheme or port.' using errcode = '22023';
  end if;
  return v_host;
end $$;

create or replace function private.api_domain_proof_json(p private.api_domain_proofs) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id,
    'host', p.host,
    'status', case when p.status = 'verified' and p.expires_at <= now() then 'expired' else p.status end,
    'method', p.method,
    'verifiedAt', p.verified_at,
    'expiresAt', p.expires_at,
    'txtName', '_bhramastra-verify.' || p.host,
    'txtValue', 'bhramastra-verify=' || p.token,
    'wellKnownUrl', 'https://' || p.host || '/.well-known/bhramastra-verify.txt',
    'wellKnownBody', 'bhramastra-verify=' || p.token)
$$;

create or replace function public.api_domain_proof_start(p_workspace uuid, p_host text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_host text;
  p private.api_domain_proofs;
begin
  perform private.require_workbench_action(p_workspace, 'environment.hosts');
  v_host := private.api_host_checked(p_host);
  select * into p from private.api_domain_proofs where workspace_id = p_workspace and host = v_host for update;
  if found and p.status = 'verified' and p.expires_at > now() then
    return private.api_domain_proof_json(p);
  end if;
  if found then
    -- A new attempt gets a new token.
    update private.api_domain_proofs
       set token = replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), status = 'pending',
           method = null, verified_at = null, expires_at = null, checked_at = null
     where id = p.id returning * into p;
  else
    insert into private.api_domain_proofs (workspace_id, host, token, created_by)
    values (p_workspace, v_host, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), auth.uid())
    returning * into p;
  end if;
  perform private.api_log_event(p_workspace, 'workbench.domain.proof_started',
    'Started proving control of ' || v_host, jsonb_build_object('host', v_host));
  return private.api_domain_proof_json(p);
end $$;

create or replace function public.api_domain_proof_list(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'environment.hosts');
  return coalesce((select jsonb_agg(private.api_domain_proof_json(p) order by p.host)
                     from private.api_domain_proofs p where p.workspace_id = p_workspace), '[]'::jsonb);
end $$;

create or replace function public.api_domain_proof_remove(p_workspace uuid, p_host text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_host text;
begin
  perform private.require_workbench_action(p_workspace, 'environment.hosts');
  v_host := private.api_host_checked(p_host);
  delete from private.api_domain_proofs where workspace_id = p_workspace and host = v_host;
  if not found then
    raise exception 'That host is not on the list.' using errcode = 'P0002';
  end if;
  perform private.api_log_event(p_workspace, 'workbench.domain.proof_removed',
    'Removed the proof of control for ' || v_host, jsonb_build_object('host', v_host));
end $$;

-- Service role: the gateway looked the record up (through its destination guard) and reports the result.
-- A pass verifies the host for 30 days. A failure on a host that was verified leaves the proof to run out.
create or replace function public.api_domain_proof_record(p_workspace uuid, p_host text, p_ok boolean, p_method text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_host text := lower(btrim(coalesce(p_host, '')));
  p private.api_domain_proofs;
begin
  if p_ok and p_method is distinct from 'dns' and p_method is distinct from 'well-known' then
    raise exception 'Say how the host was verified: dns or well-known.' using errcode = '22023';
  end if;
  select * into p from private.api_domain_proofs where workspace_id = p_workspace and host = v_host for update;
  if not found then
    raise exception 'That host is not waiting for proof.' using errcode = 'P0002';
  end if;
  if p_ok then
    update private.api_domain_proofs
       set status = 'verified', method = p_method, checked_at = now(), verified_at = now(), expires_at = now() + interval '30 days'
     where id = p.id returning * into p;
  else
    update private.api_domain_proofs
       set status = case when status = 'verified' and expires_at > now() then status else 'failed' end, checked_at = now()
     where id = p.id returning * into p;
  end if;
  return private.api_domain_proof_json(p);
end $$;

create or replace function public.api_host_verified(p_workspace uuid, p_host text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.api_domain_proofs
     where workspace_id = p_workspace and host = lower(btrim(p_host)) and status = 'verified' and expires_at > now())
$$;

-- Grants: Vault doors and helpers are private; service-only functions are not reachable by people.
revoke all on function private.api_vault_put(text, text, uuid), private.api_vault_get(uuid), private.api_vault_remove(uuid),
  private.api_retention_changed(), private.api_secret_key_checked(text), private.api_live_environment(uuid, uuid),
  private.api_host_checked(text), private.api_domain_proof_json(private.api_domain_proofs)
  from public, anon, authenticated;

revoke all on function public.api_secret_set(uuid, uuid, text, text),
  public.api_secret_list(uuid, uuid),
  public.api_secret_delete(uuid, uuid, text),
  public.api_secret_resolve(uuid, uuid, uuid, text[]),
  public.api_usage_add(uuid, bigint, bigint, bigint, date),
  public.api_usage_list(uuid, integer),
  public.api_retention_get(uuid),
  public.api_retention_set(uuid, integer),
  public.api_retention_cleanup(timestamptz),
  public.api_domain_proof_start(uuid, text),
  public.api_domain_proof_list(uuid),
  public.api_domain_proof_remove(uuid, text),
  public.api_domain_proof_record(uuid, text, boolean, text),
  public.api_host_verified(uuid, text)
  from public, anon, authenticated, service_role;

grant execute on function public.api_secret_set(uuid, uuid, text, text),
  public.api_secret_list(uuid, uuid),
  public.api_secret_delete(uuid, uuid, text),
  public.api_usage_list(uuid, integer),
  public.api_retention_get(uuid),
  public.api_retention_set(uuid, integer),
  public.api_domain_proof_start(uuid, text),
  public.api_domain_proof_list(uuid),
  public.api_domain_proof_remove(uuid, text)
  to authenticated;

grant execute on function public.api_secret_resolve(uuid, uuid, uuid, text[]),
  public.api_usage_add(uuid, bigint, bigint, bigint, date),
  public.api_retention_cleanup(timestamptz),
  public.api_domain_proof_record(uuid, text, boolean, text),
  public.api_host_verified(uuid, text)
  to service_role;
