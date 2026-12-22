-- Server-observed MFA verification issues an operation-bound proof. This role has no
-- table privileges or RLS bypass; provision its short-lived credential separately.
do $$ begin if not exists(select 1 from pg_roles where rolname='security_verifier') then
  create role security_verifier nologin noinherit nobypassrls; end if;
  if exists(select 1 from pg_roles where rolname='authenticator') then grant security_verifier to authenticator; end if;
end $$;
grant usage on schema public to security_verifier;
create table private.security_session_revocations(session_id uuid primary key, revoked_at timestamptz not null default clock_timestamp());
create table private.security_action_intents(
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id),
 actor_id uuid not null, session_id uuid not null, operation text not null, action text not null,
 resource_id uuid, binding jsonb not null default '{}', created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp()+interval '5 minutes', policy_version integer not null default 1,
 factor_id uuid, challenge_id uuid, attempts integer not null default 0 check(attempts between 0 and 5),
 attempt_id uuid, state text not null default 'created' check(state in ('created','challenged','verifying','verified'))
);
create table private.security_action_proofs(
 verifier text primary key, intent_id uuid not null unique references private.security_action_intents(id),
 verified_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null,
 consumed_at timestamptz
);
create table private.security_action_contexts(
 transaction_id bigint not null,actor_id uuid not null,workspace_id uuid not null,operation text not null,
 resource_id uuid,binding jsonb not null, primary key(transaction_id,actor_id,workspace_id,operation)
);
alter table private.security_session_revocations enable row level security;
alter table private.security_action_intents enable row level security;
alter table private.security_action_proofs enable row level security;
alter table private.security_action_contexts enable row level security;
revoke all on private.security_session_revocations,private.security_action_intents,private.security_action_proofs,
 private.security_action_contexts from public,anon,authenticated,service_role,security_verifier;
create index security_intent_actor on private.security_action_intents(actor_id,created_at);

create function private.security_operation_action(p_operation text) returns text language sql immutable set search_path='' as $$
 select case when p_operation in ('member.remove','member.set_role','ownership.transfer') then 'membership.manage'
 when p_operation in ('ci.issue','mcp.issue') then 'policy.manage'
 when p_operation in ('secret.replace','secret.revoke') then 'secret.rotate'
 when p_operation in ('retention.manage','revision.approve','policy.manage','membership.manage','secret.bind','secret.rotate') then p_operation end
$$;
create function private.security_session_active(p_actor uuid,p_session uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_active boolean;
begin
 if p_session is null or exists(select 1 from private.security_session_revocations where session_id=p_session)
 or to_regclass('auth.sessions') is null then return false; end if;
 -- Use only the supported documented session identifier and owner; not_after is optional across Auth versions.
 execute 'select exists(select 1 from auth.sessions s where s.id=$1 and s.user_id=$2
 and (to_jsonb(s)->>''not_after'' is null or (to_jsonb(s)->>''not_after'')::timestamptz > clock_timestamp()))'
 into v_active using p_session,p_actor;
 return v_active;
