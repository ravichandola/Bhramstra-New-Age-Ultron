-- Security foundation. Apply before deploying its callers. Rollback keeps hosted paths closed:
-- do not restore the unbound secret resolver or remove dispatch guards during rollback.
-- This deliberately does not enable a shared/production pilot.
create table public.security_audit_events (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default clock_timestamp(),
  workspace_id uuid not null,
  actor_id uuid not null,
  actor_type text not null default 'human' check (actor_type in ('human', 'machine')),
  action text not null check (action in ('collection.edit', 'revision.approve', 'run.execute', 'run.execute_production',
    'secret.bind', 'secret.use', 'secret.rotate', 'artifact.download', 'audit.read', 'membership.manage',
    'policy.manage', 'retention.manage', 'unknown')),
  object_id uuid,
  outcome text not null check (outcome in ('ALLOW','DENY','STEP_UP_REQUIRED')),
  reason_code text not null check (reason_code in ('allowed','action_unknown','not_found','role_denied',
    'mfa_required','shared_execution_disabled','production_disabled','fresh_challenge_unavailable')),
  request_id uuid not null,
  policy_version integer not null default 1
);
alter table public.security_audit_events enable row level security;
revoke all on public.security_audit_events from public, anon, authenticated, service_role;
grant select on public.security_audit_events to authenticated;
create policy security_audit_read on public.security_audit_events for select to authenticated
using (private.my_role(workspace_id) in ('owner','admin'));
create index security_audit_scope on public.security_audit_events(workspace_id, occurred_at desc);

create function private.security_audit(
  p_workspace uuid, p_action text, p_resource uuid, p_outcome text, p_reason text, p_request uuid
) returns void language sql security definer set search_path = '' as $$
  insert into public.security_audit_events(workspace_id, actor_id, action, object_id, outcome, reason_code, request_id)
  values(p_workspace, auth.uid(), p_action, p_resource, p_outcome, p_reason, p_request)
$$;
revoke all on function private.security_audit(uuid,text,uuid,text,text,uuid) from public, anon, authenticated, service_role;

