-- Only real feature ids can be switched (docs/feature-access.md).
-- Run this after 20261221090000_feature_access.sql.
--
-- set_feature stored any text as a feature id and logged it ("Switched off teleport for …"). The ids now live in
-- private.features, the same list as src/shared/featureCatalog.ts; supabase/tests/featureAccess.test.ts fails when
-- the two differ. A new feature is a row here as well as an entry in the catalog.

create table private.features (
  id text primary key check (id ~ '^[A-Za-z]{2,40}$')
);

insert into private.features (id) values
  ('record'), ('review'), ('repository'), ('export'), ('scan'), ('aiTester'),
  ('metrics'), ('runs'), ('reports'), ('connectors'), ('bulkAuthorize');

-- Rows saved before this check with an id that is not a feature hide nothing; remove them.
delete from private.disabled_features where feature not in (select id from private.features);

alter table private.disabled_features
  add constraint disabled_features_feature_fkey foreign key (feature) references private.features (id);

create or replace function public.set_feature(p_workspace uuid, p_user uuid, p_feature text, p_enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  theirs public.workspace_role;
begin
  my := private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  if not exists (select 1 from private.features where id = p_feature) then
    raise exception '"%" is not a feature. Reload the page and try again.', coalesce(p_feature, '') using errcode = '22023';
  end if;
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
