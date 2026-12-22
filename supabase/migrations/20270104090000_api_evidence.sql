-- API Workbench evidence (docs/plans/workbench/16-evidence-browser-to-api.md, WB-EVD-01 to 03, WB-EXT-10).
-- Run this after 20261229090000_api_saved_request_oauth.sql.
--
-- A spec kept "for matching" becomes an immutable revision with its operations. A person reviews a candidate and
-- confirms an evidence link between a recorded browser step and an operation. Nothing here stores recorded
-- values: only a step reference, the operation, a score and the reason. Tables are private; use the functions.

-- ---------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------

-- One row per distinct spec file (by hash) per spec key, so importing the same file twice is one revision.
create table private.api_spec_revisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  spec_key text not null check (char_length(btrim(spec_key)) between 1 and 200),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  operation_count integer not null check (operation_count between 0 and 2000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, spec_key, content_hash)
);

create table private.api_operations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  spec_revision_id uuid not null,
  method text not null check (method in ('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS')),
  path_template text not null check (char_length(path_template) between 1 and 500 and path_template like '/%'),
  operation_id text check (char_length(operation_id) <= 200),
  summary text check (char_length(summary) <= 300),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  -- What matching and drafts need from the spec: { bodyKeys, statuses, example }. Spec values only, never recorded ones.
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 70000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (spec_revision_id, method, path_template),
  foreign key (workspace_id, spec_revision_id) references private.api_spec_revisions (workspace_id, id) on delete cascade
);
create index api_operations_by_spec on private.api_operations (workspace_id, spec_revision_id);

-- A reviewed link. confidence and reason are what the matcher said; reviewed_by is the person who confirmed it.
create table private.api_evidence_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  operation_id uuid not null,
  step_ref text not null check (char_length(step_ref) between 1 and 200),
  request_id uuid,
  run_ref text check (char_length(run_ref) <= 200),
  source text not null default 'browser_step' check (source in ('browser_step', 'manual')),
  confidence numeric(4, 3) not null check (confidence between 0 and 1),
  reason text not null check (char_length(reason) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, operation_id, step_ref),
  foreign key (workspace_id, operation_id) references private.api_operations (workspace_id, id) on delete cascade
);
create index api_evidence_links_by_step on private.api_evidence_links (workspace_id, step_ref);

alter table private.api_spec_revisions enable row level security;
alter table private.api_operations enable row level security;
alter table private.api_evidence_links enable row level security;
revoke all on private.api_spec_revisions, private.api_operations, private.api_evidence_links from public, anon, authenticated;

create trigger api_spec_revisions_write before insert or update on private.api_spec_revisions
  for each row execute function private.shared_row_write();
create trigger api_operations_write before insert or update on private.api_operations
  for each row execute function private.shared_row_write();
create trigger api_evidence_links_write before insert or update on private.api_evidence_links
  for each row execute function private.shared_row_write();

-- ---------------------------------------------------------------------------------------------------------
-- Role matrix
--   keep a spec ........ owner, admin, tester
--   read ............... every member
--   confirm a link ..... owner, admin, reviewer, tester (a person; the caller is recorded as the reviewer)
--   remove a link ...... owner, admin, or the person who confirmed it
-- ---------------------------------------------------------------------------------------------------------