-- Safe typed decisions; no role/assurance/principal is supplied by the browser. This is a
-- workspace policy entrypoint, not proof that an arbitrary resource UUID belongs to it.
-- Resource actions remain disabled until their scoped loader and approval checks exist.
create function public.security_authorize(p_workspace uuid, p_action text, p_resource uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role public.workspace_role;
  v_decision text := 'DENY';
  v_reason text := 'role_denied';
  v_request uuid := gen_random_uuid();
  v_action text := p_action;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '28000'; end if;
  v_role := private.my_role(p_workspace);
  if v_role is null then
    -- Do not expose the existence of a workspace or write an event into another tenant.
    return jsonb_build_object('decision','DENY','reasonCode','not_found','requestId',v_request,'policyVersion',1);
  end if;
  if p_action is null or p_action <> all(array['collection.edit','revision.approve','run.execute','run.execute_production',
    'secret.bind','secret.use','secret.rotate','artifact.download','audit.read','membership.manage','policy.manage','retention.manage']) then
    v_action := 'unknown'; v_reason := 'action_unknown';
  elsif p_action = 'run.execute_production' then v_reason := 'production_disabled';
  elsif p_action in ('run.execute','secret.use','artifact.download','revision.approve') then
    v_reason := 'shared_execution_disabled';
  elsif p_action = 'collection.edit' or (p_action = 'audit.read' and v_role in ('owner','admin')) then
    v_decision := 'ALLOW'; v_reason := 'allowed';
  elsif p_action in ('secret.bind','secret.rotate','membership.manage','policy.manage','retention.manage')
      and v_role in ('owner','admin') then
    if auth.jwt()->>'aal' is distinct from 'aal2' then
      v_decision := 'STEP_UP_REQUIRED'; v_reason := 'mfa_required';
    else
      -- aal2 is not a recent, action-bound challenge. Critical operations stay closed.
      v_reason := 'fresh_challenge_unavailable';
    end if;
  end if;
  if p_resource is not null and v_decision = 'ALLOW' then
    -- A workspace grant is not authorization for an unchecked resource identifier.
    v_decision := 'DENY'; v_reason := 'not_found';
  end if;
  perform private.security_audit(p_workspace,v_action,null,v_decision,v_reason,v_request);
  return jsonb_build_object('decision',v_decision,'reasonCode',v_reason,'requestId',v_request,
    'policyVersion',1,'userId',auth.uid(),'role',v_role);
end $$;
revoke all on function public.security_authorize(uuid,text,uuid) from public, anon;
grant execute on function public.security_authorize(uuid,text,uuid) to authenticated;

create function public.api_security_status(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin','reviewer','tester']::public.workspace_role[]);
  return jsonb_build_object('shared_execution_enabled',false,'production_execution_enabled',false,
    'sso_enabled',false,'untrusted_scripts_enabled',false,'policy_version',1);
end $$;
revoke all on function public.api_security_status(uuid) from public, anon;
grant execute on function public.api_security_status(uuid) to authenticated;

-- The old resolver accepted an arbitrary run UUID under a bypass role. No values may leave
-- Vault until a worker assignment, immutable approval and current membership are checked.
create or replace function public.api_secret_resolve(p_workspace uuid,p_environment uuid,p_run uuid,p_keys text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'shared_execution_disabled' using errcode = '42501';
end $$;

-- Both queued cloud dispatch and claims fail closed, including service-role callers.
create function private.security_block_cloud_dispatch() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.runner = 'cloud' or (tg_op = 'UPDATE' and old.runner = 'cloud') then
    if tg_op = 'UPDATE' and new.runner = old.runner
      and (to_jsonb(new) - array['cancel_requested','state','verdict','finished_at','cancel_sent','last_event_seq'])
        = (to_jsonb(old) - array['cancel_requested','state','verdict','finished_at','cancel_sent','last_event_seq'])
      and (not old.cancel_requested or new.cancel_requested)
      and (
        -- Cancellation can be requested on a running run; its event increments the sequence.
        (new.cancel_requested and new.state = old.state and new.verdict is not distinct from old.verdict
          and new.finished_at is not distinct from old.finished_at and new.cancel_sent is not distinct from old.cancel_sent)
        -- A queued run can stop immediately, and a running worker may acknowledge shutdown.
        or (old.state in ('queued','running') and new.state in ('cancelled','failed')
          and new.finished_at is not null
          and ((new.state = 'cancelled' and new.cancel_requested and new.verdict = 'cancelled')
            or (new.state = 'failed' and new.verdict in ('failed','needs_attention'))))
        -- Appending the terminal shutdown event must not reopen or rewrite the result.
        or (old.state in ('cancelled','failed') and new.state = old.state
          and new.verdict is not distinct from old.verdict
          and new.finished_at is not distinct from old.finished_at and new.cancel_sent is not distinct from old.cancel_sent)
      ) then
      return new;
    end if;
    raise exception 'shared_execution_disabled' using errcode = '42501';
  end if;
  return new;
end $$;
-- Shutdown remains possible, while enqueue, claims, retries and lease extensions stop.
create function private.security_block_cloud_claim() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind = 'cloud' or (tg_op = 'UPDATE' and old.kind = 'cloud') then
    if tg_op = 'UPDATE' and old.state in ('queued','running') and new.state in ('cancelled','failed','done')
      and (to_jsonb(new) - array['state','lease_until','error_class'])
        = (to_jsonb(old) - array['state','lease_until','error_class'])
      and (new.lease_until is null or new.lease_until is not distinct from old.lease_until) then
      return new;
    end if;
    raise exception 'shared_execution_disabled' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger security_cloud_runs before insert or update on private.api_runs
for each row execute function private.security_block_cloud_dispatch();
create trigger security_cloud_jobs before insert or update on private.api_jobs
for each row execute function private.security_block_cloud_claim();

-- This storage-level guard also covers existing RPCs. Failure rolls back Vault and metadata
-- together. There is no safe server-confirmed challenge adapter yet: do not fake freshness.
create function private.security_protect_secret_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  raise exception 'fresh_challenge_unavailable' using errcode = '42501';
end $$;
create trigger security_secret_changes before insert or update or delete on private.api_secret_refs
for each row execute function private.security_protect_secret_change();
revoke all on function private.security_block_cloud_dispatch(), private.security_block_cloud_claim(),
  private.security_protect_secret_change() from public, anon, authenticated, service_role;

-- No client-controlled claim or token issue time is a fresh action-bound proof.
-- Until the supported verifier exists, every actual critical endpoint stays closed.
create function private.security_require_fresh_mfa() returns void
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '28000'; end if;
  if auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  raise exception 'fresh_challenge_unavailable' using errcode = '42501';
end $$;
revoke all on function private.security_require_fresh_mfa() from public, anon, authenticated, service_role;

-- Existing schema permits exactly one owner, whose removal is forbidden. Serialize
-- ownership transfer with member removal so a stale pre-transfer role cannot remove
-- the new owner. Keep existing validation and behavior behind non-public wrappers.
alter function public.transfer_ownership(uuid,uuid) set schema private;
alter function private.transfer_ownership(uuid,uuid) rename to security_original_transfer_ownership;
alter function public.remove_member(uuid,uuid) set schema private;
alter function private.remove_member(uuid,uuid) rename to security_original_remove_member;
revoke all on function private.security_original_transfer_ownership(uuid,uuid),
  private.security_original_remove_member(uuid,uuid) from public, anon, authenticated, service_role;
create function public.transfer_ownership(p_workspace uuid,p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace,array['owner']::public.workspace_role[]);
  perform private.security_require_fresh_mfa();
  perform 1 from public.workspaces where id = p_workspace for update;
  perform private.security_original_transfer_ownership(p_workspace,p_user);
end $$;
create function public.remove_member(p_workspace uuid,p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin','reviewer','tester']::public.workspace_role[]);
  perform private.security_require_fresh_mfa();
  perform 1 from public.workspaces where id = p_workspace for update;
  perform private.security_original_remove_member(p_workspace,p_user);
end $$;
revoke all on function public.transfer_ownership(uuid,uuid), public.remove_member(uuid,uuid) from public, anon;
grant execute on function public.transfer_ownership(uuid,uuid), public.remove_member(uuid,uuid) to authenticated;


-- Metadata-first deletion discarded object paths without a durable cleanup ledger. Keep
-- this destructive maintenance entrypoint closed until all required stores reconcile.
create or replace function public.api_retention_cleanup(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'retention_cleanup_unavailable' using errcode = '42501';
end $$;

-- Role edits must take the same lock: a role read before a transfer must never
-- demote the newly appointed owner using stale authorization.
alter function public.set_member_role(uuid,uuid,public.workspace_role) set schema private;
alter function private.set_member_role(uuid,uuid,public.workspace_role) rename to security_original_set_member_role;
revoke all on function private.security_original_set_member_role(uuid,uuid,public.workspace_role)
  from public, anon, authenticated, service_role;
create function public.set_member_role(p_workspace uuid,p_user uuid,p_role public.workspace_role) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  perform private.security_require_fresh_mfa();
  perform 1 from public.workspaces where id = p_workspace for update;
  perform private.security_original_set_member_role(p_workspace,p_user,p_role);
end $$;
revoke all on function public.set_member_role(uuid,uuid,public.workspace_role) from public, anon;
grant execute on function public.set_member_role(uuid,uuid,public.workspace_role) to authenticated;


-- New machine credentials require human step-up, never an MFA boolean from CI.
alter function public.create_ci_token(uuid,text) set schema private;
alter function private.create_ci_token(uuid,text) rename to security_original_create_ci_token;
alter function public.create_mcp_token(uuid,text) set schema private;
alter function private.create_mcp_token(uuid,text) rename to security_original_create_mcp_token;
revoke all on function private.security_original_create_ci_token(uuid,text),
  private.security_original_create_mcp_token(uuid,text) from public, anon, authenticated, service_role;
create function public.create_ci_token(p_workspace uuid,p_name text) returns table(id uuid,token text)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  perform private.security_require_fresh_mfa();
  return query select * from private.security_original_create_ci_token(p_workspace,p_name);
end $$;
create function public.create_mcp_token(p_workspace uuid,p_name text) returns table(id uuid,token text,hint text,expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin','reviewer','tester']::public.workspace_role[]);
  perform private.security_require_fresh_mfa();
  return query select * from private.security_original_create_mcp_token(p_workspace,p_name);
end $$;
revoke all on function public.create_ci_token(uuid,text),public.create_mcp_token(uuid,text) from public, anon;
grant execute on function public.create_ci_token(uuid,text),public.create_mcp_token(uuid,text) to authenticated;
