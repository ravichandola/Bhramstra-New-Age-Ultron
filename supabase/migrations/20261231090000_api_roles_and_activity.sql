-- API Workbench RBAC matrix and structured activity log events (docs/plans/workbench/06-roles-and-activity-log.md).
-- Run this after 20261230090000_api_saved_request_bodies.sql.
-- Mirrors packages/api-contracts/src/workbenchRoles.ts; supabase/tests/apiRolesAndActivity.test.ts checks for drift.

create or replace function private.api_role_allows(p_role public.workspace_role, p_action text)
returns boolean language sql immutable set search_path = '' as $$
  select case p_action
    when 'request.write' then p_role in ('owner', 'admin', 'reviewer', 'tester')
    when 'request.run' then p_role in ('owner', 'admin', 'reviewer', 'tester')
    when 'environment.write' then p_role in ('owner', 'admin', 'reviewer', 'tester')
    when 'environment.hosts' then p_role in ('owner', 'admin')
    when 'suite.write' then p_role in ('owner', 'admin', 'reviewer', 'tester')
    when 'suite.approve' then p_role in ('owner', 'admin', 'reviewer')
    when 'settings.write' then p_role in ('owner', 'admin')
    when 'secret_ref.write' then p_role in ('owner', 'admin')
    else false
  end
$$;

create or replace function private.require_workbench_action(p_workspace uuid, p_action text)
returns void language plpgsql stable set search_path = '' as $$
declare
  v_roles public.workspace_role[];
begin
  select coalesce(array_agg(r), '{}'::public.workspace_role[]) into v_roles
    from unnest(array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]) as r
   where private.api_role_allows(r, p_action);
  perform private.require_api_workbench(p_workspace, v_roles);
end $$;

-- Structured Workbench activity log helper. Callers pass IDs, names, revisions and changed field lists only —
-- never URLs, headers, bodies, variables or secret values.
create or replace function private.api_log_event(
  p_workspace uuid,
  p_event text,
  p_message text,
  p_detail jsonb default '{}'::jsonb
) returns void language sql security definer set search_path = '' as $$
  select private.log(
    p_workspace,
    'workbench',
    p_message,
    coalesce(p_detail, '{}'::jsonb) || jsonb_build_object('event', p_event)
  )
$$;

-- Update workspace feature toggle trigger to record structured workbench.settings.updated entries.
create or replace function private.api_workbench_setting_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.api_log_event(
    new.workspace_id,
    'workbench.settings.updated',
    case when new.api_workbench then 'Enabled API Workbench' else 'Disabled API Workbench' end,
    jsonb_build_object('fields', jsonb_build_array('api_workbench'), 'enabled', new.api_workbench)
  );
  return new;
end $$;

