-- Phase 2: shared test cases and review on the server.
--
-- A test case reaches the team only when its author submits it for review. Nobody writes to the table
-- directly: submitting, approving, rejecting, sending back, withdrawing and deleting are functions below,
-- so the review order, the four-eyes rule, the roles and the workspace rules cannot be skipped.
-- Run this after 20261210120000_workspaces.sql.

-- ---------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------

-- `id` is the id the extension made, so a row matches its record on each computer. It is unique per workspace.
create table public.test_cases (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 200),
  title text not null default '' check (char_length(title) <= 500),
  objective text not null default '' check (char_length(objective) <= 5000),
  preconditions text not null default '' check (char_length(preconditions) <= 5000),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  -- draft = sent back or withdrawn, submitted = waiting for review, approved / rejected = decided.
  status text not null default 'submitted' check (status in ('draft', 'submitted', 'approved', 'rejected')),
  author_id uuid references auth.users (id) on delete set null,
  author_name text,
  author_checked boolean not null default false,
  reviewer_id uuid references auth.users (id) on delete set null,
  reviewer_name text,
  review_comment text,
  -- Each submit starts a new round; approvals count within the round.
  round integer not null default 0,
  approvals_needed smallint not null default 1,
  approvals jsonb not null default '[]' check (jsonb_typeof(approvals) = 'array'),
  -- The recording the test case was written from: inline when small, else a file in the workspace bucket.
  recording jsonb,
  recording_path text,
  generated_at timestamptz,
  submitted_at timestamptz,
  decided_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id)
);
create index test_cases_changes on public.test_cases (workspace_id, updated_at);
create index test_cases_waiting on public.test_cases (workspace_id, submitted_at)
  where status = 'submitted' and deleted_at is null;

-- Every review step, in order. Written only by the functions below.
create table public.test_case_reviews (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  test_case_id text not null,
  round integer not null,
  actor_id uuid references auth.users (id) on delete set null,
  actor_name text,
  action text not null check (action in ('submitted', 'approved', 'rejected', 'sent_back', 'withdrawn', 'deleted')),
  comment text,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, test_case_id) references public.test_cases (workspace_id, id) on delete cascade
);
create index test_case_reviews_case on public.test_case_reviews (workspace_id, test_case_id, id);

create trigger test_cases_touch before update on public.test_cases for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------------------------------------
-- Row-level security: members read; nobody writes directly
-- ---------------------------------------------------------------------------------------------------------

alter table public.test_cases enable row level security;
alter table public.test_case_reviews enable row level security;
revoke all on public.test_cases, public.test_case_reviews from anon, authenticated;

-- Deleted rows stay readable (with their content cleared) so every computer learns about the delete.
create policy test_cases_read on public.test_cases for select to authenticated
  using (private.my_role(workspace_id) is not null);
grant select on public.test_cases to authenticated;

create policy test_case_reviews_read on public.test_case_reviews for select to authenticated
  using (private.my_role(workspace_id) is not null);
grant select on public.test_case_reviews to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Files: one private bucket, a folder per workspace (`<workspace id>/...`), readable by its members
-- ---------------------------------------------------------------------------------------------------------

-- The workspace a file belongs to, from the first folder of its path; null when it is not a workspace id.
create function private.path_workspace(p_name text) returns uuid language sql immutable as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(p_name, '/', 1)::uuid end
$$;
revoke all on function private.path_workspace(text) from public;
grant execute on function private.path_workspace(text) to authenticated;

