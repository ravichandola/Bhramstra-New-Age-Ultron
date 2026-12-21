-- API Workbench suites (docs/plans/workbench/11-suites-and-approval.md, WB-RUN-01, WB-RUN-02).
-- Run this after 20261231120000_api_saved_request_assertions.sql.
-- A suite is an ordered list of steps that pin saved-request revisions (ADR-010), plus an optional data file.
-- Every save is an immutable revision. A reviewer approves one revision; editing never moves the approval.

create table private.api_suites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  head_revision integer not null default 1 check (head_revision >= 1),
  -- The revision a CI run or a schedule may use. Null until someone approves one.
  approved_revision integer check (approved_revision >= 1),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references auth.users (id) on delete set null,
  unique (workspace_id, id)
);
create index api_suites_live on private.api_suites (workspace_id) where deleted_at is null;

create table private.api_suite_revisions (
  workspace_id uuid not null,
  suite_id uuid not null,
  revision integer not null check (revision >= 1),
  steps jsonb not null,
  data jsonb,
  content_hash text not null,
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  approved_by uuid references auth.users (id) on delete set null,
  approved_by_name text,
  approved_at timestamptz,
  primary key (workspace_id, suite_id, revision),
  foreign key (workspace_id, suite_id) references private.api_suites (workspace_id, id) on delete cascade
);

alter table private.api_suites
  add constraint api_suites_approved_exists
  foreign key (workspace_id, id, approved_revision) references private.api_suite_revisions (workspace_id, suite_id, revision)
  deferrable initially deferred;
-- A partial foreign key on a nullable column is only checked when approved_revision is set (MATCH SIMPLE).

alter table private.api_suites enable row level security;
alter table private.api_suite_revisions enable row level security;
revoke all on private.api_suites, private.api_suite_revisions from public, anon, authenticated;

create trigger api_suites_write before insert or update on private.api_suites
  for each row execute function private.shared_row_write();

-- A revision never changes. The only moves: its author becoming null (that account was deleted), and the one-time
-- step from "not approved" to "approved".
create function private.api_suite_revision_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'created_by' - 'approved_by' - 'approved_by_name' - 'approved_at')
     is distinct from (to_jsonb(old) - 'created_by' - 'approved_by' - 'approved_by_name' - 'approved_at')
     or (new.created_by is not null and new.created_by is distinct from old.created_by) then
    raise exception 'A suite revision cannot be changed.' using errcode = '42501';
  end if;
  if old.approved_at is not null
     and (new.approved_at is distinct from old.approved_at
          or (new.approved_by is not null and new.approved_by is distinct from old.approved_by)) then
    raise exception 'An approved suite revision cannot be changed.' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger api_suite_revisions_immutable before update on private.api_suite_revisions
  for each row execute function private.api_suite_revision_immutable();

-- ---------------------------------------------------------------------------------------------------------
-- Validation. Repeats packages/api-contracts/src/suite.ts as a backstop.
-- ---------------------------------------------------------------------------------------------------------

-- Column names are checked with private.api_is_credential_name (20261231100000_api_environments.sql).

create function private.api_checked_suite_data(p_data jsonb) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_col text;
  v_row jsonb;