-- Keeps a spec for matching. p_operations is an array of
-- { method, pathTemplate, operationId?, summary?, tags?, details? }. The same file (same hash) again returns the revision it has.
create function public.api_keep_spec(
  p_workspace uuid, p_spec_key text, p_title text, p_hash text, p_operations jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_count integer;
  v_op jsonb;
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'tester']::public.workspace_role[]);
  if p_operations is null or jsonb_typeof(p_operations) <> 'array' then
    raise exception 'Give the operations as a list.' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_operations);
  if v_count > 2000 then
    raise exception 'A spec can keep 2000 operations.' using errcode = '22023';
  end if;
  if (select count(*) from private.api_spec_revisions where workspace_id = p_workspace) >= 500 then
    raise exception 'A workspace can keep 500 spec revisions.' using errcode = '22023';
  end if;

  select id into v_id from private.api_spec_revisions
   where workspace_id = p_workspace and spec_key = btrim(coalesce(p_spec_key, '')) and content_hash = p_hash;
  if found then
    return jsonb_build_object('revisionId', v_id, 'created', false, 'operationCount', v_count);
  end if;

  insert into private.api_spec_revisions (workspace_id, spec_key, title, content_hash, operation_count)
  values (p_workspace, btrim(coalesce(p_spec_key, '')), btrim(coalesce(p_title, '')), p_hash, v_count)
  returning id into v_id;

  for v_op in select * from jsonb_array_elements(p_operations) loop
    insert into private.api_operations (workspace_id, spec_revision_id, method, path_template, operation_id, summary, tags, details)
    values (p_workspace, v_id, upper(v_op ->> 'method'), v_op ->> 'pathTemplate', v_op ->> 'operationId', v_op ->> 'summary',
            coalesce(array(select jsonb_array_elements_text(coalesce(v_op -> 'tags', '[]'::jsonb))), '{}'),
            coalesce(v_op -> 'details', '{}'::jsonb));
  end loop;

  perform private.log(p_workspace, 'workbench', 'Kept an API spec for evidence matching', jsonb_build_object('specRevision', v_id));
  return jsonb_build_object('revisionId', v_id, 'created', true, 'operationCount', v_count);
end $$;

-- The operations of the newest revision of each spec (or of one revision), for matching and for the Coverage view.
create function public.api_operations_list(p_workspace uuid, p_spec_revision uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', o.id, 'specRevisionId', o.spec_revision_id, 'specKey', r.spec_key, 'specTitle', r.title,
        'method', o.method, 'pathTemplate', o.path_template, 'operationId', o.operation_id,
        'summary', o.summary, 'tags', to_jsonb(o.tags), 'details', o.details) order by r.spec_key, o.path_template, o.method)
      from private.api_operations o
      join private.api_spec_revisions r on r.workspace_id = o.workspace_id and r.id = o.spec_revision_id
     where o.workspace_id = p_workspace
       and case when p_spec_revision is null
                then r.created_at = (select max(r2.created_at) from private.api_spec_revisions r2
                                      where r2.workspace_id = r.workspace_id and r2.spec_key = r.spec_key)
                else r.id = p_spec_revision end), '[]'::jsonb);
end $$;

