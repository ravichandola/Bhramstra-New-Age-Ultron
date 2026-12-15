-- Deleting an account failed for anyone who had written a shared row in a workspace they did not own:
--   insert or update on table "environments" violates foreign key constraint "environments_created_by_fkey".
-- The columns that name a person (created_by, updated_by, tester_id) are `on delete set null`, so deleting the
-- person updates those rows. The BEFORE UPDATE triggers then put the deleted person's id back (old.created_by,
-- auth.uid(), old.tester_id), and the foreign key refuses it. Now a trigger keeps an id only while that person
-- exists. The rows stay in the workspace, with no author.

-- The signed-in person's id, or null when that account is being deleted (or there is no signed-in person).
create function private.existing_user(p_user uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u where u.id = p_user
$$;

create or replace function private.shared_row_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    if new.workspace_id is distinct from old.workspace_id or new.id is distinct from old.id then
      raise exception 'A shared record cannot move to another workspace.' using errcode = '42501';
    end if;
    new.created_by := private.existing_user(old.created_by);
    new.created_at := old.created_at;
  end if;
  new.updated_by := private.existing_user(auth.uid());
  new.updated_at := now();
  return new;
end $$;

create or replace function private.manual_run_tester() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.tester_id := auth.uid();
    new.tester_name := private.name_of(new.tester_id);
  else
    new.tester_id := private.existing_user(old.tester_id);
    -- A run keeps the name of who ran it, also after that account is deleted.
    new.tester_name := coalesce(private.name_of(new.tester_id), old.tester_name);
  end if;
  return new;
end $$;

-- private.settings_changed() sets updated_by := auth.uid(). This runs after it (triggers run in name order) and
-- forgets an editor whose account is being deleted.
create function private.forget_deleted_editor() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_by := private.existing_user(new.updated_by);
  return new;
end $$;

create trigger workspace_settings_known_editor before update on public.workspace_settings
  for each row execute function private.forget_deleted_editor();

revoke all on function private.existing_user(uuid), private.forget_deleted_editor() from public, anon, authenticated;