-- Update saved-request RPCs to enforce private.require_workbench_action and emit structured event names.
create or replace function public.api_saved_tree(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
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

create or replace function public.api_create_folder(p_workspace uuid, p_parent uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_id uuid;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  v_name := private.api_checked_name(p_name);

  if p_parent is not null then
    perform 1 from private.api_collections where workspace_id = p_workspace and id = p_parent and deleted_at is null for share;
    if not found then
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
  perform private.api_log_event(
    p_workspace,
    'workbench.collection.created',
    case when p_parent is null then 'Created the API collection "' else 'Created the API folder "' end || v_name || '"',
    jsonb_build_object('folder', v_id, 'fields', jsonb_build_array('name', 'parentId'))
  );
  return jsonb_build_object('id', v_id, 'parentId', p_parent, 'name', v_name);
end $$;

create or replace function public.api_rename_folder(p_workspace uuid, p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_old text;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  v_name := private.api_checked_name(p_name);
  select name into v_old from private.api_collections where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    raise exception 'That folder no longer exists.' using errcode = 'P0002';
  end if;
  update private.api_collections set name = v_name where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(
    p_workspace,
    'workbench.collection.updated',
    'Renamed the API folder "' || v_old || '" to "' || v_name || '"',
    jsonb_build_object('folder', p_id, 'fields', jsonb_build_array('name'))
  );
end $$;

create or replace function public.api_delete_folder(p_workspace uuid, p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_ids uuid[];
  v_requests integer;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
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

  perform private.api_log_event(
    p_workspace,
    'workbench.collection.deleted',
    'Deleted the API folder "' || v_name || '" and ' || v_requests || case when v_requests = 1 then ' request' else ' requests' end,
    jsonb_build_object('folder', p_id, 'requests', v_requests)
  );
  return v_requests;
end $$;

create or replace function public.api_create_request(p_workspace uuid, p_folder uuid, p_name text, p_content jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_id uuid;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  v_name := private.api_checked_name(p_name);
  perform private.api_checked_content(p_content);
  v_id := private.api_add_request(p_workspace, p_folder, v_name, p_content);
  perform private.api_log_event(
    p_workspace,
    'workbench.request.created',
    'Saved the API request "' || v_name || '"',
    jsonb_build_object('request', v_id, 'folder', p_folder, 'revision', 1)
  );
  return private.api_opened(p_workspace, v_id);
end $$;

create or replace function public.api_save_request(p_workspace uuid, p_id uuid, p_content jsonb, p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  q private.api_requests;
  v_hash text;
  v_next integer;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'Say which revision you started from.' using errcode = '22023';
  end if;
  perform private.api_checked_content(p_content);

  select * into q from private.api_requests where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    perform private.api_missing_request();
  end if;

  v_hash := private.api_content_hash(p_content);
  if v_hash = (select content_hash from private.api_request_revisions
                where workspace_id = p_workspace and request_id = p_id and revision = q.head_revision) then
    return jsonb_build_object('status', 'unchanged', 'request', private.api_opened(p_workspace, p_id));
  end if;
  if q.head_revision <> p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'head', private.api_opened(p_workspace, p_id));
  end if;

  v_next := q.head_revision + 1;
  insert into private.api_request_revisions (workspace_id, request_id, revision, content, content_hash, bytes, created_by, created_by_name)
  values (p_workspace, p_id, v_next, p_content, v_hash, octet_length(p_content::text), auth.uid(), private.name_of(auth.uid()));
  update private.api_requests set head_revision = v_next where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(
    p_workspace,
    'workbench.request.updated',
    'Saved the API request "' || q.name || '" (revision ' || v_next || ')',
    jsonb_build_object('request', p_id, 'revision', v_next, 'fields', jsonb_build_array('content'))
  );
  return jsonb_build_object('status', 'saved', 'request', private.api_opened(p_workspace, p_id));
end $$;

create or replace function public.api_open_request(p_workspace uuid, p_id uuid, p_revision integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return private.api_opened(p_workspace, p_id, p_revision);
end $$;

create or replace function public.api_request_revisions(p_workspace uuid, p_id uuid, p_before integer default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  if not exists (select 1 from private.api_requests where workspace_id = p_workspace and id = p_id and deleted_at is null) then
    perform private.api_missing_request();
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('revision', x.revision, 'contentHash', x.content_hash, 'bytes', x.bytes,
                                        'createdAt', x.created_at, 'createdByName', x.created_by_name) order by x.revision desc)
      from (select * from private.api_request_revisions
             where workspace_id = p_workspace and request_id = p_id and (p_before is null or revision < p_before)
             order by revision desc limit least(greatest(coalesce(p_limit, 50), 1), 100)) x), '[]'::jsonb);
end $$;

create or replace function public.api_rename_request(p_workspace uuid, p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_old text;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  v_name := private.api_checked_name(p_name);
  select name into v_old from private.api_requests where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    perform private.api_missing_request();
  end if;
  update private.api_requests set name = v_name where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(
    p_workspace,
    'workbench.request.updated',
    'Renamed the API request "' || v_old || '" to "' || v_name || '"',
    jsonb_build_object('request', p_id, 'fields', jsonb_build_array('name'))
  );
end $$;

create or replace function public.api_move_request(p_workspace uuid, p_id uuid, p_folder uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  perform private.api_live_folder(p_workspace, p_folder);
  select name into v_name from private.api_requests where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    perform private.api_missing_request();
  end if;
  update private.api_requests set collection_id = p_folder where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(
    p_workspace,
    'workbench.request.moved',
    'Moved the API request "' || v_name || '"',
    jsonb_build_object('request', p_id, 'folder', p_folder, 'fields', jsonb_build_array('folderId'))
  );
end $$;

create or replace function public.api_duplicate_request(p_workspace uuid, p_id uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  q private.api_requests;
  v_content jsonb;
  v_id uuid;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  v_name := private.api_checked_name(p_name);
  select * into q from private.api_requests where workspace_id = p_workspace and id = p_id and deleted_at is null;
  if not found then
    perform private.api_missing_request();
  end if;
  select content into v_content from private.api_request_revisions
   where workspace_id = p_workspace and request_id = p_id and revision = q.head_revision;
  v_id := private.api_add_request(p_workspace, q.collection_id, v_name, v_content);
  perform private.api_log_event(
    p_workspace,
    'workbench.request.created',
    'Duplicated the API request "' || q.name || '" as "' || v_name || '"',
    jsonb_build_object('request', v_id, 'from', p_id, 'folder', q.collection_id, 'revision', 1)
  );
  return private.api_opened(p_workspace, v_id);
end $$;

create or replace function public.api_delete_request(p_workspace uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform private.require_workbench_action(p_workspace, 'request.write');
  select name into v_name from private.api_requests where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    perform private.api_missing_request();
  end if;
  update private.api_requests set deleted_at = now(), deleted_by = auth.uid() where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(
    p_workspace,
    'workbench.request.deleted',
    'Deleted the API request "' || v_name || '"',
    jsonb_build_object('request', p_id)
  );
end $$;

revoke all on function private.api_role_allows(public.workspace_role, text),
  private.require_workbench_action(uuid, text),
  private.api_log_event(uuid, text, text, jsonb)
  from public, anon, authenticated;
