-- Phase 1: profiles, workspaces, members, invites, workspace rules and the activity log.
--
-- Reading is done through row-level security. Every change that has a rule behind it (inviting, joining,
-- changing a role, leaving, deleting) goes through a function below, so the rule cannot be skipped by
-- writing to a table directly. The extension and the Admin Console only hold the public anon key.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------------------

create type public.workspace_role as enum ('owner', 'admin', 'reviewer', 'tester');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  owner_id uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.workspace_role not null,
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create unique index workspace_members_one_owner on public.workspace_members (workspace_id) where role = 'owner';
create index workspace_members_user on public.workspace_members (user_id);

-- The rules page of the Admin Console. 0 days means keep forever.
create table public.workspace_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  sign_in_methods text[] not null default array['google', 'microsoft', 'github', 'email']
    check (cardinality(sign_in_methods) > 0 and sign_in_methods <@ array['google', 'microsoft', 'github', 'email']),
  allowed_domains text[] not null default '{}',
  workspace_creators text not null default 'admins' check (workspace_creators in ('owner', 'admins', 'anyone')),
  approvals_required smallint not null default 1 check (approvals_required between 0 and 2),
  allow_self_approval boolean not null default false,
  attach_recording boolean not null default true,
  keep_run_days integer not null default 90 check (keep_run_days >= 0),
  keep_recording_days integer not null default 365 check (keep_recording_days >= 0),
  keep_log_days integer not null default 365 check (keep_log_days >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%'),
  role public.workspace_role not null check (role <> 'owner'),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  closed_at timestamptz
);
create unique index invites_one_open on public.invites (workspace_id, email) where accepted_at is null and closed_at is null;
create index invites_email on public.invites (email) where accepted_at is null and closed_at is null;

-- Written only by the functions below. Nobody can edit or delete an entry.
create table public.activity_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('members', 'test_cases', 'rules', 'sign_in', 'workspace')),
  message text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index activity_log_workspace on public.activity_log (workspace_id, created_at desc);

-- ---------------------------------------------------------------------------------------------------------
-- Helpers (not reachable through the API)
-- ---------------------------------------------------------------------------------------------------------

create function private.touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch before update on public.profiles for each row execute function private.touch_updated_at();
create trigger workspaces_touch before update on public.workspaces for each row execute function private.touch_updated_at();

create function private.my_email() returns text language sql stable as $$
  select nullif(lower(btrim(coalesce(auth.jwt() ->> 'email', ''))), '')
$$;

-- Sign-in methods the current person has linked, named as in workspace_settings.
create function private.my_methods() returns text[] language sql stable as $$
  select coalesce(array_agg(distinct case p when 'azure' then 'microsoft' else p end), '{}')
  from jsonb_array_elements_text(coalesce(
    auth.jwt() -> 'app_metadata' -> 'providers',
    jsonb_build_array(auth.jwt() -> 'app_metadata' ->> 'provider')
  )) as p
  where p is not null
$$;

-- The current person's role in a workspace, or null. A member whose sign-in methods are all switched off
-- for the workspace has no role there (the owner keeps theirs, so a workspace can never lock everyone out).
create function private.my_role(p_workspace uuid) returns public.workspace_role
language sql stable security definer set search_path = '' as $$
  select m.role
  from public.workspace_members m
  join public.workspace_settings s on s.workspace_id = m.workspace_id
  where m.workspace_id = p_workspace
    and m.user_id = auth.uid()
    and (m.role = 'owner' or s.sign_in_methods && private.my_methods())
$$;

create function private.require_role(p_workspace uuid, p_roles public.workspace_role[]) returns public.workspace_role
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.workspace_role;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  r := private.my_role(p_workspace);
  if r is null then
    raise exception 'You are not a member of this workspace.' using errcode = '42501';
  end if;
  if not (r = any (p_roles)) then
    raise exception 'Your role in this workspace cannot do that.' using errcode = '42501';
  end if;
  return r;
end $$;

create function private.log(p_workspace uuid, p_kind text, p_message text, p_detail jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.activity_log (workspace_id, actor_id, kind, message, detail)
  values (p_workspace, auth.uid(), p_kind, p_message, coalesce(p_detail, '{}'))
$$;

create function private.name_of(p_user uuid) returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(p.display_name, ''), p.email, 'Someone') from public.profiles p where p.id = p_user
$$;

