-- WB-ACC-01. Keep the workspace gate off until an owner or admin turns it on.
alter table public.workspace_settings
  add column api_workbench boolean not null default false;

grant update (api_workbench) on public.workspace_settings to authenticated;

-- Workbench security-definer RPCs call this before reading or writing workspace data.
create function private.require_api_workbench(p_workspace uuid, p_roles public.workspace_role[])
returns void language plpgsql stable set search_path = '' as $$
begin
  -- A null role list or entry must never let a role check evaluate to unknown.
  perform private.require_role(p_workspace, coalesce(array_remove(p_roles, null), '{}'::public.workspace_role[]));

  if (select api_workbench from public.workspace_settings where workspace_id = p_workspace)
     is distinct from true then
    raise exception 'API Workbench is disabled for this workspace.' using errcode = '42501';
  end if;
end $$;

revoke all on function private.require_api_workbench(uuid, public.workspace_role[])
  from public, anon, authenticated;

-- The shared settings trigger already maintains updated_at and updated_by.
create function private.api_workbench_setting_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.log(new.workspace_id, 'rules',
    case when new.api_workbench then 'Enabled API Workbench' else 'Disabled API Workbench' end,
    jsonb_build_object('fields', jsonb_build_array('api_workbench'), 'enabled', new.api_workbench));
  return new;
end $$;

revoke all on function private.api_workbench_setting_changed() from public, anon, authenticated;

create trigger api_workbench_setting_changed
  after update of api_workbench on public.workspace_settings
  for each row when (old.api_workbench is distinct from new.api_workbench)
  execute function private.api_workbench_setting_changed();