begin
  if p_data is null or p_data = 'null'::jsonb then
    return;
  end if;
  if jsonb_typeof(p_data) is distinct from 'object'
     or jsonb_typeof(p_data -> 'columns') is distinct from 'array'
     or jsonb_typeof(p_data -> 'rows') is distinct from 'array'
     or (p_data - 'columns' - 'rows') <> '{}'::jsonb then
    raise exception 'The data file must have columns and rows.' using errcode = '22023';
  end if;
  if octet_length(p_data::text) > 1310720 then
    raise exception 'The data file is larger than 1 MB.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_data -> 'columns') < 1 or jsonb_array_length(p_data -> 'columns') > 50 then
    raise exception 'A data file can have 1 to 50 columns.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_data -> 'rows') > 1000 then
    raise exception 'A data file can have 1,000 rows.' using errcode = '22023';
  end if;
  if (select count(distinct c) from jsonb_array_elements(p_data -> 'columns') c) <> jsonb_array_length(p_data -> 'columns') then
    raise exception 'Column names must be unique.' using errcode = '22023';
  end if;
  for v_col in select jsonb_array_elements(p_data -> 'columns')::text loop
    if v_col !~ '^"[A-Za-z_][A-Za-z0-9_]{0,63}"$' then
      raise exception 'A column name is letters, digits and underscores, and does not start with a digit.' using errcode = '22023';
    end if;
    if private.api_is_credential_name(trim(both '"' from v_col)) then
      raise exception 'The column "%" looks like a credential. Keep secrets out of data files: use a secret reference instead.',
        trim(both '"' from v_col) using errcode = '22023';
    end if;
  end loop;
  for v_row in select jsonb_array_elements(p_data -> 'rows') loop
    if jsonb_typeof(v_row) is distinct from 'object'
       or exists (select 1 from jsonb_each(v_row) e
                   where jsonb_typeof(e.value) is distinct from 'string' or not (p_data -> 'columns') ? e.key) then
      raise exception 'Every row needs text cells for columns in the header.' using errcode = '22023';
    end if;
  end loop;
end $$;

create function private.api_checked_suite(p_workspace uuid, p_definition jsonb) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_step jsonb;
begin
  if jsonb_typeof(p_definition) is distinct from 'object'
     or p_definition -> 'format' is distinct from '1'::jsonb
     or jsonb_typeof(p_definition -> 'steps') is distinct from 'array'
     or (p_definition - 'format' - 'steps' - 'data') <> '{}'::jsonb then
    raise exception 'This is not a suite.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_definition -> 'steps') > 100 then
    raise exception 'A suite can have 100 steps.' using errcode = '22023';
  end if;
  if (select count(distinct s ->> 'id') from jsonb_array_elements(p_definition -> 'steps') s) <> jsonb_array_length(p_definition -> 'steps') then
    raise exception 'Step ids must be unique.' using errcode = '22023';
  end if;
  for v_step in select jsonb_array_elements(p_definition -> 'steps') loop
    if jsonb_typeof(v_step) is distinct from 'object'
       or (v_step - 'id' - 'requestId' - 'requestRevision' - 'environmentOverride' - 'authProfile' - 'onFail' - 'extractOverrides') <> '{}'::jsonb
       or jsonb_typeof(v_step -> 'id') is distinct from 'string' or char_length(v_step ->> 'id') not between 1 and 64
       or jsonb_typeof(v_step -> 'requestId') is distinct from 'string'
       or (v_step ->> 'requestId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_step -> 'requestRevision') is distinct from 'number'
       or (v_step ->> 'requestRevision') !~ '^[1-9][0-9]{0,8}$'
       or v_step ->> 'onFail' is distinct from 'stop' and v_step ->> 'onFail' is distinct from 'continue' then
      raise exception 'A step needs an id, a request, a pinned revision and what to do when it fails.' using errcode = '22023';
    end if;
    if (v_step ? 'environmentOverride' and jsonb_typeof(v_step -> 'environmentOverride') is distinct from 'string')
       or (v_step ? 'authProfile' and jsonb_typeof(v_step -> 'authProfile') is distinct from 'string')
       or (v_step ? 'extractOverrides' and jsonb_typeof(v_step -> 'extractOverrides') is distinct from 'array') then
      raise exception 'A step has a setting of the wrong kind.' using errcode = '22023';
    end if;
    if not exists (select 1 from private.api_request_revisions
                    where workspace_id = p_workspace and request_id = (v_step ->> 'requestId')::uuid
                      and revision = (v_step ->> 'requestRevision')::integer) then
      raise exception 'A step points to a request revision that does not exist.' using errcode = '22023';
    end if;
  end loop;
  perform private.api_checked_suite_data(p_definition -> 'data');
end $$;

create function private.api_suite_hash(p_definition jsonb) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(jsonb_build_object('steps', p_definition -> 'steps',
    'data', coalesce(nullif(p_definition -> 'data', 'null'::jsonb), 'null'::jsonb))::text, 'UTF8')), 'hex')
