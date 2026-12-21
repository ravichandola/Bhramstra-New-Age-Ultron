-- API Workbench saved requests (docs/plans/2026-12-21-workbench-saved-requests.md).
-- Run this after 20261226090000_api_workbench.sql.
--
-- Collections, folders and requests live in private tables that nobody can read or write directly. Everything goes
-- through the functions below, and each one first checks that the caller is a member and that the workspace has
-- API Workbench turned on. Every content save is an immutable revision.

alter table public.activity_log drop constraint if exists activity_log_kind_check;
alter table public.activity_log add constraint activity_log_kind_check
  check (kind in ('members', 'test_cases', 'rules', 'sign_in', 'workspace', 'suites', 'runs', 'retention', 'scans', 'settings', 'ci', 'connectors', 'workbench'));

-- ---------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------

-- A collection when parent_id is null, otherwise a folder inside another one.
create table private.api_collections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  unique (workspace_id, id),
  -- A folder cannot point into another workspace.
  foreign key (workspace_id, parent_id) references private.api_collections (workspace_id, id)
);
create index api_collections_live on private.api_collections (workspace_id) where deleted_at is null;

create table private.api_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  collection_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  head_revision integer not null default 1 check (head_revision >= 1),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  unique (workspace_id, id),
  foreign key (workspace_id, collection_id) references private.api_collections (workspace_id, id)
);
create index api_requests_live on private.api_requests (workspace_id, collection_id) where deleted_at is null;

-- One row per save. Never changed, so a run or a suite can point at "request X, revision N" for good.
create table private.api_request_revisions (
  workspace_id uuid not null,
  request_id uuid not null,
  revision integer not null check (revision >= 1),
  content jsonb not null,
  content_hash text not null,
  bytes integer not null,
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  primary key (workspace_id, request_id, revision),
  foreign key (workspace_id, request_id) references private.api_requests (workspace_id, id) on delete cascade
);

alter table private.api_collections enable row level security;
alter table private.api_requests enable row level security;
alter table private.api_request_revisions enable row level security;
revoke all on private.api_collections, private.api_requests, private.api_request_revisions from public, anon, authenticated;

create trigger api_collections_write before insert or update on private.api_collections
  for each row execute function private.shared_row_write();
create trigger api_requests_write before insert or update on private.api_requests
  for each row execute function private.shared_row_write();

-- The only change a revision allows is its author becoming null, which is what deleting that account does.
create function private.api_revision_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'created_by') is distinct from (to_jsonb(old) - 'created_by')
     or (new.created_by is not null and new.created_by is distinct from old.created_by) then
    raise exception 'A saved request revision cannot be changed.' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger api_request_revisions_immutable before update on private.api_request_revisions
  for each row execute function private.api_revision_immutable();

-- ---------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------

-- Every Workbench function starts here: a member of any role, in a workspace where the Workbench is on.
create function private.workbench_member(p_workspace uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
end $$;

create function private.api_checked_name(p_name text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  if char_length(v_name) not between 1 and 200 then
    raise exception 'Give it a name of 1 to 200 characters.' using errcode = '22023';
  end if;
  return v_name;
end $$;

-- How many levels deep a folder is. A collection is 1.
create function private.api_folder_depth(p_workspace uuid, p_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select id, parent_id, 1 as depth from private.api_collections where workspace_id = p_workspace and id = p_id
    union all
    select c.id, c.parent_id, up.depth + 1
      from private.api_collections c join up on c.id = up.parent_id and c.workspace_id = p_workspace
  )
  select coalesce(max(depth), 0) from up
$$;

revoke all on function private.workbench_member(uuid), private.api_checked_name(text),
  private.api_folder_depth(uuid, uuid), private.api_revision_immutable() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Tree and folders
-- ---------------------------------------------------------------------------------------------------------

create function public.api_saved_tree(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.workbench_member(p_workspace);
  return jsonb_build_object(
    'folders', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'parentId', c.parent_id, 'name', c.name) order by c.name, c.id)
        from private.api_collections c where c.workspace_id = p_workspace and c.deleted_at is null), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', q.id, 'folderId', q.collection_id, 'name', q.name, 'revision', q.head_revision,
          'method', r.content -> 'definition' ->> 'method', 'updatedAt', q.updated_at,
          'updatedByName', private.name_of(q.updated_by)) order by q.name, q.id)
        from private.api_requests q
        join private.api_request_revisions r
          on r.workspace_id = q.workspace_id and r.request_id = q.id and r.revision = q.head_revision
       where q.workspace_id = p_workspace and q.deleted_at is null), '[]'::jsonb));