-- Storage is part of every hosted Supabase project. A local stack can run without it (supabase/config.jsonc turns
-- it off for the end-to-end tests); then the bucket and its policies are skipped and recordings stay inline.
do $do$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'objects') then
    execute $sql$
      insert into storage.buckets (id, name, public, file_size_limit)
      values ('workspace', 'workspace', false, 52428800)
      on conflict (id) do nothing
    $sql$;
    execute $sql$
      create policy bhramastra_workspace_files_read on storage.objects for select to authenticated
        using (bucket_id = 'workspace' and private.my_role(private.path_workspace(name)) is not null)
    $sql$;
    execute $sql$
      create policy bhramastra_workspace_files_add on storage.objects for insert to authenticated
        with check (bucket_id = 'workspace' and private.my_role(private.path_workspace(name)) is not null)
    $sql$;
    execute $sql$
      create policy bhramastra_workspace_files_replace on storage.objects for update to authenticated
        using (bucket_id = 'workspace' and owner = auth.uid() and private.my_role(private.path_workspace(name)) is not null)
        with check (bucket_id = 'workspace' and owner = auth.uid() and private.my_role(private.path_workspace(name)) is not null)
    $sql$;
    execute $sql$
      create policy bhramastra_workspace_files_remove on storage.objects for delete to authenticated
        using (bucket_id = 'workspace' and (
          (owner = auth.uid() and private.my_role(private.path_workspace(name)) is not null)
          or private.my_role(private.path_workspace(name)) in ('owner', 'admin')
        ))
    $sql$;
  end if;
end $do$;

-- ---------------------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------------------

create function private.status_words(p_status text) returns text language sql immutable as $$
  select case p_status
    when 'approved' then 'authorized'
    when 'rejected' then 'rejected'
    when 'draft' then 'sent back to its author'
    else 'waiting for review' end
$$;

create function private.quoted(p_title text) returns text language sql immutable as $$
  select '"' || coalesce(nullif(btrim(p_title), ''), 'Untitled test case') || '"'
$$;

