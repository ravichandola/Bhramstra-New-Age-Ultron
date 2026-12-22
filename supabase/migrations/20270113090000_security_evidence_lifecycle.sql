create function private.security_evidence_now() returns timestamptz language sql volatile set search_path='' as $$ select clock_timestamp() $$;
revoke all on function private.security_evidence_now() from public,anon,authenticated,service_role;
-- Reviewed evidence has a server-derived path and a durable expiry/deletion marker.
-- Existing screenshots/bodies are deliberately not declared sanitized by this migration.
create table private.security_evidence (
  id uuid primary key default gen_random_uuid(),
  -- Keep deletion intent if a workspace is removed; active membership still gates every read.
  workspace_id uuid not null,
  parent_kind text not null check(parent_kind in ('api_run','regression_run','scan')),
  parent_id text not null,
  object_path text not null unique,
  media_type text not null check(media_type in ('application/json','text/plain','image/png','image/jpeg')),
  bytes bigint not null check(bytes between 0 and 8388608),
  expires_at timestamptz not null,
  reviewed boolean not null default false,
  held boolean not null default false,
  created_at timestamptz not null default private.security_evidence_now(),
  unique(workspace_id,id),
  check(object_path = workspace_id::text || '/evidence/' || id::text)
);
create table private.security_evidence_grants (
  workspace_id uuid not null,
  evidence_id uuid not null,
  user_id uuid not null references auth.users(id),
  expires_at timestamptz not null,
  primary key(workspace_id,evidence_id,user_id),
  foreign key(workspace_id,evidence_id) references private.security_evidence(workspace_id,id)
);
create table private.security_evidence_cleanup (
  evidence_id uuid primary key references private.security_evidence(id),
  workspace_id uuid not null,
  object_path text not null,
  state text not null default 'pending' check(state in ('pending','deleting','complete')),
  attempt integer not null default 0,
  lease uuid,
  lease_until timestamptz,
  retry_at timestamptz not null default private.security_evidence_now(),
  confirmed text[] not null default '{}',
  last_error text check(last_error is null or last_error = 'store_unavailable'),
  completed_at timestamptz,
  foreign key(workspace_id,evidence_id) references private.security_evidence(workspace_id,id)
);
alter table private.security_evidence enable row level security;
alter table private.security_evidence_grants enable row level security;
alter table private.security_evidence_cleanup enable row level security;
revoke all on private.security_evidence,private.security_evidence_grants,private.security_evidence_cleanup from public,anon,authenticated,service_role;

create function private.security_evidence_parent(p_workspace uuid,p_kind text,p_parent text) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  if p_kind='api_run' then return exists(select 1 from private.api_runs where workspace_id=p_workspace and id::text=p_parent); end if;
  if p_kind='regression_run' then return exists(select 1 from public.regression_runs where workspace_id=p_workspace and id::text=p_parent and deleted_at is null); end if;
  if p_kind='scan' then return exists(select 1 from public.scan_reports where workspace_id=p_workspace and id::text=p_parent and deleted_at is null); end if;
  return false;
end $$;
create function private.security_evidence_validate() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not private.security_evidence_parent(new.workspace_id,new.parent_kind,new.parent_id) then
    raise exception 'evidence_parent_not_found' using errcode='23503';
  end if;
  if tg_op='UPDATE' and (new.id,new.workspace_id,new.parent_kind,new.parent_id,new.object_path,new.media_type,new.bytes,new.expires_at)
    is distinct from (old.id,old.workspace_id,old.parent_kind,old.parent_id,old.object_path,old.media_type,old.bytes,old.expires_at) then
    raise exception 'evidence_immutable' using errcode='42501';
  end if;
  return new;
end $$;
create trigger security_evidence_parent before insert or update on private.security_evidence
for each row execute function private.security_evidence_validate();