end $$;
create function private.security_intent_allowed(p_workspace uuid,p_actor uuid,p_operation text,p_resource uuid,p_binding jsonb)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare v_role public.workspace_role; v_target public.workspace_role;
begin
 select role into v_role from public.workspace_members where workspace_id=p_workspace and user_id=p_actor;
 if v_role is null or private.security_operation_action(p_operation) is null or p_binding is null or jsonb_typeof(p_binding)<>'object' then return false; end if;
 if p_operation='member.set_role' then
  if p_binding->>'role' is null or p_binding->>'role' not in ('admin','reviewer','tester') or p_binding - 'role' <> '{}' then return false; end if;
 elsif p_operation in ('secret.replace','secret.revoke') then
  if jsonb_typeof(p_binding->'key') is distinct from 'string' or length(p_binding->>'key') not between 1 and 200
   or p_binding-'key'<>'{}' then return false; end if;
 elsif p_binding<>'{}' then return false;
 end if;
 if p_operation in ('member.remove','member.set_role','ownership.transfer') then
  select role into v_target from public.workspace_members where workspace_id=p_workspace and user_id=p_resource;
  if v_target is null then return false; end if;
  if p_operation='ownership.transfer' then return v_role='owner' and v_target<>'owner'; end if;
  if p_operation='member.remove' and p_actor=p_resource then return v_role<>'owner'; end if;
  return p_actor<>p_resource and v_target<>'owner' and
   (v_role='owner' or (v_role='admin' and v_target<>'admin' and (p_operation<>'member.set_role' or p_binding->>'role'<>'admin')));
 elsif p_operation in ('secret.replace','secret.revoke') then
  return v_role in ('owner','admin') and exists(select 1 from private.api_environments
    where workspace_id=p_workspace and id=p_resource and deleted_at is null);
 elsif p_operation in ('ci.issue','mcp.issue') then
  return v_role in ('owner','admin') and p_resource is null;
 elsif p_operation='revision.approve' then
  return v_role in ('owner','admin','reviewer');
 end if;
 return v_role in ('owner','admin');
end $$;
create function private.security_intent_json(p_intent private.security_action_intents) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('intentId',p_intent.id,'actorId',p_intent.actor_id,'sessionId',p_intent.session_id,
 'workspaceId',p_intent.workspace_id,'operation',p_intent.operation,'resourceId',p_intent.resource_id,
 'binding',p_intent.binding,'expiresAt',p_intent.expires_at)
