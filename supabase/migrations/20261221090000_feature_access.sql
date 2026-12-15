-- Features switched off per person (docs/feature-access.md).
-- Run this after 20261220090000_run_options.sql. Only what is switched OFF is stored,
-- so a new person and a new feature start switched on.

create table private.disabled_features (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  feature text not null check (feature ~ '^[A-Za-z]{2,40}$'),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id, feature)
);

-- ---- Features ----

create function public.my_features(p_workspace uuid) returns text[]
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_member(p_workspace);
  return coalesce((select array_agg(feature order by feature) from private.disabled_features
                    where workspace_id = p_workspace and user_id = auth.uid()), '{}');
end $$;

create function public.feature_access(p_workspace uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  return coalesce((
    select jsonb_agg(jsonb_build_object('userId', user_id, 'disabled', features))
      from (select user_id, jsonb_agg(feature order by feature) as features
              from private.disabled_features where workspace_id = p_workspace group by user_id) f
  ), '[]'::jsonb);
end $$;

create function public.set_feature(p_workspace uuid, p_user uuid, p_feature text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  theirs public.workspace_role;
begin
  my := private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  select role into theirs from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if theirs is null then
    raise exception 'That person is not a member of this workspace.' using errcode = '22023';
  end if;
  if theirs = 'owner' and my <> 'owner' then
    raise exception 'Only the owner can change the owner''s features.' using errcode = '42501';
  end if;
  if p_enabled then
    delete from private.disabled_features where workspace_id = p_workspace and user_id = p_user and feature = p_feature;
  else
    insert into private.disabled_features (workspace_id, user_id, feature, updated_by)
    values (p_workspace, p_user, p_feature, auth.uid()) on conflict do nothing;
  end if;
  if found then
    perform private.log(p_workspace, 'members',
      (case when p_enabled then 'Switched on ' else 'Switched off ' end) || p_feature || ' for ' || private.name_of(p_user),
      jsonb_build_object('user', p_user, 'feature', p_feature, 'enabled', p_enabled));
  end if;
end $$;

revoke all on function public.my_features(uuid), public.feature_access(uuid), public.set_feature(uuid, uuid, text, boolean)
  from public, anon;
grant execute on function public.my_features(uuid), public.feature_access(uuid), public.set_feature(uuid, uuid, text, boolean)
  to authenticated;