end $$;

create function public.api_create_folder(p_workspace uuid, p_parent uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_id uuid;
begin
  perform private.workbench_member(p_workspace);
  v_name := private.api_checked_name(p_name);

  if p_parent is not null then
    if not exists (select 1 from private.api_collections where workspace_id = p_workspace and id = p_parent and deleted_at is null) then
      raise exception 'That folder no longer exists.' using errcode = 'P0002';
    end if;
    if private.api_folder_depth(p_workspace, p_parent) >= 6 then
      raise exception 'Folders can be nested 6 levels deep.' using errcode = '22023';
    end if;
  end if;
  if (select count(*) from private.api_collections where workspace_id = p_workspace and deleted_at is null) >= 500 then
    raise exception 'A workspace can hold 500 collections and folders.' using errcode = '22023';
  end if;

  insert into private.api_collections (workspace_id, parent_id, name) values (p_workspace, p_parent, v_name)
  returning id into v_id;
  perform private.log(p_workspace, 'workbench',
    case when p_parent is null then 'Created the API collection "' else 'Created the API folder "' end || v_name || '"',
    jsonb_build_object('folder', v_id));
  return jsonb_build_object('id', v_id, 'parentId', p_parent, 'name', v_name);
end $$;

create function public.api_rename_folder(p_workspace uuid, p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_old text;
begin
  perform private.workbench_member(p_workspace);
  v_name := private.api_checked_name(p_name);
  select name into v_old from private.api_collections where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    raise exception 'That folder no longer exists.' using errcode = 'P0002';
  end if;
  update private.api_collections set name = v_name where workspace_id = p_workspace and id = p_id;
  perform private.log(p_workspace, 'workbench', 'Renamed the API folder "' || v_old || '" to "' || v_name || '"', jsonb_build_object('folder', p_id));
end $$;

-- Deletes the folder, the folders inside it and every request in them. Revisions stay. Returns the requests deleted.
create function public.api_delete_folder(p_workspace uuid, p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_ids uuid[];
  v_requests integer;
begin
  perform private.workbench_member(p_workspace);
  select name into v_name from private.api_collections where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    raise exception 'That folder no longer exists.' using errcode = 'P0002';
  end if;

  with recursive down as (
    select id from private.api_collections where workspace_id = p_workspace and id = p_id
    union all
    select c.id from private.api_collections c join down on c.parent_id = down.id
     where c.workspace_id = p_workspace and c.deleted_at is null
  )
  select array_agg(id) into v_ids from down;

  update private.api_collections set deleted_at = now(), deleted_by = auth.uid()
   where workspace_id = p_workspace and id = any (v_ids) and deleted_at is null;
  with gone as (
    update private.api_requests set deleted_at = now(), deleted_by = auth.uid()
     where workspace_id = p_workspace and collection_id = any (v_ids) and deleted_at is null
     returning 1)
  select count(*) into v_requests from gone;

  perform private.log(p_workspace, 'workbench',
    'Deleted the API folder "' || v_name || '" and ' || v_requests || case when v_requests = 1 then ' request' else ' requests' end,
    jsonb_build_object('folder', p_id, 'requests', v_requests));
  return v_requests;
end $$;

revoke all on function public.api_saved_tree(uuid), public.api_create_folder(uuid, uuid, text),
  public.api_rename_folder(uuid, uuid, text), public.api_delete_folder(uuid, uuid) from public, anon;
grant execute on function public.api_saved_tree(uuid), public.api_create_folder(uuid, uuid, text),
  public.api_rename_folder(uuid, uuid, text), public.api_delete_folder(uuid, uuid) to authenticated;