$$;
create function public.security_action_intent_create(p_workspace uuid,p_operation text,p_resource uuid default null,p_binding jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_session uuid; v_intent private.security_action_intents;
begin
 if auth.uid() is null then raise exception 'unauthenticated' using errcode='28000'; end if;
 begin v_session := (auth.jwt()->>'session_id')::uuid; exception when others then v_session:=null; end;
 if not private.security_session_active(auth.uid(),v_session) then raise exception 'session_unavailable' using errcode='42501'; end if;
 if not private.security_intent_allowed(p_workspace,auth.uid(),p_operation,p_resource,p_binding) then raise exception 'action_denied' using errcode='42501'; end if;
 -- Workspace lock serializes rate limits as well as membership changes.
 perform 1 from public.workspaces where id=p_workspace for update;
 if (select count(*) from private.security_action_intents where actor_id=auth.uid() and created_at>clock_timestamp()-interval '5 minutes')>=10 then
  raise exception 'challenge_rate_limited' using errcode='42501'; end if;
 insert into private.security_action_intents(workspace_id,actor_id,session_id,operation,action,resource_id,binding)
 values(p_workspace,auth.uid(),v_session,p_operation,private.security_operation_action(p_operation),p_resource,p_binding) returning * into v_intent;
 update private.security_action_intents set policy_version=private.security_epoch(p_workspace) where id=v_intent.id;
 return private.security_intent_json(v_intent);
end $$;
create function public.security_action_intent_get(p_intent uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v private.security_action_intents;
begin
 select * into v from private.security_action_intents where id=p_intent and actor_id=auth.uid()
 and session_id::text=auth.jwt()->>'session_id' and expires_at>clock_timestamp();
 if not found or not private.security_session_active(v.actor_id,v.session_id)
 or not private.security_intent_allowed(v.workspace_id,v.actor_id,v.operation,v.resource_id,v.binding) then return null; end if;
 return private.security_intent_json(v);
end $$;
create function private.security_verifier_intent(p_intent uuid,p_actor uuid,p_session uuid) returns private.security_action_intents
language plpgsql security definer set search_path='' as $$
declare v private.security_action_intents;
begin
 select * into v from private.security_action_intents where id=p_intent and actor_id=p_actor and session_id=p_session for update;
 if not found or v.expires_at<=clock_timestamp() or v.policy_version<>private.security_epoch(v.workspace_id) or not private.security_session_active(p_actor,p_session)
 or not private.security_intent_allowed(v.workspace_id,p_actor,v.operation,v.resource_id,v.binding) then
 raise exception 'challenge_unavailable' using errcode='42501'; end if;
 return v;
end $$;
create function public.security_challenge_bind(p_intent uuid,p_actor uuid,p_session uuid,p_factor uuid,p_challenge uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v private.security_action_intents;
begin
 v:=private.security_verifier_intent(p_intent,p_actor,p_session);
 if v.state<>'created' or p_factor is null or p_challenge is null then raise exception 'challenge_unavailable' using errcode='42501'; end if;
 update private.security_action_intents set factor_id=p_factor,challenge_id=p_challenge,state='challenged' where id=p_intent;
 return true;
end $$;
create function public.security_challenge_attempt(p_intent uuid,p_actor uuid,p_session uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v private.security_action_intents; v_attempt uuid:=gen_random_uuid();
begin
 v:=private.security_verifier_intent(p_intent,p_actor,p_session);
 if v.state<>'challenged' or v.attempts>=5 then raise exception 'challenge_unavailable' using errcode='42501'; end if;
 update private.security_action_intents set attempts=attempts+1,attempt_id=v_attempt,state='verifying' where id=p_intent;
 return jsonb_build_object('attemptId',v_attempt,'factorId',v.factor_id,'challengeId',v.challenge_id);
end $$;
create function public.security_challenge_fail(p_intent uuid,p_actor uuid,p_session uuid,p_attempt uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 update private.security_action_intents set state='challenged',attempt_id=null where id=p_intent and actor_id=p_actor
 and session_id=p_session and attempt_id=p_attempt and state='verifying';
end $$;
create function public.security_challenge_complete(p_intent uuid,p_actor uuid,p_session uuid,p_attempt uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v private.security_action_intents; v_proof text:=gen_random_uuid()::text||gen_random_uuid()::text; v_until timestamptz;
begin
 v:=private.security_verifier_intent(p_intent,p_actor,p_session);
 if v.state<>'verifying' or v.attempt_id is distinct from p_attempt then raise exception 'challenge_unavailable' using errcode='42501'; end if;
 v_until:=least(v.expires_at,clock_timestamp()+interval '5 minutes');
 insert into private.security_action_proofs(verifier,intent_id,expires_at) values(encode(sha256(convert_to(v_proof,'UTF8')),'hex'),v.id,v_until);
 update private.security_action_intents set state='verified' where id=v.id;
 insert into public.security_audit_events(workspace_id,actor_id,action,object_id,outcome,reason_code,request_id)
 values(v.workspace_id,v.actor_id,v.action,v.resource_id,'ALLOW','allowed',v.id);
 return jsonb_build_object('proof',v_proof,'expiresAt',v_until);
end $$;
create function private.security_consume_action(p_workspace uuid,p_operation text,p_resource uuid,p_binding jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare v_token text; v private.security_action_intents; v_proof private.security_action_proofs;
begin
 if auth.uid() is null then raise exception 'unauthenticated' using errcode='28000'; end if;
 if auth.jwt()->>'aal' is distinct from 'aal2' then raise exception 'mfa_required' using errcode='42501'; end if;
 begin v_token:=current_setting('request.headers',true)::jsonb->>'x-bhramastra-action-proof'; exception when others then v_token:=null; end;
 if v_token is null then raise exception 'fresh_challenge_unavailable' using errcode='42501'; end if;
 select * into v_proof from private.security_action_proofs where verifier=encode(sha256(convert_to(v_token,'UTF8')),'hex') for update;
 if not found or v_proof.consumed_at is not null or v_proof.expires_at<=clock_timestamp() then raise exception 'action_proof_invalid' using errcode='42501'; end if;
 select * into v from private.security_action_intents where id=v_proof.intent_id;
 if v.actor_id is distinct from auth.uid() or v.session_id::text is distinct from auth.jwt()->>'session_id'
 or v.workspace_id is distinct from p_workspace or v.operation is distinct from p_operation
 or v.resource_id is distinct from p_resource or v.binding is distinct from p_binding
 or v.state<>'verified' or v.policy_version<>private.security_epoch(v.workspace_id) or not private.security_session_active(v.actor_id,v.session_id)
 or not private.security_intent_allowed(p_workspace,v.actor_id,p_operation,p_resource,p_binding) then
 raise exception 'action_proof_invalid' using errcode='42501'; end if;
 update private.security_action_proofs set consumed_at=clock_timestamp() where verifier=v_proof.verifier;
 insert into public.security_audit_events(workspace_id,actor_id,action,object_id,outcome,reason_code,request_id)
 values(v.workspace_id,v.actor_id,v.action,v.resource_id,'ALLOW','allowed',gen_random_uuid());
end $$;
create function private.security_require_action(p_workspace uuid,p_action text,p_resource uuid default null) returns void
language plpgsql security definer set search_path='' as $$ begin
 perform private.security_consume_action(p_workspace,p_action,p_resource,'{}'); end $$;

create or replace function public.transfer_ownership(p_workspace uuid,p_user uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.workspaces where id=p_workspace for update;
 perform private.require_role(p_workspace,array['owner']::public.workspace_role[]);
 perform private.security_consume_action(p_workspace,'ownership.transfer',p_user,'{}');
 perform private.security_original_transfer_ownership(p_workspace,p_user);
end $$;
create or replace function public.remove_member(p_workspace uuid,p_user uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.workspaces where id=p_workspace for update;
 perform private.require_role(p_workspace,array['owner','admin','reviewer','tester']::public.workspace_role[]);
 perform private.security_consume_action(p_workspace,'member.remove',p_user,'{}');
 perform private.security_original_remove_member(p_workspace,p_user);
end $$;
create or replace function public.set_member_role(p_workspace uuid,p_user uuid,p_role public.workspace_role) returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.workspaces where id=p_workspace for update;
 perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
 perform private.security_consume_action(p_workspace,'member.set_role',p_user,jsonb_build_object('role',p_role));
 perform private.security_original_set_member_role(p_workspace,p_user,p_role);
end $$;
create or replace function public.create_ci_token(p_workspace uuid,p_name text) returns table(id uuid,token text) language plpgsql security definer set search_path='' as $$
begin
 perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
 perform private.security_consume_action(p_workspace,'ci.issue',null,'{}');
 return query select * from private.security_original_create_ci_token(p_workspace,p_name);
end $$;
create or replace function public.create_mcp_token(p_workspace uuid,p_name text) returns table(id uuid,token text,hint text,expires_at timestamptz) language plpgsql security definer set search_path='' as $$
begin
 perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
 perform private.security_consume_action(p_workspace,'mcp.issue',null,'{}');
 return query select * from private.security_original_create_mcp_token(p_workspace,p_name);
end $$;

alter function public.api_secret_set(uuid,uuid,text,text) set schema private;
alter function private.api_secret_set(uuid,uuid,text,text) rename to security_original_api_secret_set;
alter function public.api_secret_delete(uuid,uuid,text) set schema private;
alter function private.api_secret_delete(uuid,uuid,text) rename to security_original_api_secret_delete;
create or replace function private.security_protect_secret_change() returns trigger language plpgsql security definer set search_path='' as $$
declare v_row record;
begin
 if tg_op='DELETE' then v_row:=old; else v_row:=new; end if;
 if not exists(select 1 from private.security_action_contexts where transaction_id=txid_current() and actor_id=auth.uid()
 and workspace_id=v_row.workspace_id and resource_id=v_row.environment_id and binding=jsonb_build_object('key',v_row.key)
 and operation=case when tg_op='DELETE' then 'secret.revoke' else 'secret.replace' end) then
  if auth.jwt()->>'aal' is distinct from 'aal2' then raise exception 'mfa_required' using errcode='42501'; end if;
  raise exception 'fresh_challenge_unavailable' using errcode='42501';
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;
create function public.api_secret_set(p_workspace uuid,p_environment uuid,p_key text,p_value text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v jsonb; v_key text:=private.api_secret_key_checked(p_key);
begin
 perform 1 from public.workspaces where id=p_workspace for update;
 perform private.require_workbench_action(p_workspace,'secret_ref.write');
 perform private.security_consume_action(p_workspace,'secret.replace',p_environment,jsonb_build_object('key',v_key));
 insert into private.security_action_contexts values(txid_current(),auth.uid(),p_workspace,'secret.replace',p_environment,jsonb_build_object('key',v_key));
 v:=private.security_original_api_secret_set(p_workspace,p_environment,v_key,p_value);
 delete from private.security_action_contexts where transaction_id=txid_current() and actor_id=auth.uid() and workspace_id=p_workspace;
 return v;
end $$;
create function public.api_secret_delete(p_workspace uuid,p_environment uuid,p_key text) returns void
language plpgsql security definer set search_path='' as $$
declare v_key text:=private.api_secret_key_checked(p_key);
begin
 perform 1 from public.workspaces where id=p_workspace for update;
 perform private.require_workbench_action(p_workspace,'secret_ref.write');
 perform private.security_consume_action(p_workspace,'secret.revoke',p_environment,jsonb_build_object('key',v_key));
 insert into private.security_action_contexts values(txid_current(),auth.uid(),p_workspace,'secret.revoke',p_environment,jsonb_build_object('key',v_key));
 perform private.security_original_api_secret_delete(p_workspace,p_environment,v_key);
 delete from private.security_action_contexts where transaction_id=txid_current() and actor_id=auth.uid() and workspace_id=p_workspace;
end $$;
-- Privileged functions and all private helpers are closed except explicitly scoped callers.
revoke all on function private.security_operation_action(text),private.security_session_active(uuid,uuid),
 private.security_intent_allowed(uuid,uuid,text,uuid,jsonb),private.security_intent_json(private.security_action_intents),
 private.security_verifier_intent(uuid,uuid,uuid),private.security_consume_action(uuid,text,uuid,jsonb),
 private.security_require_action(uuid,text,uuid),private.security_original_api_secret_set(uuid,uuid,text,text),
 private.security_original_api_secret_delete(uuid,uuid,text) from public,anon,authenticated,service_role,security_verifier;
revoke all on function public.security_action_intent_create(uuid,text,uuid,jsonb),public.security_action_intent_get(uuid),
 public.api_secret_set(uuid,uuid,text,text),public.api_secret_delete(uuid,uuid,text) from public,anon,service_role,security_verifier;
grant execute on function public.security_action_intent_create(uuid,text,uuid,jsonb),public.security_action_intent_get(uuid),
 public.api_secret_set(uuid,uuid,text,text),public.api_secret_delete(uuid,uuid,text) to authenticated;
revoke all on function public.security_challenge_bind(uuid,uuid,uuid,uuid,uuid),public.security_challenge_attempt(uuid,uuid,uuid),
 public.security_challenge_fail(uuid,uuid,uuid,uuid),public.security_challenge_complete(uuid,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.security_challenge_bind(uuid,uuid,uuid,uuid,uuid),public.security_challenge_attempt(uuid,uuid,uuid),
 public.security_challenge_fail(uuid,uuid,uuid,uuid),public.security_challenge_complete(uuid,uuid,uuid,uuid) to security_verifier;

-- Material settings/membership changes invalidate proofs created under an older policy.
create table private.security_workspace_epochs(workspace_id uuid primary key references public.workspaces(id) on delete cascade, version bigint not null default 1);
alter table private.security_workspace_epochs enable row level security;
revoke all on private.security_workspace_epochs from public,anon,authenticated,service_role,security_verifier;
create function private.security_epoch(p_workspace uuid) returns bigint language sql stable security definer set search_path='' as $$
 select coalesce((select version from private.security_workspace_epochs where workspace_id=p_workspace),1)
$$;
create function private.security_epoch_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare v_workspace uuid;
begin
 if tg_op='DELETE' then v_workspace:=old.workspace_id; else v_workspace:=new.workspace_id; end if;
 if tg_op='UPDATE' and to_jsonb(old)=to_jsonb(new) then return new; end if;
 if exists(select 1 from public.workspaces where id=v_workspace) then
 insert into private.security_workspace_epochs(workspace_id,version) values(v_workspace,2)
 on conflict(workspace_id) do update set version=private.security_workspace_epochs.version+1;
 end if;
 if tg_op='DELETE' then return old; end if; return new;
end $$;
create trigger security_epoch_settings after update on public.workspace_settings for each row execute function private.security_epoch_changed();
create trigger security_epoch_members after insert or update or delete on public.workspace_members for each row execute function private.security_epoch_changed();
revoke all on function private.security_epoch(uuid),private.security_epoch_changed() from public,anon,authenticated,service_role,security_verifier;

-- Typed dispatcher commits a safe denial event after its failed mutation subtransaction
-- rolls back. Old RPC exceptions remain compatible but cannot provide this denial guarantee.
create function public.security_execute_command(p_intent uuid,p_proof text,p_payload jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare v private.security_action_intents; v_result jsonb; v_request uuid:=gen_random_uuid();
 v_headers text:=current_setting('request.headers',true); v_reason text; v_decision text;
begin
 select * into v from private.security_action_intents where id=p_intent and actor_id=auth.uid()
 and session_id::text=auth.jwt()->>'session_id';
 if not found or private.my_role(v.workspace_id) is null then
 return jsonb_build_object('decision','DENY','reasonCode','not_found','requestId',v_request); end if;
 begin
 if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'action_denied'; end if;
 perform set_config('request.headers',jsonb_build_object('x-bhramastra-action-proof',p_proof)::text,true);
 if v.operation='member.remove' and p_payload='{}' then
  perform public.remove_member(v.workspace_id,v.resource_id);
 elsif v.operation='member.set_role' and p_payload='{}' then
  perform public.set_member_role(v.workspace_id,v.resource_id,(v.binding->>'role')::public.workspace_role);
 elsif v.operation='ownership.transfer' and p_payload='{}' then
  perform public.transfer_ownership(v.workspace_id,v.resource_id);
 elsif v.operation='ci.issue' and p_payload-'name'='{}' and jsonb_typeof(p_payload->'name')='string' then
  select to_jsonb(r) into v_result from public.create_ci_token(v.workspace_id,p_payload->>'name') r;
 elsif v.operation='mcp.issue' and p_payload-'name'='{}' and jsonb_typeof(p_payload->'name')='string' then
  select to_jsonb(r) into v_result from public.create_mcp_token(v.workspace_id,p_payload->>'name') r;
 elsif v.operation='secret.replace' and p_payload-'value'='{}' and jsonb_typeof(p_payload->'value')='string' then
  v_result:=public.api_secret_set(v.workspace_id,v.resource_id,v.binding->>'key',p_payload->>'value');
 elsif v.operation='secret.revoke' and p_payload='{}' then
  perform public.api_secret_delete(v.workspace_id,v.resource_id,v.binding->>'key');
 else raise exception 'action_denied'; end if;
 perform set_config('request.headers',coalesce(v_headers,''),true);
 return jsonb_build_object('decision','ALLOW','reasonCode','allowed','requestId',v_request,'result',v_result);
 exception when others then
  -- Never persist arbitrary exception text or payload. Mutation and proof consume rolled back.
  v_decision:=case when sqlerrm='mfa_required' then 'STEP_UP_REQUIRED' else 'DENY' end;
  v_reason:=case when sqlerrm='mfa_required' then 'mfa_required' else 'role_denied' end;
 end;
 perform set_config('request.headers',coalesce(v_headers,''),true);
 perform private.security_audit(v.workspace_id,v.action,v.resource_id,v_decision,v_reason,v_request);
 return jsonb_build_object('decision',v_decision,'reasonCode',v_reason,'requestId',v_request);
end $$;
revoke all on function public.security_execute_command(uuid,text,jsonb) from public,anon,service_role,security_verifier;
grant execute on function public.security_execute_command(uuid,text,jsonb) to authenticated;
