-- Managed execution approvals supplement existing immutable revisions and runs. Cloud activation remains closed.
create table private.security_execution_roles (
  workspace_id uuid not null,
  user_id uuid not null,
  role text not null check(role in ('editor','executor','viewer','auditor')),
  primary key(workspace_id,user_id),
  foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
create table private.security_execution_approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  request_id uuid not null,
  request_revision integer not null,
  environment_id uuid not null,
  environment_revision integer not null,
  request_hash text not null,
  environment_hash text not null,
  method text not null,
  url text not null,
  secret_name text not null,
  injection_header text not null check(injection_header in ('Authorization','X-Api-Key')),
  injection_prefix text not null check(injection_prefix in ('','Bearer ')),
  output_enums jsonb not null,
  approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null default now(),
  policy_version integer not null default 1,
  revoked_at timestamptz,
  unique(workspace_id,id),
  foreign key(workspace_id,request_id,request_revision) references private.api_request_revisions(workspace_id,request_id,revision),
  foreign key(workspace_id,environment_id,environment_revision) references private.api_environment_revisions(workspace_id,environment_id,revision)
);
create table private.security_execution_grants (
  workspace_id uuid not null,
  approval_id uuid not null,
  user_id uuid not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key(workspace_id,approval_id,user_id),
  foreign key(workspace_id,approval_id) references private.security_execution_approvals(workspace_id,id),
  foreign key(workspace_id,user_id) references public.workspace_members(workspace_id,user_id) on delete cascade
);
create table private.security_dispatches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  run_id uuid not null,
  approval_id uuid not null,
  actor_id uuid not null,
  worker_id uuid not null references auth.users(id),
  policy_version integer not null default 1,
  idempotency_key text not null check(length(idempotency_key) between 1 and 200),
  state text not null default 'queued' check(state in ('queued','claimed','completed','blocked','needs_attention')),
  safe_fields jsonb,
  created_at timestamptz not null default now(),
  unique(workspace_id,actor_id,idempotency_key),
  foreign key(workspace_id,run_id) references private.api_runs(workspace_id,id),
  foreign key(workspace_id,approval_id) references private.security_execution_approvals(workspace_id,id)
);
alter table private.security_execution_roles enable row level security;
alter table private.security_execution_approvals enable row level security;
alter table private.security_execution_grants enable row level security;
alter table private.security_dispatches enable row level security;
revoke all on private.security_execution_roles,private.security_execution_approvals,private.security_execution_grants,private.security_dispatches from public,anon,authenticated,service_role;

create function private.security_approval_immutable() returns trigger language plpgsql set search_path='' as $$
begin
  if (to_jsonb(new)-'revoked_at') is distinct from (to_jsonb(old)-'revoked_at') or old.revoked_at is not null then
    raise exception 'approval_immutable' using errcode='42501';
  end if;
  return new;
end $$;
create trigger security_approval_immutable before update on private.security_execution_approvals
for each row execute function private.security_approval_immutable();

create function private.security_execution_allowed(p_workspace uuid,p_actor uuid,p_approval uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from private.security_execution_approvals a
  join private.security_execution_grants g on g.workspace_id=a.workspace_id and g.approval_id=a.id and g.user_id=p_actor
  join private.security_execution_roles s on s.workspace_id=a.workspace_id and s.user_id=p_actor and s.role='executor'
  join public.workspace_members m on m.workspace_id=a.workspace_id and m.user_id=p_actor
  join private.api_requests r on r.workspace_id=a.workspace_id and r.id=a.request_id
  join private.api_request_revisions rr on rr.workspace_id=r.workspace_id and rr.request_id=r.id and rr.revision=a.request_revision
  join private.api_environments e on e.workspace_id=a.workspace_id and e.id=a.environment_id
  join private.api_environment_revisions er on er.workspace_id=e.workspace_id and er.environment_id=e.id and er.revision=a.environment_revision
  join public.workspace_settings ws on ws.workspace_id=a.workspace_id
  where a.workspace_id=p_workspace and a.id=p_approval and a.revoked_at is null
    and g.revoked_at is null and g.expires_at>now() and ws.api_workbench
    and r.deleted_at is null and r.head_revision=a.request_revision and rr.content_hash=a.request_hash
    and e.deleted_at is null and e.kind='staging' and e.head_revision=a.environment_revision and er.content_hash=a.environment_hash
    and a.policy_version=1
 )