create function private.domain_allowed(p_workspace uuid, p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select cardinality(s.allowed_domains) = 0 or split_part(p_email, '@', 2) = any (s.allowed_domains)
  from public.workspace_settings s where s.workspace_id = p_workspace
$$;

revoke all on all functions in schema private from public;
grant execute on function private.my_role(uuid) to authenticated;
grant execute on function private.my_methods(), private.my_email() to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- Profiles follow auth.users
-- ---------------------------------------------------------------------------------------------------------

create function private.profile_from_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture')
  )
  on conflict (id) do update set
    email = excluded.email,
    display_name = coalesce(public.profiles.display_name, excluded.display_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);
  return new;
end $$;

create trigger on_auth_user_saved after insert or update of email, raw_user_meta_data on auth.users
  for each row execute function private.profile_from_user();

-- People who signed in before this migration.
insert into public.profiles (id, email, display_name, avatar_url)
select u.id, lower(u.email),
  coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', split_part(u.email, '@', 1)),
  coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture')
from auth.users u
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------------------------------------
-- Row-level security: who can read what
-- ---------------------------------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.invites enable row level security;
alter table public.activity_log enable row level security;

revoke all on public.profiles, public.workspaces, public.workspace_members, public.workspace_settings,
  public.invites, public.activity_log from anon, authenticated;

-- You, and people you share a workspace with.
create policy profiles_read on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.workspace_members theirs
    where theirs.user_id = profiles.id and private.my_role(theirs.workspace_id) is not null
  )
);
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
grant select on public.profiles to authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

create policy workspaces_read on public.workspaces for select to authenticated
  using (private.my_role(id) is not null);
create policy workspaces_rename on public.workspaces for update to authenticated
  using (private.my_role(id) in ('owner', 'admin')) with check (private.my_role(id) in ('owner', 'admin'));
grant select on public.workspaces to authenticated;
grant update (name) on public.workspaces to authenticated;

create policy members_read on public.workspace_members for select to authenticated
  using (private.my_role(workspace_id) is not null);
grant select on public.workspace_members to authenticated;

create policy settings_read on public.workspace_settings for select to authenticated
  using (private.my_role(workspace_id) is not null);
create policy settings_change on public.workspace_settings for update to authenticated
  using (private.my_role(workspace_id) in ('owner', 'admin'))
  with check (private.my_role(workspace_id) in ('owner', 'admin'));
grant select on public.workspace_settings to authenticated;
grant update (sign_in_methods, allowed_domains, workspace_creators, approvals_required, allow_self_approval,
  attach_recording, keep_run_days, keep_recording_days, keep_log_days) on public.workspace_settings to authenticated;

-- Admins see the workspace's invites; anyone sees the open invites sent to their own address.
create policy invites_read on public.invites for select to authenticated using (
  private.my_role(workspace_id) in ('owner', 'admin')
  or (email = private.my_email() and accepted_at is null and closed_at is null)
);
grant select on public.invites to authenticated;

create policy activity_read on public.activity_log for select to authenticated
  using (private.my_role(workspace_id) in ('owner', 'admin'));
grant select on public.activity_log to authenticated;

