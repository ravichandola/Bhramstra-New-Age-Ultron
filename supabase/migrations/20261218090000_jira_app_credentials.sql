-- A workspace admin enters their Atlassian app's Client ID and Secret in the Admin Console, so nothing has to be
-- set on the server per app. The secret is encrypted by the jira function and is never sent back to a browser.
-- Run this after 20261217090000_connectors.sql.

create table private.jira_apps (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  client_id text not null check (char_length(client_id) between 1 and 200),
  client_secret_enc text not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create function public.jira_get_app(p_workspace uuid)
returns table (client_id text, client_secret_enc text)
language sql security definer set search_path = '' as $$
  select a.client_id, a.client_secret_enc from private.jira_apps a where a.workspace_id = p_workspace
$$;

create function public.jira_save_app(p_workspace uuid, p_user uuid, p_client_id text, p_client_secret_enc text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- Tokens issued to another app cannot be refreshed with this one.
  if not exists (select 1 from private.jira_apps a where a.workspace_id = p_workspace and a.client_id = p_client_id) then
    delete from private.jira_connections where workspace_id = p_workspace;
  end if;
  insert into private.jira_apps (workspace_id, client_id, client_secret_enc, updated_by)
  values (p_workspace, p_client_id, p_client_secret_enc, p_user)
  on conflict (workspace_id) do update set
    client_id = excluded.client_id, client_secret_enc = excluded.client_secret_enc, updated_by = excluded.updated_by, updated_at = now();
  insert into public.activity_log (workspace_id, actor_id, kind, message, detail)
  values (p_workspace, p_user, 'connectors', 'Saved the Atlassian app for Jira', '{}'::jsonb);
end $$;

revoke all on function public.jira_get_app(uuid), public.jira_save_app(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.jira_get_app(uuid), public.jira_save_app(uuid, uuid, text, text) to service_role;