create function private.review_step(p_case public.test_cases, p_action text, p_comment text default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.test_case_reviews (workspace_id, test_case_id, round, actor_id, actor_name, action, comment)
  values (p_case.workspace_id, p_case.id, p_case.round, auth.uid(), private.name_of(auth.uid()), p_action, p_comment)
$$;

revoke all on function private.status_words(text), private.quoted(text),
  private.review_step(public.test_cases, text, text) from public;

-- ---------------------------------------------------------------------------------------------------------
-- Actions (called with supabase.rpc)
-- ---------------------------------------------------------------------------------------------------------

-- Share a test case for review, or submit it again after it was sent back, withdrawn or rejected.
-- p_case carries id, title, objective, preconditions, steps, author_checked and generated_at (ms since 1970).
-- The recording comes inline (p_recording, up to 256 KB) or as a file already uploaded to the workspace
-- bucket (p_recording_path). It is kept only when the workspace attaches recordings.
create function public.submit_test_case(p_workspace uuid, p_case jsonb, p_recording jsonb default null,
  p_recording_path text default null)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  s public.workspace_settings;
  tc public.test_cases;
  v_id text := btrim(coalesce(p_case ->> 'id', ''));
  v_title text := btrim(coalesce(p_case ->> 'title', ''));
  v_steps jsonb := coalesce(p_case -> 'steps', '[]');
  v_recording jsonb;
  v_path text;
  v_round integer;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if v_id = '' then
    raise exception 'This test case has no id. Reload the panel and submit again.' using errcode = '22023';
  end if;
  if v_title = '' then
    raise exception 'Write a summary of what is being tested before submitting.' using errcode = '22023';
  end if;
  if jsonb_typeof(v_steps) <> 'array' or jsonb_array_length(v_steps) = 0 then
    raise exception 'Keep at least one step before submitting.' using errcode = '22023';
  end if;
  select * into s from public.workspace_settings where workspace_id = p_workspace;

  select * into tc from public.test_cases where workspace_id = p_workspace and id = v_id for update;
  if found and tc.deleted_at is null then
    if tc.status = 'submitted' then
      raise exception 'This test case is already waiting for review.' using errcode = '22023';
    end if;
    if tc.status = 'approved' then
      raise exception 'This test case is already authorized and cannot be submitted again.' using errcode = '22023';
    end if;
    if tc.author_id is distinct from auth.uid() and my not in ('owner', 'admin') then
      raise exception 'Only the person who submitted this test case, an admin or the owner can submit it again.'
        using errcode = '42501';
    end if;
  end if;
  v_round := coalesce(tc.round, 0) + 1;

  if s.attach_recording then
    if p_recording_path is not null then
      if p_recording_path not like p_workspace::text || '/test-cases/%' then
        raise exception 'The recording file is not in this workspace. Submit again.' using errcode = '22023';
      end if;
      v_path := p_recording_path;
    elsif p_recording is not null then
      if octet_length(p_recording::text) > 262144 then
        raise exception 'This recording is too large to send this way. Update Bhramastra and submit again.' using errcode = '22023';
      end if;
      v_recording := p_recording;
    end if;
  end if;

  insert into public.test_cases as t (workspace_id, id, title, objective, preconditions, steps, status, author_id, author_name,
    author_checked, reviewer_id, reviewer_name, review_comment, round, approvals_needed, approvals, recording, recording_path,
    generated_at, submitted_at, decided_at, created_by, deleted_at)
  values (p_workspace, v_id, v_title, coalesce(p_case ->> 'objective', ''), coalesce(p_case ->> 'preconditions', ''), v_steps,
    case when s.approvals_required = 0 then 'approved' else 'submitted' end,
    auth.uid(), private.name_of(auth.uid()), coalesce((p_case ->> 'author_checked')::boolean, false),
    null, null, null, v_round, greatest(s.approvals_required, 1), '[]', v_recording, v_path,
    case when p_case ? 'generated_at' then to_timestamp((p_case ->> 'generated_at')::double precision / 1000) end,
    now(), case when s.approvals_required = 0 then now() end, auth.uid(), null)
  on conflict (workspace_id, id) do update set
    title = excluded.title, objective = excluded.objective, preconditions = excluded.preconditions, steps = excluded.steps,
    status = excluded.status, author_id = excluded.author_id, author_name = excluded.author_name,
    author_checked = excluded.author_checked, reviewer_id = null, reviewer_name = null, review_comment = null,
    round = excluded.round, approvals_needed = excluded.approvals_needed, approvals = '[]',
    recording = excluded.recording, recording_path = excluded.recording_path,
    generated_at = coalesce(excluded.generated_at, t.generated_at), submitted_at = excluded.submitted_at,
    decided_at = excluded.decided_at, deleted_at = null
  returning * into tc;

  perform private.review_step(tc, 'submitted');
  if tc.status = 'approved' then
    perform private.log(p_workspace, 'test_cases', 'Submitted ' || private.quoted(tc.title)
      || '. It was authorized at once because this workspace needs no review.', jsonb_build_object('test_case', tc.id));
  else
    perform private.log(p_workspace, 'test_cases', 'Submitted ' || private.quoted(tc.title) || ' for review',
      jsonb_build_object('test_case', tc.id, 'round', tc.round));
  end if;
  return tc;
end $$;

-- Approve, reject or send back a test case that is waiting for review. Rejecting and sending back need a comment.
create function public.review_test_case(p_workspace uuid, p_id text, p_decision text, p_comment text default null)
returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  s public.workspace_settings;
  tc public.test_cases;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_needed integer;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  if my = 'tester' then
    raise exception 'Only reviewers, admins and the owner can review test cases. Ask an admin to change your role.'
      using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve', 'reject', 'send_back') then
    raise exception 'Choose approve, reject or send back.' using errcode = '22023';
  end if;
  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    raise exception 'This test case was deleted or is not shared in this workspace.' using errcode = 'P0002';
  end if;
  if tc.status <> 'submitted' then
    raise exception 'This test case is no longer waiting for review: it was %.', private.status_words(tc.status)
      using errcode = '22023';
  end if;
  select * into s from public.workspace_settings where workspace_id = p_workspace;

  if p_decision = 'approve' then
    if tc.author_id = auth.uid() and not s.allow_self_approval then
      raise exception 'You submitted this test case, so someone else must authorize it.' using errcode = '42501';
    end if;
    if exists (select 1 from jsonb_array_elements(tc.approvals) a where a ->> 'user_id' = auth.uid()::text) then
      raise exception 'You already authorized this test case. It needs another reviewer.' using errcode = '22023';
    end if;
    -- The rule in force now decides, so lowering it lets a waiting test case through.
    v_needed := greatest(s.approvals_required, 1);
    update public.test_cases set
      approvals = approvals || jsonb_build_array(jsonb_build_object(
        'user_id', auth.uid(), 'name', private.name_of(auth.uid()), 'at', now())),
      approvals_needed = v_needed,
      review_comment = coalesce(v_comment, review_comment)
    where workspace_id = p_workspace and id = p_id
    returning * into tc;
    if jsonb_array_length(tc.approvals) >= v_needed then
      update public.test_cases set status = 'approved', reviewer_id = auth.uid(),
        reviewer_name = (select string_agg(a ->> 'name', ' and ') from jsonb_array_elements(tc.approvals) a),
        decided_at = now()
      where workspace_id = p_workspace and id = p_id
      returning * into tc;
      perform private.log(p_workspace, 'test_cases', 'Authorized ' || private.quoted(tc.title), jsonb_build_object('test_case', tc.id));
    else
      perform private.log(p_workspace, 'test_cases', 'Gave the first of ' || v_needed || ' approvals to ' || private.quoted(tc.title),
        jsonb_build_object('test_case', tc.id));
    end if;
    perform private.review_step(tc, 'approved', v_comment);
    return tc;
  end if;

  if v_comment is null then
    raise exception 'Say what needs fixing, so the author knows what to change.' using errcode = '22023';
  end if;
  update public.test_cases set
    status = case when p_decision = 'reject' then 'rejected' else 'draft' end,
    reviewer_id = auth.uid(), reviewer_name = private.name_of(auth.uid()), review_comment = v_comment,
    decided_at = now(), approvals = '[]'
  where workspace_id = p_workspace and id = p_id
  returning * into tc;
  perform private.review_step(tc, case when p_decision = 'reject' then 'rejected' else 'sent_back' end, v_comment);
  perform private.log(p_workspace, 'test_cases',
    case when p_decision = 'reject' then 'Rejected ' else 'Sent back ' end || private.quoted(tc.title),
    jsonb_build_object('test_case', tc.id, 'comment', v_comment));
  return tc;
end $$;

-- The author takes a test case back out of review to change it.
create function public.withdraw_test_case(p_workspace uuid, p_id text) returns public.test_cases
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  tc public.test_cases;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    raise exception 'This test case was deleted or is not shared in this workspace.' using errcode = 'P0002';
  end if;
  if tc.author_id is distinct from auth.uid() and my not in ('owner', 'admin') then
    raise exception 'Only the person who submitted this test case can withdraw it.' using errcode = '42501';
  end if;
  if tc.status not in ('submitted', 'rejected') then
    return tc;
  end if;
  update public.test_cases set status = 'draft', approvals = '[]'
    where workspace_id = p_workspace and id = p_id returning * into tc;
  perform private.review_step(tc, 'withdrawn');
  perform private.log(p_workspace, 'test_cases', 'Withdrew ' || private.quoted(tc.title) || ' from review',
    jsonb_build_object('test_case', tc.id));
  return tc;
end $$;

-- Removes a shared test case for everyone. The row stays as an empty tombstone so every computer learns of it.
create function public.delete_test_case(p_workspace uuid, p_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  tc public.test_cases;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select * into tc from public.test_cases where workspace_id = p_workspace and id = p_id for update;
  if not found or tc.deleted_at is not null then
    return;
  end if;
  if tc.author_id is distinct from auth.uid() and my not in ('owner', 'admin') then
    raise exception 'Only the person who submitted this test case, an admin or the owner can delete it.' using errcode = '42501';
  end if;
  update public.test_cases set deleted_at = now(), steps = '[]', objective = '', preconditions = '',
    recording = null, approvals = '[]'
    where workspace_id = p_workspace and id = p_id returning * into tc;
  perform private.review_step(tc, 'deleted');
  perform private.log(p_workspace, 'test_cases', 'Deleted ' || private.quoted(tc.title), jsonb_build_object('test_case', tc.id));
end $$;

revoke all on function public.submit_test_case(uuid, jsonb, jsonb, text), public.review_test_case(uuid, text, text, text),
  public.withdraw_test_case(uuid, text), public.delete_test_case(uuid, text)
  from public, anon;
grant execute on function public.submit_test_case(uuid, jsonb, jsonb, text), public.review_test_case(uuid, text, text, text),
  public.withdraw_test_case(uuid, text), public.delete_test_case(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Live updates: a reviewer sees a submitted test case without reloading. Realtime applies the read policy.
-- ---------------------------------------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.test_cases;
  end if;
end $$;