-- A rule change is logged with who made it. Only the owner can decide who creates workspaces.
create function private.settings_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  changed text[] := '{}';
begin
  if new.workspace_creators is distinct from old.workspace_creators
     and private.my_role(new.workspace_id) is distinct from 'owner' and auth.uid() is not null then
    raise exception 'Only the owner can change who creates workspaces.' using errcode = '42501';
  end if;
  new.allowed_domains := coalesce((
    select array_agg(distinct d order by d)
    from unnest(new.allowed_domains) as raw(v), lower(btrim(ltrim(btrim(raw.v), '@'))) as d
    where d <> ''
  ), '{}');
  if exists (select 1 from unnest(new.allowed_domains) d where d !~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$') then
    raise exception 'Enter domains like acme.co.uk, without the @.' using errcode = '22023';
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  if new.sign_in_methods is distinct from old.sign_in_methods then changed := array_append(changed, 'sign-in methods'); end if;
  if new.allowed_domains is distinct from old.allowed_domains then changed := array_append(changed, 'allowed domains'); end if;
  if new.workspace_creators is distinct from old.workspace_creators then changed := array_append(changed, 'who creates workspaces'); end if;
  if new.approvals_required is distinct from old.approvals_required then changed := array_append(changed, 'approvals needed'); end if;
  if new.allow_self_approval is distinct from old.allow_self_approval then changed := array_append(changed, 'self-approval'); end if;
  if new.attach_recording is distinct from old.attach_recording then changed := array_append(changed, 'attached recordings'); end if;
  if (new.keep_run_days, new.keep_recording_days, new.keep_log_days)
     is distinct from (old.keep_run_days, old.keep_recording_days, old.keep_log_days) then
    changed := array_append(changed, 'how long data is kept');
  end if;
  if cardinality(changed) > 0 then
    perform private.log(new.workspace_id, 'rules', 'Changed ' || array_to_string(changed, ', '),
      jsonb_build_object('fields', to_jsonb(changed)));
  end if;
  return new;
end $$;
create trigger workspace_settings_changed before update on public.workspace_settings
  for each row execute function private.settings_changed();

create function private.workspace_renamed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.name is distinct from old.name then
    new.name := btrim(new.name);
    perform private.log(new.id, 'workspace', 'Renamed the workspace to ' || new.name);
  end if;
  return new;
end $$;
create trigger workspaces_renamed before update of name on public.workspaces
  for each row execute function private.workspace_renamed();

-- ---------------------------------------------------------------------------------------------------------
-- Actions (called with supabase.rpc)
-- ---------------------------------------------------------------------------------------------------------

-- Your workspaces, for the switcher.
create function public.my_workspaces()
returns table (id uuid, name text, role public.workspace_role, member_count integer, sign_in_allowed boolean)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, m.role,
    (select count(*)::integer from public.workspace_members c where c.workspace_id = w.id),
    (m.role = 'owner' or s.sign_in_methods && private.my_methods())
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  join public.workspace_settings s on s.workspace_id = w.id
  where m.user_id = auth.uid()
  order by w.name
$$;

-- People in a workspace, with how and when they last signed in.
create function public.workspace_people(p_workspace uuid)
returns table (user_id uuid, display_name text, email text, avatar_url text, role public.workspace_role,
  joined_at timestamptz, last_sign_in_at timestamptz, sign_in_methods text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  return query
  select m.user_id, p.display_name, p.email, p.avatar_url, m.role, m.joined_at, u.last_sign_in_at,
    coalesce((select array_agg(distinct case x when 'azure' then 'microsoft' else x end)
              from jsonb_array_elements_text(coalesce(u.raw_app_meta_data -> 'providers', '[]')) x), '{}')
  from public.workspace_members m
  join public.profiles p on p.id = m.user_id
  join auth.users u on u.id = m.user_id
  where m.workspace_id = p_workspace
  order by (m.role = 'owner') desc, p.display_name;
end $$;

create function public.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  ws uuid;
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 80 then
    raise exception 'Give the workspace a name of up to 80 characters.' using errcode = '22023';
  end if;
  -- Your first workspace is always allowed. After that, a workspace you belong to must let your role create one.
  if exists (select 1 from public.workspace_members m where m.user_id = me)
     and not exists (
       select 1 from public.workspace_members m
       join public.workspace_settings s on s.workspace_id = m.workspace_id
       where m.user_id = me and (
         s.workspace_creators = 'anyone'
         or (s.workspace_creators = 'admins' and m.role in ('owner', 'admin'))
         or (s.workspace_creators = 'owner' and m.role = 'owner')
       )
     ) then
    raise exception 'Your workspace only lets its owner or admins create new workspaces.' using errcode = '42501';
  end if;
  insert into public.workspaces (name, owner_id) values (btrim(p_name), me) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, me, 'owner');
  insert into public.workspace_settings (workspace_id, updated_by) values (ws, me);
  perform private.log(ws, 'workspace', 'Created workspace ' || btrim(p_name));
  return ws;
end $$;

-- Invite one or more addresses. Existing members are skipped; an open invite to the same address is renewed.
create function public.invite_members(p_workspace uuid, p_emails text[], p_role public.workspace_role)
returns setof public.invites
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  addr text;
  bad text[] := '{}';
  outside text[] := '{}';
  inv public.invites;
begin
  my := private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  if p_role = 'owner' then
    raise exception 'There is one owner. Invite them as admin, then transfer ownership.' using errcode = '22023';
  end if;
  if p_role = 'admin' and my <> 'owner' then
    raise exception 'Only the owner can invite admins.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_emails), 0) = 0 then
    raise exception 'Enter at least one email address.' using errcode = '22023';
  end if;
  if cardinality(p_emails) > 50 then
    raise exception 'Invite up to 50 people at a time.' using errcode = '22023';
  end if;
  foreach addr in array p_emails loop
    addr := lower(btrim(addr));
    if addr !~ '^[^@\s]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' then
      bad := bad || addr;
    elsif not private.domain_allowed(p_workspace, addr) then
      outside := outside || addr;
    end if;
  end loop;
  if cardinality(bad) > 0 then
    raise exception 'These are not email addresses: %', array_to_string(bad, ', ') using errcode = '22023';
  end if;
  if cardinality(outside) > 0 then
    raise exception 'These addresses are outside the allowed domains: %. Change the domains in Sign-in and review rules.',
      array_to_string(outside, ', ') using errcode = '22023';
  end if;
  foreach addr in array (select array_agg(distinct lower(btrim(e))) from unnest(p_emails) e) loop
    continue when exists (
      select 1 from public.workspace_members m join public.profiles p on p.id = m.user_id
      where m.workspace_id = p_workspace and p.email = addr
    );
    update public.invites set role = p_role, invited_by = auth.uid(), created_at = now(), expires_at = now() + interval '7 days'
      where workspace_id = p_workspace and email = addr and accepted_at is null and closed_at is null
      returning * into inv;
    if not found then
      insert into public.invites (workspace_id, email, role, invited_by) values (p_workspace, addr, p_role, auth.uid())
        returning * into inv;
    end if;
    perform private.log(p_workspace, 'members', 'Invited ' || addr || ' as ' || initcap(p_role::text),
      jsonb_build_object('email', addr, 'role', p_role));
    return next inv;
  end loop;
end $$;

create function public.revoke_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
begin
  select * into inv from public.invites where id = p_invite;
  if not found then
    raise exception 'That invite no longer exists.' using errcode = 'P0002';
  end if;
  perform private.require_role(inv.workspace_id, array['owner', 'admin']::public.workspace_role[]);
  update public.invites set closed_at = now() where id = p_invite and accepted_at is null and closed_at is null;
  if found then
    perform private.log(inv.workspace_id, 'members', 'Revoked the invite to ' || inv.email);
  end if;
end $$;

-- Open invites sent to the address you signed in with.
create function public.my_invites()
returns table (id uuid, workspace_id uuid, workspace_name text, role public.workspace_role, invited_by_name text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.workspace_id, w.name, i.role, private.name_of(i.invited_by), i.expires_at
  from public.invites i join public.workspaces w on w.id = i.workspace_id
  where i.email = private.my_email() and i.accepted_at is null and i.closed_at is null and i.expires_at > now()
  order by i.created_at desc
$$;

create function public.accept_invite(p_invite uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
  methods text[];
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  select * into inv from public.invites
    where id = p_invite and email = private.my_email() and accepted_at is null and closed_at is null
    for update;
  if not found then
    raise exception 'This invite was revoked, already used, or sent to a different email address.' using errcode = 'P0002';
  end if;
  if inv.expires_at <= now() then
    raise exception 'This invite has expired. Ask for a new one.' using errcode = '22023';
  end if;
  if not private.domain_allowed(inv.workspace_id, inv.email) then
    raise exception 'Your email domain is no longer allowed in this workspace.' using errcode = '42501';
  end if;
  select s.sign_in_methods into methods from public.workspace_settings s where s.workspace_id = inv.workspace_id;
  if not (methods && private.my_methods()) then
    raise exception 'This workspace does not allow the way you signed in. Sign in with: %', array_to_string(methods, ', ')
      using errcode = '42501';
  end if;
  insert into public.workspace_members (workspace_id, user_id, role) values (inv.workspace_id, auth.uid(), inv.role)
    on conflict (workspace_id, user_id) do nothing;
  update public.invites set accepted_at = now() where id = inv.id;
  perform private.log(inv.workspace_id, 'members', private.name_of(auth.uid()) || ' joined as ' || initcap(inv.role::text));
  return inv.workspace_id;
end $$;

create function public.decline_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  inv public.invites;
begin
  update public.invites set closed_at = now()
    where id = p_invite and email = private.my_email() and accepted_at is null and closed_at is null
    returning * into inv;
  if found then
    perform private.log(inv.workspace_id, 'members', inv.email || ' declined the invite');
  end if;
end $$;

create function public.set_member_role(p_workspace uuid, p_user uuid, p_role public.workspace_role) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  theirs public.workspace_role;
begin
  my := private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  select role into theirs from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if not found then
    raise exception 'That person is not in this workspace.' using errcode = 'P0002';
  end if;
  if theirs = 'owner' or p_role = 'owner' then
    raise exception 'Use Transfer ownership to change the owner.' using errcode = '22023';
  end if;
  if my <> 'owner' and (theirs = 'admin' or p_role = 'admin') then
    raise exception 'Only the owner can add or remove admins.' using errcode = '42501';
  end if;
  if theirs = p_role then
    return;
  end if;
  update public.workspace_members set role = p_role where workspace_id = p_workspace and user_id = p_user;
  perform private.log(p_workspace, 'members',
    'Changed ' || private.name_of(p_user) || ' from ' || initcap(theirs::text) || ' to ' || initcap(p_role::text));
end $$;

-- Remove someone, or leave (pass your own id).
create function public.remove_member(p_workspace uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  my public.workspace_role;
  theirs public.workspace_role;
begin
  my := private.require_role(p_workspace, array['owner', 'admin', 'reviewer', 'tester']::public.workspace_role[]);
  select role into theirs from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if not found then
    return;
  end if;
  if theirs = 'owner' then
    raise exception 'The owner cannot leave. Transfer ownership first, or delete the workspace.' using errcode = '42501';
  end if;
  if p_user <> auth.uid() then
    if my not in ('owner', 'admin') then
      raise exception 'Your role in this workspace cannot do that.' using errcode = '42501';
    end if;
    if theirs = 'admin' and my <> 'owner' then
      raise exception 'Only the owner can remove an admin.' using errcode = '42501';
    end if;
  end if;
  perform private.log(p_workspace, 'members',
    case when p_user = auth.uid() then private.name_of(p_user) || ' left the workspace'
         else 'Removed ' || private.name_of(p_user) end);
  delete from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
end $$;

create function public.transfer_ownership(p_workspace uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner']::public.workspace_role[]);
  if p_user = auth.uid() then
    return;
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id = p_workspace and user_id = p_user) then
    raise exception 'That person is not in this workspace.' using errcode = 'P0002';
  end if;
  update public.workspace_members set role = 'admin' where workspace_id = p_workspace and user_id = auth.uid();
  update public.workspace_members set role = 'owner' where workspace_id = p_workspace and user_id = p_user;
  update public.workspaces set owner_id = p_user where id = p_workspace;
  perform private.log(p_workspace, 'members', 'Made ' || private.name_of(p_user) || ' the owner');
end $$;

create function public.delete_workspace(p_workspace uuid, p_confirm_name text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner']::public.workspace_role[]);
  if not exists (select 1 from public.workspaces where id = p_workspace and name = btrim(coalesce(p_confirm_name, ''))) then
    raise exception 'Type the workspace name exactly to confirm.' using errcode = '22023';
  end if;
  delete from public.workspaces where id = p_workspace;
end $$;

-- Deletes your account and the workspaces only you are in. Refused while you own a workspace that others share.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  shared text;
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  select string_agg(w.name, ', ') into shared
  from public.workspaces w
  where w.owner_id = me and exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id <> me);
  if shared is not null then
    raise exception 'You own % with other people in it. Transfer ownership or delete it first.', shared using errcode = '42501';
  end if;
  delete from public.workspaces where owner_id = me;
  delete from auth.users where id = me;
end $$;

revoke all on function public.my_workspaces(), public.workspace_people(uuid), public.create_workspace(text),
  public.invite_members(uuid, text[], public.workspace_role), public.revoke_invite(uuid), public.my_invites(),
  public.accept_invite(uuid), public.decline_invite(uuid), public.set_member_role(uuid, uuid, public.workspace_role),
  public.remove_member(uuid, uuid), public.transfer_ownership(uuid, uuid), public.delete_workspace(uuid, text),
  public.delete_my_account()
  from public, anon;
grant execute on function public.my_workspaces(), public.workspace_people(uuid), public.create_workspace(text),
  public.invite_members(uuid, text[], public.workspace_role), public.revoke_invite(uuid), public.my_invites(),
  public.accept_invite(uuid), public.decline_invite(uuid), public.set_member_role(uuid, uuid, public.workspace_role),
  public.remove_member(uuid, uuid), public.transfer_ownership(uuid, uuid), public.delete_workspace(uuid, text),
  public.delete_my_account()
  to authenticated;