$$;

create function public.security_execution_decision(p_workspace uuid,p_approval uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_allowed boolean; v_id uuid:=gen_random_uuid();
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode='28000'; end if;
  if private.my_role(p_workspace) is null then return jsonb_build_object('decision','DENY','reasonCode','not_found','requestId',v_id,'policyVersion',1); end if;
  v_allowed:=private.security_execution_allowed(p_workspace,auth.uid(),p_approval);
  perform private.security_audit(p_workspace,'run.execute',p_approval,case when v_allowed then 'ALLOW' else 'DENY' end,
    case when v_allowed then 'allowed' else 'role_denied' end,v_id);
  return jsonb_build_object('decision',case when v_allowed then 'ALLOW' else 'DENY' end,
    'reasonCode',case when v_allowed then 'allowed' else 'role_denied' end,'requestId',v_id,'policyVersion',1);
end $$;

create function public.security_execution_role_set(p_workspace uuid,p_user uuid,p_role text) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  perform private.security_require_action(p_workspace,'membership.manage',p_user);
  if not exists(select 1 from public.workspace_members where workspace_id=p_workspace and user_id=p_user) then raise exception 'not_found' using errcode='42501'; end if;
  insert into private.security_execution_roles values(p_workspace,p_user,p_role)
  on conflict(workspace_id,user_id) do update set role=excluded.role;
  perform private.security_audit(p_workspace,'membership.manage',p_user,'ALLOW','allowed',gen_random_uuid());
end $$;

create function public.security_execution_approve(p_workspace uuid,p_request uuid,p_revision integer,p_environment uuid,p_environment_revision integer,
 p_secret text,p_header text,p_prefix text,p_outputs jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare rr private.api_request_revisions; er private.api_environment_revisions; d jsonb; v_id uuid;
begin
  perform private.require_role(p_workspace,array['owner','admin','reviewer']::public.workspace_role[]);
  perform private.security_require_action(p_workspace,'revision.approve',p_request);
  select * into rr from private.api_request_revisions where workspace_id=p_workspace and request_id=p_request and revision=p_revision;
  select * into er from private.api_environment_revisions where workspace_id=p_workspace and environment_id=p_environment and revision=p_environment_revision;
  if rr.request_id is null or er.environment_id is null or rr.created_by=auth.uid()
    or not exists(select 1 from private.api_requests where workspace_id=p_workspace and id=p_request and head_revision=p_revision and deleted_at is null)
    or not exists(select 1 from private.api_environments where workspace_id=p_workspace and id=p_environment and kind='staging' and head_revision=p_environment_revision and deleted_at is null)
    then raise exception 'approval_denied' using errcode='42501'; end if;
  d:=rr.content->'definition';
  -- Pilot supports only fully static bodyless templates. No variables/scripts/overrides or routing headers.
  if d->>'url' !~ '^https://[a-zA-Z0-9.-]+(:443)?/[^?#{}@[:cntrl:]]*$'
    or d->>'method' not in ('GET','HEAD','POST','PUT','PATCH','DELETE')
    or coalesce(d->'headers','[]')<>'[]'::jsonb or coalesce(d->'query','[]')<>'[]'::jsonb
    or d->'auth'->>'type'<>'none' or d->'body'->>'kind'<>'none'
    or coalesce(rr.content->'variables','[]')<>'[]'::jsonb
    or coalesce((d->'settings'->>'followRedirects')::boolean,true)
    or jsonb_typeof(p_outputs)<>'object' or pg_column_size(p_outputs)>4096
    or p_secret !~ '^[A-Z][A-Z0-9_]{0,99}$' then raise exception 'template_denied' using errcode='42501'; end if;
  if exists(select 1 from jsonb_each(p_outputs) f where f.key !~ '^[a-zA-Z][a-zA-Z0-9_]{0,63}$' or jsonb_typeof(f.value)<>'array') then raise exception 'output_policy_denied'; end if;
  insert into private.security_execution_approvals(workspace_id,request_id,request_revision,environment_id,environment_revision,request_hash,environment_hash,
    method,url,secret_name,injection_header,injection_prefix,output_enums,approved_by)
  values(p_workspace,p_request,p_revision,p_environment,p_environment_revision,rr.content_hash,er.content_hash,d->>'method',d->>'url',p_secret,p_header,p_prefix,p_outputs,auth.uid()) returning id into v_id;
  perform private.security_audit(p_workspace,'revision.approve',v_id,'ALLOW','allowed',gen_random_uuid());
  return v_id;
end $$;

create function public.security_execution_grant(p_workspace uuid,p_approval uuid,p_user uuid,p_expires timestamptz) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  perform private.security_require_action(p_workspace,'policy.manage',p_approval);
  if p_expires is null or p_expires<=now() or p_expires>now()+interval '30 days' then raise exception 'grant_expiry_invalid'; end if;
  insert into private.security_execution_grants values(p_workspace,p_approval,p_user,p_expires,null)
  on conflict(workspace_id,approval_id,user_id) do update set expires_at=excluded.expires_at,revoked_at=null;
  perform private.security_audit(p_workspace,'policy.manage',p_approval,'ALLOW','allowed',gen_random_uuid());
end $$;

create function public.security_execution_revoke(p_workspace uuid,p_approval uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
 perform private.security_require_action(p_workspace,'policy.manage',p_approval);
 update private.security_execution_approvals set revoked_at=now() where workspace_id=p_workspace and id=p_approval and revoked_at is null;
 perform private.security_audit(p_workspace,'policy.manage',p_approval,'ALLOW','allowed',gen_random_uuid());
end $$;

create function public.security_dispatch_enqueue(p_workspace uuid,p_run uuid,p_approval uuid,p_worker uuid,p_key text) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; a private.security_execution_approvals;
begin
  if not private.security_execution_allowed(p_workspace,auth.uid(),p_approval) then raise exception 'execution_denied' using errcode='42501'; end if;
  select * into a from private.security_execution_approvals where workspace_id=p_workspace and id=p_approval;
  if p_worker<>auth.uid() or not exists(select 1 from private.api_runs r
    join private.api_suite_revisions sr on sr.workspace_id=r.workspace_id and sr.suite_id=r.suite_id and sr.revision=r.suite_revision
    where r.workspace_id=p_workspace and r.id=p_run and r.created_by=auth.uid() and r.runner='local' and not r.cancel_requested
      and r.environment_id=a.environment_id and r.environment_revision=a.environment_revision
      and sr.steps @> jsonb_build_array(jsonb_build_object('requestId',a.request_id,'requestRevision',a.request_revision))) then raise exception 'execution_denied' using errcode='42501'; end if;
  insert into private.security_dispatches(workspace_id,run_id,approval_id,actor_id,worker_id,idempotency_key)
  values(p_workspace,p_run,p_approval,auth.uid(),p_worker,p_key)
  on conflict(workspace_id,actor_id,idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select id into v_id from private.security_dispatches where workspace_id=p_workspace and actor_id=auth.uid() and idempotency_key=p_key
      and run_id=p_run and approval_id=p_approval and worker_id=p_worker;
    if v_id is null then raise exception 'idempotency_conflict'; end if;
  end if;
  return v_id;
end $$;

-- Assigned local principal only; no secret values in this RPC. Recheck for claim, secret and dispatch phases.
create function public.security_dispatch_check(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j private.security_dispatches; a private.security_execution_approvals;
begin
  select * into j from private.security_dispatches where id=p_job and worker_id=auth.uid() for update;
  if j.id is null or j.state <> 'claimed' or not private.security_execution_allowed(j.workspace_id,j.actor_id,j.approval_id)
    or not exists(select 1 from private.api_runs where id=j.run_id and workspace_id=j.workspace_id and not cancel_requested and state in ('queued','running')) then return null; end if;
  select * into a from private.security_execution_approvals where id=j.approval_id and workspace_id=j.workspace_id;
  update private.security_dispatches set state='claimed' where id=j.id;
  return jsonb_build_object('id',j.id,'actorId',j.actor_id,'workerId',j.worker_id,'approval',jsonb_build_object(
    'id',a.id,'workspaceId',a.workspace_id,'requestId',a.request_id,'requestRevision',a.request_revision,'environmentId',a.environment_id,
    'environmentRevision',a.environment_revision,'policyVersion',a.policy_version,'method',a.method,'url',a.url,'secretName',a.secret_name,
    'injectionHeader',a.injection_header,'injectionPrefix',a.injection_prefix,'outputEnums',a.output_enums));
end $$;

create function public.security_dispatch_claim(p_job uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare j private.security_dispatches;
begin
 select * into j from private.security_dispatches where id=p_job and worker_id=auth.uid() and state='queued' for update;
 if j.id is null then return null; end if;
 update private.security_dispatches set state='claimed' where id=j.id;
 return public.security_dispatch_check(j.id);
end $$;

create function public.security_dispatch_finish(p_job uuid,p_outcome text,p_fields jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare j private.security_dispatches; a private.security_execution_approvals;
begin
 select * into j from private.security_dispatches where id=p_job and worker_id=auth.uid() and state='claimed' for update;
 if j.id is null then raise exception 'not_found' using errcode='42501'; end if;
 if p_outcome not in ('completed','blocked','needs_attention') then raise exception 'outcome_invalid'; end if;
 select * into a from private.security_execution_approvals where id=j.approval_id and workspace_id=j.workspace_id;
 if not private.security_execution_allowed(j.workspace_id,j.actor_id,j.approval_id) then p_outcome:='blocked';p_fields:='{}';end if;
 if p_fields is null or jsonb_typeof(p_fields)<>'object' or pg_column_size(p_fields)>4096
  or exists(select 1 from jsonb_each(p_fields) f where not coalesce(a.output_enums->f.key @> jsonb_build_array(f.value),false)) then
  raise exception 'output_policy_denied' using errcode='42501';
 end if;
 update private.security_dispatches set state=p_outcome,safe_fields=p_fields where id=j.id;
 perform private.security_audit(j.workspace_id,'run.execute',j.id,case when p_outcome='completed' then 'ALLOW' else 'DENY' end,
  case when p_outcome='completed' then 'allowed' else 'role_denied' end,gen_random_uuid());
end $$;

create function public.security_dispatch_result(p_job uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',id,'outcome',state,'fields',safe_fields)
 from private.security_dispatches where id=p_job and actor_id=auth.uid() and private.my_role(workspace_id) is not null
$$;

-- A scoped execution role never grants editing. Existing unassigned legacy editors retain compatibility.
create function private.security_execution_edit_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from private.security_execution_roles where workspace_id=new.workspace_id and user_id=auth.uid() and role<>'editor') then
   raise exception 'role_denied' using errcode='42501';
 end if;
 return new;
end $$;
create trigger security_requests_edit before insert or update on private.api_requests for each row execute function private.security_execution_edit_guard();
create trigger security_collections_edit before insert or update on private.api_collections for each row execute function private.security_execution_edit_guard();

revoke all on function private.security_execution_allowed(uuid,uuid,uuid),private.security_approval_immutable(),private.security_execution_edit_guard() from public,anon,authenticated,service_role;
revoke all on function public.security_execution_decision(uuid,uuid),public.security_execution_role_set(uuid,uuid,text),
 public.security_execution_approve(uuid,uuid,integer,uuid,integer,text,text,text,jsonb),public.security_execution_grant(uuid,uuid,uuid,timestamptz),
 public.security_dispatch_enqueue(uuid,uuid,uuid,uuid,text),public.security_dispatch_check(uuid) from public,anon,service_role;
grant execute on function public.security_execution_decision(uuid,uuid),public.security_execution_role_set(uuid,uuid,text),
 public.security_execution_approve(uuid,uuid,integer,uuid,integer,text,text,text,jsonb),public.security_execution_grant(uuid,uuid,uuid,timestamptz),
 public.security_dispatch_enqueue(uuid,uuid,uuid,uuid,text),public.security_dispatch_check(uuid) to authenticated;
revoke all on function public.security_dispatch_finish(uuid,text,jsonb),public.security_dispatch_result(uuid),public.security_dispatch_claim(uuid) from public,anon,service_role;
grant execute on function public.security_dispatch_finish(uuid,text,jsonb),public.security_dispatch_result(uuid),public.security_dispatch_claim(uuid) to authenticated;
revoke all on function public.security_execution_revoke(uuid,uuid) from public,anon,service_role;
grant execute on function public.security_execution_revoke(uuid,uuid) to authenticated;