$$;

create function private.api_missing_suite() returns void
language plpgsql set search_path = '' as $$
begin
  raise exception 'That suite no longer exists.' using errcode = 'P0002';
end $$;

-- Ids of steps whose request was deleted. They are flagged for the reader, never dropped from the suite.
create function private.api_suite_missing_steps(p_workspace uuid, p_steps jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(s ->> 'id'), '[]'::jsonb)
    from jsonb_array_elements(p_steps) s
   where not exists (select 1 from private.api_requests q
                      where q.workspace_id = p_workspace and q.id = (s ->> 'requestId')::uuid and q.deleted_at is null)
$$;

-- A suite as the Console opens it: the head, or a given revision.
create function private.api_suite_opened(p_workspace uuid, p_id uuid, p_revision integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s private.api_suites;
  r private.api_suite_revisions;
begin
  select * into s from private.api_suites where workspace_id = p_workspace and id = p_id and deleted_at is null;
  if not found then
    perform private.api_missing_suite();
  end if;
  select * into r from private.api_suite_revisions
   where workspace_id = p_workspace and suite_id = p_id and revision = coalesce(p_revision, s.head_revision);
  if not found then
    raise exception 'That revision does not exist.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'id', s.id, 'name', s.name, 'revision', r.revision, 'headRevision', s.head_revision,
    'approvedRevision', s.approved_revision, 'contentHash', r.content_hash,
    'definition', jsonb_build_object('format', 1, 'steps', r.steps, 'data', coalesce(r.data, 'null'::jsonb)),
    'missingSteps', private.api_suite_missing_steps(p_workspace, r.steps),
    'createdAt', r.created_at, 'createdByName', r.created_by_name,
    'approvedAt', r.approved_at, 'approvedByName', r.approved_by_name);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Functions the Console calls. Reading is open to every role; saving needs suite.write, approving suite.approve.
-- Activity entries carry ids and revision numbers only (never step content or data cells).
-- ---------------------------------------------------------------------------------------------------------

create function public.api_suite_list(p_workspace uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'headRevision', s.head_revision, 'approvedRevision', s.approved_revision,
        'stepCount', jsonb_array_length(r.steps), 'rowCount', coalesce(jsonb_array_length(r.data -> 'rows'), 0),
        'updatedAt', s.updated_at, 'updatedByName', private.name_of(s.updated_by)) order by s.name, s.id)
      from private.api_suites s
      join private.api_suite_revisions r
        on r.workspace_id = s.workspace_id and r.suite_id = s.id and r.revision = s.head_revision
     where s.workspace_id = p_workspace and s.deleted_at is null), '[]'::jsonb);
end $$;

