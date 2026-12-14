-- Shared element library: one row per element of an app ("Login button") that the workspace's test cases point at.
--
-- Fixing an element's locator here fixes every test case that uses it, authorized ones included, so only reviewers,
-- admins and owners change one. Any member reads and adds them (last write wins between reviewers), a delete is a tombstone (deleted_at), and the
-- shared_row_write trigger fills in who and when. Elements made automatically when a test case is authorized go
-- through add_shared_elements, which keeps a copy the workspace already has, so a teammate's choice of locator is
-- never overwritten by another computer linking the same element later.
-- The extension redacts names before sending (an element name comes from a recorded label).
-- Run this after 20261214090000_team_metrics_and_ci.sql.

create table public.shared_elements (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  -- The app it belongs to: an address without credentials in it.
  origin text not null default '' check (char_length(origin) <= 500 and origin !~ '//[^/]*@'),
  -- The recorded locator plan: candidates and the selected one.
  locator jsonb not null check (jsonb_typeof(locator) = 'object' and jsonb_typeof(locator -> 'candidates') = 'array'
    and pg_column_size(locator) <= 65536),
  selector text not null default '' check (char_length(selector) <= 4000),
  frame_selector text check (char_length(frame_selector) <= 2000),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);

create index shared_elements_changes on public.shared_elements (workspace_id, updated_at);

create trigger shared_elements_write before insert or update on public.shared_elements for each row execute function private.shared_row_write();

-- ---------------------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------------------

alter table public.shared_elements enable row level security;
revoke all on public.shared_elements from anon, authenticated;

create policy shared_elements_read on public.shared_elements for select to authenticated using (private.my_role(workspace_id) is not null);
create policy shared_elements_add on public.shared_elements for insert to authenticated with check (private.my_role(workspace_id) is not null);
create policy shared_elements_change on public.shared_elements for update to authenticated
  using (private.my_role(workspace_id) in ('owner', 'admin', 'reviewer'))
  with check (private.my_role(workspace_id) in ('owner', 'admin', 'reviewer'));

grant select, insert, update on public.shared_elements to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Adding linked elements: keep what the workspace already has, return the workspace's copies
-- ---------------------------------------------------------------------------------------------------------

create function public.add_shared_elements(p_workspace uuid, p_elements jsonb)
returns setof public.shared_elements language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if p_elements is null or jsonb_typeof(p_elements) <> 'array' then
    raise exception 'Elements must be a list.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_elements) > 500 then
    raise exception 'Send at most 500 elements at once.' using errcode = '22023';
  end if;

  insert into public.shared_elements (workspace_id, id, name, origin, locator, selector, frame_selector)
  select p_workspace, e->>'id', e->>'name', coalesce(e->>'origin', ''), e->'locator', coalesce(e->>'selector', ''), e->>'frame_selector'
  from jsonb_array_elements(p_elements) e
  on conflict (workspace_id, id) do nothing;

  return query
    select s.* from public.shared_elements s
    where s.workspace_id = p_workspace and s.id in (select e->>'id' from jsonb_array_elements(p_elements) e);
exception
  when check_violation or not_null_violation then
    raise exception 'Some elements were not valid: each needs an id, a name and a recorded locator.' using errcode = '22023';
end;
$$;

revoke all on function public.add_shared_elements(uuid, jsonb) from public, anon;
grant execute on function public.add_shared_elements(uuid, jsonb) to authenticated;