-- A person reviewed a candidate and confirmed it. Confirming again updates the same link.
create function public.api_confirm_evidence_link(
  p_workspace uuid, p_operation uuid, p_step_ref text, p_confidence numeric, p_reason text, p_request uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  perform 1 from private.api_operations where workspace_id = p_workspace and id = p_operation;
  if not found then
    raise exception 'That operation no longer exists.' using errcode = 'P0002';
  end if;
  if p_request is not null then
    perform 1 from private.api_requests where workspace_id = p_workspace and id = p_request and deleted_at is null;
    if not found then
      raise exception 'That request no longer exists.' using errcode = 'P0002';
    end if;
  end if;
  if (select count(*) from private.api_evidence_links where workspace_id = p_workspace) >= 20000 then
    raise exception 'A workspace can hold 20000 evidence links.' using errcode = '22023';
  end if;

  insert into private.api_evidence_links (workspace_id, operation_id, step_ref, request_id, confidence, reason, reviewed_by, reviewed_at)
  values (p_workspace, p_operation, btrim(coalesce(p_step_ref, '')), p_request, p_confidence, coalesce(p_reason, ''), auth.uid(), now())
  on conflict (workspace_id, operation_id, step_ref) do update
    set request_id = coalesce(excluded.request_id, private.api_evidence_links.request_id),
        confidence = excluded.confidence, reason = excluded.reason,
        reviewed_by = auth.uid(), reviewed_at = now()
  returning id into v_id;

  perform private.log(p_workspace, 'workbench', 'Confirmed an API evidence link',
    jsonb_build_object('link', v_id, 'operation', p_operation));
  return jsonb_build_object('id', v_id, 'operationId', p_operation, 'stepRef', btrim(p_step_ref));
end $$;

create function public.api_remove_evidence_link(p_workspace uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_by uuid;
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select reviewed_by into v_by from private.api_evidence_links where workspace_id = p_workspace and id = p_id for update;
  if not found then
    raise exception 'That link no longer exists.' using errcode = 'P0002';
  end if;
  if v_by is distinct from auth.uid()
     and private.my_role(p_workspace) not in ('owner', 'admin') then
    raise exception 'Only an owner, an admin or the person who confirmed it can remove this link.' using errcode = '42501';
  end if;
  delete from private.api_evidence_links where workspace_id = p_workspace and id = p_id;
  perform private.log(p_workspace, 'workbench', 'Removed an API evidence link', jsonb_build_object('link', p_id));
end $$;

-- The links of one step, or all of them.
create function public.api_evidence_links_list(p_workspace uuid, p_step_ref text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', l.id, 'operationId', l.operation_id, 'stepRef', l.step_ref, 'requestId', l.request_id,
        'confidence', l.confidence, 'reason', l.reason, 'reviewedAt', l.reviewed_at,
        'reviewedByName', private.name_of(l.reviewed_by)) order by l.reviewed_at desc, l.id)
      from private.api_evidence_links l
     where l.workspace_id = p_workspace and (p_step_ref is null or l.step_ref = p_step_ref)), '[]'::jsonb);
end $$;

-- Coverage: for each operation of the newest revision of each spec, how many reviewed links it has.
create function public.api_evidence_coverage(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return private.api_evidence_read(p_workspace);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- WB-EXT-10: an example read for other features
--
-- Another feature's security-definer function may call this to read operations and their reviewed links in a
-- workspace. It re-checks that the caller is a member with the Workbench on, so it cannot be used to read
-- another workspace. It returns ids, methods, templates and counts, never recorded data.
-- ---------------------------------------------------------------------------------------------------------
create function private.api_evidence_read(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_api_workbench(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'operationId', o.id, 'specKey', r.spec_key, 'method', o.method, 'pathTemplate', o.path_template,
        'linkCount', (select count(*) from private.api_evidence_links l where l.workspace_id = o.workspace_id and l.operation_id = o.id),
        'stepRefs', coalesce((select jsonb_agg(l.step_ref order by l.step_ref) from private.api_evidence_links l
                               where l.workspace_id = o.workspace_id and l.operation_id = o.id), '[]'::jsonb)
      ) order by r.spec_key, o.path_template, o.method)
      from private.api_operations o
      join private.api_spec_revisions r on r.workspace_id = o.workspace_id and r.id = o.spec_revision_id
     where o.workspace_id = p_workspace
       and r.created_at = (select max(r2.created_at) from private.api_spec_revisions r2
                            where r2.workspace_id = r.workspace_id and r2.spec_key = r.spec_key)), '[]'::jsonb);
end $$;

revoke all on function private.api_evidence_read(uuid) from public, anon, authenticated;
revoke all on function public.api_keep_spec(uuid, text, text, text, jsonb),
  public.api_operations_list(uuid, uuid),
  public.api_confirm_evidence_link(uuid, uuid, text, numeric, text, uuid),
  public.api_remove_evidence_link(uuid, uuid),
  public.api_evidence_links_list(uuid, text),
  public.api_evidence_coverage(uuid) from public, anon;
grant execute on function public.api_keep_spec(uuid, text, text, text, jsonb),
  public.api_operations_list(uuid, uuid),
  public.api_confirm_evidence_link(uuid, uuid, text, numeric, text, uuid),
  public.api_remove_evidence_link(uuid, uuid),
  public.api_evidence_links_list(uuid, text),
  public.api_evidence_coverage(uuid) to authenticated;