create function public.api_suite_create(p_workspace uuid, p_name text, p_definition jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  perform private.require_workbench_action(p_workspace, 'suite.write');
  if char_length(v_name) not between 1 and 200 then
    raise exception 'A suite name is 1 to 200 characters.' using errcode = '22023';
  end if;
  perform private.api_checked_suite(p_workspace, p_definition);
  if (select count(*) from private.api_suites where workspace_id = p_workspace and deleted_at is null) >= 500 then
    raise exception 'A workspace can hold 500 suites.' using errcode = '22023';
  end if;

  insert into private.api_suites (workspace_id, name) values (p_workspace, v_name) returning id into v_id;
  insert into private.api_suite_revisions (workspace_id, suite_id, revision, steps, data, content_hash, created_by, created_by_name)
  values (p_workspace, v_id, 1, p_definition -> 'steps', nullif(p_definition -> 'data', 'null'::jsonb),
          private.api_suite_hash(p_definition), auth.uid(), private.name_of(auth.uid()));
  perform private.api_log_event(p_workspace, 'workbench.suite.created', 'Created the API suite "' || v_name || '"',
    jsonb_build_object('suite', v_id, 'revision', 1));
  return private.api_suite_opened(p_workspace, v_id);
end $$;

-- Saves as the next revision when nobody saved since p_expected_revision. The approved revision stays where it is.
create function public.api_suite_save(p_workspace uuid, p_id uuid, p_definition jsonb, p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.api_suites;
  v_hash text;
  v_next integer;
begin
  perform private.require_workbench_action(p_workspace, 'suite.write');
  if p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'Say which revision you started from.' using errcode = '22023';
  end if;
  perform private.api_checked_suite(p_workspace, p_definition);

  select * into s from private.api_suites where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    perform private.api_missing_suite();
  end if;

  v_hash := private.api_suite_hash(p_definition);
  if v_hash = (select content_hash from private.api_suite_revisions
                where workspace_id = p_workspace and suite_id = p_id and revision = s.head_revision) then
    return jsonb_build_object('status', 'unchanged', 'suite', private.api_suite_opened(p_workspace, p_id));
  end if;
  if s.head_revision <> p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'head', private.api_suite_opened(p_workspace, p_id));
  end if;

  v_next := s.head_revision + 1;
  insert into private.api_suite_revisions (workspace_id, suite_id, revision, steps, data, content_hash, created_by, created_by_name)
  values (p_workspace, p_id, v_next, p_definition -> 'steps', nullif(p_definition -> 'data', 'null'::jsonb),
          v_hash, auth.uid(), private.name_of(auth.uid()));
  update private.api_suites set head_revision = v_next where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(p_workspace, 'workbench.suite.saved', 'Saved the API suite "' || s.name || '" (revision ' || v_next || ')',
    jsonb_build_object('suite', p_id, 'revision', v_next));
  return jsonb_build_object('status', 'saved', 'suite', private.api_suite_opened(p_workspace, p_id));
end $$;

create function public.api_suite_open(p_workspace uuid, p_id uuid, p_revision integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  return private.api_suite_opened(p_workspace, p_id, p_revision);
end $$;

-- Newest first, without the steps or the data. Pass the oldest revision seen as p_before for the next page.
create function public.api_suite_revisions(p_workspace uuid, p_id uuid, p_before integer default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_workbench_action(p_workspace, 'request.run');
  if not exists (select 1 from private.api_suites where workspace_id = p_workspace and id = p_id and deleted_at is null) then
    perform private.api_missing_suite();
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('revision', x.revision, 'contentHash', x.content_hash,
        'stepCount', jsonb_array_length(x.steps), 'rowCount', coalesce(jsonb_array_length(x.data -> 'rows'), 0),
        'createdAt', x.created_at, 'createdByName', x.created_by_name,
        'approvedAt', x.approved_at, 'approvedByName', x.approved_by_name) order by x.revision desc)
      from (select * from private.api_suite_revisions
             where workspace_id = p_workspace and suite_id = p_id and (p_before is null or revision < p_before)
             order by revision desc limit least(greatest(coalesce(p_limit, 50), 1), 100)) x), '[]'::jsonb);
end $$;