create function public.security_evidence_register(p_workspace uuid,p_kind text,p_parent text,p_media text,p_bytes bigint,p_expires timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid:=gen_random_uuid(); v_path text;
begin
  if p_expires is null or p_expires<=private.security_evidence_now() or p_expires>private.security_evidence_now()+interval '7 days' then
    raise exception 'evidence_expiry_invalid' using errcode='22023';
  end if;
  v_path:=p_workspace::text || '/evidence/' || v_id::text;
  insert into private.security_evidence(id,workspace_id,parent_kind,parent_id,object_path,media_type,bytes,expires_at)
  values(v_id,p_workspace,p_kind,p_parent,v_path,p_media,p_bytes,p_expires);
  return jsonb_build_object('id',v_id,'path',v_path);
end $$;
revoke all on function public.security_evidence_register(uuid,text,text,text,bigint,timestamptz) from public,anon,authenticated;
grant execute on function public.security_evidence_register(uuid,text,text,text,bigint,timestamptz) to service_role;

-- Review/hold/download grants are actual privileged boundaries, not client flags.
create function public.security_evidence_review(p_workspace uuid,p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  if not exists(select 1 from private.security_evidence where workspace_id=p_workspace and id=p_id and expires_at>private.security_evidence_now()) then raise exception 'not_found' using errcode='P0002'; end if;
  perform private.security_require_action(p_workspace,'policy.manage',p_id);
  update private.security_evidence set reviewed=true where workspace_id=p_workspace and id=p_id;
  perform private.security_audit(p_workspace,'policy.manage',p_id,'ALLOW','allowed',gen_random_uuid());
end $$;
create function public.security_evidence_hold(p_workspace uuid,p_id uuid,p_held boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  perform 1 from private.security_evidence where workspace_id=p_workspace and id=p_id for update;
  if not found then raise exception 'not_found' using errcode='P0002'; end if;
  if exists(select 1 from private.security_evidence_cleanup where evidence_id=p_id and attempt>0) then raise exception 'cleanup_started' using errcode='42501'; end if;
  perform private.security_require_action(p_workspace,'retention.manage',p_id);
  update private.security_evidence set held=p_held where workspace_id=p_workspace and id=p_id;
  perform private.security_audit(p_workspace,'retention.manage',p_id,'ALLOW','allowed',gen_random_uuid());
end $$;
create function public.security_evidence_grant(p_workspace uuid,p_id uuid,p_user uuid,p_expires timestamptz) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  if private.my_role(p_workspace) is null or not exists(select 1 from public.workspace_members where workspace_id=p_workspace and user_id=p_user) then raise exception 'not_found' using errcode='P0002'; end if;
  if p_expires is null or p_expires<=private.security_evidence_now() then raise exception 'grant_expired' using errcode='22023'; end if;
  perform private.security_require_action(p_workspace,'policy.manage',p_id);
  insert into private.security_evidence_grants values(p_workspace,p_id,p_user,p_expires)
  on conflict(workspace_id,evidence_id,user_id) do update set expires_at=excluded.expires_at;
  perform private.security_audit(p_workspace,'policy.manage',p_id,'ALLOW','allowed',gen_random_uuid());
end $$;
revoke all on function public.security_evidence_review(uuid,uuid),public.security_evidence_hold(uuid,uuid,boolean),public.security_evidence_grant(uuid,uuid,uuid,timestamptz) from public,anon;
grant execute on function public.security_evidence_review(uuid,uuid),public.security_evidence_hold(uuid,uuid,boolean),public.security_evidence_grant(uuid,uuid,uuid,timestamptz) to authenticated;

create function public.security_evidence_authorize(p_path text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e private.security_evidence; v_role public.workspace_role;
begin
  select * into e from private.security_evidence where object_path=p_path;
  if not found or auth.uid() is null then return null; end if;
  v_role:=private.my_role(e.workspace_id);
  if v_role is null then return null; end if;
  if e.expires_at<=private.security_evidence_now() or not e.reviewed or e.held
    or not private.security_evidence_parent(e.workspace_id,e.parent_kind,e.parent_id)
    or exists(select 1 from private.security_evidence_cleanup where evidence_id=e.id)
    or (v_role not in ('owner','admin') and not exists(select 1 from private.security_evidence_grants
      where workspace_id=e.workspace_id and evidence_id=e.id and user_id=auth.uid() and expires_at>private.security_evidence_now())) then
    perform private.security_audit(e.workspace_id,'artifact.download',e.id,'DENY','not_found',gen_random_uuid());
    return null;
  end if;
  perform private.security_audit(e.workspace_id,'artifact.download',e.id,'ALLOW','allowed',gen_random_uuid());
  return jsonb_build_object('id',e.id,'path',e.object_path,'bucket','workspace','mediaType',e.media_type,'bytes',e.bytes);
end $$;
revoke all on function public.security_evidence_authorize(text) from public,anon;
grant execute on function public.security_evidence_authorize(text) to authenticated;

-- New managed evidence must be streamed by the authenticated gateway. Prefix alone never grants access.
do $$ begin
if to_regclass('storage.objects') is not null then
  create policy security_evidence_no_direct_read on storage.objects as restrictive for select to authenticated
    using (bucket_id<>'workspace' or name !~ '^[0-9a-f-]{36}/evidence/');
  create policy security_evidence_no_direct_write on storage.objects as restrictive for all to authenticated
    using (bucket_id<>'workspace' or name !~ '^[0-9a-f-]{36}/evidence/')
    with check (bucket_id<>'workspace' or name !~ '^[0-9a-f-]{36}/evidence/');
end if; end $$;

create function public.security_evidence_retention_preview(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.require_role(p_workspace,array['owner','admin']::public.workspace_role[]);
  return (select jsonb_build_object('expired',count(*) filter(where expires_at<=private.security_evidence_now()),
    'held',count(*) filter(where held),'eligible',count(*) filter(where expires_at<=private.security_evidence_now() and not held),
    'pending',(select count(*) from private.security_evidence_cleanup where workspace_id=p_workspace and state<>'complete'),
    'lastSuccess',(select max(completed_at) from private.security_evidence_cleanup where workspace_id=p_workspace))
    from private.security_evidence where workspace_id=p_workspace);
end $$;
revoke all on function public.security_evidence_retention_preview(uuid) from public,anon;
grant execute on function public.security_evidence_retention_preview(uuid) to authenticated;

do $$ begin if not exists(select 1 from pg_roles where rolname='bhramastra_retention_maintenance') then create role bhramastra_retention_maintenance nologin; end if; end $$;
create function public.security_evidence_cleanup_claim(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e private.security_evidence; c private.security_evidence_cleanup; v_lease uuid:=gen_random_uuid();
begin
  -- Locked evidence serializes holds against cleanup claims.
  for e in select * from private.security_evidence where workspace_id=p_workspace and expires_at<=private.security_evidence_now() and not held order by id for update skip locked loop
    insert into private.security_evidence_cleanup(evidence_id,workspace_id,object_path) values(e.id,e.workspace_id,e.object_path) on conflict do nothing;
    update private.security_evidence_cleanup set state='deleting',attempt=attempt+1,lease=v_lease,lease_until=private.security_evidence_now()+interval '60 seconds'
    where evidence_id=e.id and state<>'complete' and retry_at<=private.security_evidence_now() and (lease_until is null or lease_until<=private.security_evidence_now()) returning * into c;
    if found then return to_jsonb(c); end if;
  end loop;
  return null;
end $$;
create function public.security_evidence_cleanup_ack(p_workspace uuid,p_id uuid,p_lease uuid,p_store text,p_ok boolean) returns void
language plpgsql security definer set search_path='' as $$
declare c private.security_evidence_cleanup;
begin
  select * into c from private.security_evidence_cleanup where workspace_id=p_workspace and evidence_id=p_id and lease=p_lease and state='deleting' and lease_until>private.security_evidence_now() for update;
  if not found then raise exception 'cleanup_lease_lost' using errcode='42501'; end if;
  if p_store<>all(array['object','metadata','index','cache','temp']) then raise exception 'cleanup_store_unknown' using errcode='22023'; end if;
  if p_ok then
    if p_store='metadata' then delete from private.api_artifacts where workspace_id=p_workspace and object_key=c.object_path; end if;
    update private.security_evidence_cleanup set confirmed=array(select distinct unnest(confirmed||array[p_store])),last_error=null where evidence_id=p_id returning * into c;
    if c.confirmed @> array['object','metadata','index','cache','temp'] then
      update private.security_evidence_cleanup set state='complete',completed_at=private.security_evidence_now(),lease=null,lease_until=null where evidence_id=p_id;
    end if;
  else
    update private.security_evidence_cleanup set state='pending',last_error='store_unavailable',retry_at=private.security_evidence_now()+interval '30 seconds',lease=null,lease_until=null where evidence_id=p_id;
  end if;
end $$;
revoke all on function public.security_evidence_cleanup_claim(uuid),public.security_evidence_cleanup_ack(uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.security_evidence_cleanup_claim(uuid),public.security_evidence_cleanup_ack(uuid,uuid,uuid,text,boolean) to bhramastra_retention_maintenance;
revoke all on function private.security_evidence_parent(uuid,text,text),private.security_evidence_validate() from public,anon,authenticated,service_role;