-- Approval pins a revision (ADR-010). The author of a revision cannot approve it, unless they are the only member of
-- the workspace (nobody else could). Approving does not change the revision; it moves approved_revision to it.
create function public.api_suite_approve(p_workspace uuid, p_id uuid, p_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s private.api_suites;
  r private.api_suite_revisions;
begin
  perform private.require_workbench_action(p_workspace, 'suite.approve');
  select * into s from private.api_suites where workspace_id = p_workspace and id = p_id and deleted_at is null for update;
  if not found then
    perform private.api_missing_suite();
  end if;
  select * into r from private.api_suite_revisions
   where workspace_id = p_workspace and suite_id = p_id and revision = p_revision for update;
  if not found then
    raise exception 'That revision does not exist.' using errcode = 'P0002';
  end if;
  if r.created_by is not distinct from auth.uid()
     and (select count(*) from public.workspace_members where workspace_id = p_workspace) > 1 then
    raise exception 'You wrote this revision, so someone else has to approve it.' using errcode = '42501';
  end if;
  if private.api_suite_missing_steps(p_workspace, r.steps) <> '[]'::jsonb then
    raise exception 'A step points to a request that was deleted. Fix or remove it first.' using errcode = '22023';
  end if;

  if r.approved_at is null then
    update private.api_suite_revisions
       set approved_by = auth.uid(), approved_by_name = private.name_of(auth.uid()), approved_at = now()
     where workspace_id = p_workspace and suite_id = p_id and revision = p_revision;
  end if;
  update private.api_suites set approved_revision = p_revision where workspace_id = p_workspace and id = p_id;
  perform private.api_log_event(p_workspace, 'workbench.suite.approved',
    'Approved revision ' || p_revision || ' of the API suite "' || s.name || '"',
    jsonb_build_object('suite', p_id, 'revision', p_revision));
  return private.api_suite_opened(p_workspace, p_id, p_revision);
end $$;

create function public.api_suite_rename(p_workspace uuid, p_id uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  perform private.require_workbench_action(p_workspace, 'suite.write');
  if char_length(v_name) not between 1 and 200 then
    raise exception 'A suite name is 1 to 200 characters.' using errcode = '22023';
  end if;
  update private.api_suites set name = v_name where workspace_id = p_workspace and id = p_id and deleted_at is null;
  if not found then
    perform private.api_missing_suite();
  end if;
  perform private.api_log_event(p_workspace, 'workbench.suite.renamed', 'Renamed the API suite "' || v_name || '"',
    jsonb_build_object('suite', p_id));
end $$;

create function public.api_suite_delete(p_workspace uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform private.require_workbench_action(p_workspace, 'suite.write');
  update private.api_suites set deleted_at = now(), deleted_by = auth.uid()
   where workspace_id = p_workspace and id = p_id and deleted_at is null returning name into v_name;
  if not found then
    perform private.api_missing_suite();
  end if;
  perform private.api_log_event(p_workspace, 'workbench.suite.deleted', 'Deleted the API suite "' || v_name || '"',
    jsonb_build_object('suite', p_id));
end $$;

revoke all on function private.api_suite_revision_immutable(), private.api_checked_suite_data(jsonb), private.api_checked_suite(uuid, jsonb), private.api_suite_hash(jsonb),
  private.api_missing_suite(), private.api_suite_missing_steps(uuid, jsonb), private.api_suite_opened(uuid, uuid, integer)
  from public, anon, authenticated;

revoke all on function public.api_suite_list(uuid), public.api_suite_create(uuid, text, jsonb),
  public.api_suite_save(uuid, uuid, jsonb, integer), public.api_suite_open(uuid, uuid, integer),
  public.api_suite_revisions(uuid, uuid, integer, integer), public.api_suite_approve(uuid, uuid, integer),
  public.api_suite_rename(uuid, uuid, text), public.api_suite_delete(uuid, uuid) from public, anon;
grant execute on function public.api_suite_list(uuid), public.api_suite_create(uuid, text, jsonb),
  public.api_suite_save(uuid, uuid, jsonb, integer), public.api_suite_open(uuid, uuid, integer),
  public.api_suite_revisions(uuid, uuid, integer, integer), public.api_suite_approve(uuid, uuid, integer),
  public.api_suite_rename(uuid, uuid, text), public.api_suite_delete(uuid, uuid) to authenticated;
