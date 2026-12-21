-- Saved requests may now name the secret they authenticate with. A secret is only ever a name here: its value stays in
-- the extension of each person. No table or policy changes; this replaces the check the save functions already call.
--
-- Shapes accepted for definition.auth (the Console and packages/api-contracts check the same):
--   {"type":"none"}
--   {"type":"bearer","values":{"token":{"secret":"token"}}}
--   {"type":"api_key","values":{"location":"header"|"query","name":"X-Api-Key","value":{"secret":"api_key"}}}
--   {"type":"basic","values":{"username":"alice","password":{"secret":"password"}}}
-- A secret name is lower case and short (^[a-z][a-z0-9_]{0,39}$), so a pasted token is refused instead of saved.

create or replace function private.api_secret_slot_ok(p_slot jsonb) returns boolean
language sql immutable set search_path = '' as $$
  -- coalesce: a missing key makes the comparisons null, and a null must count as "no".
  select coalesce(jsonb_typeof(p_slot) = 'object'
     and (select count(*) from jsonb_object_keys(p_slot)) = 1
     and jsonb_typeof(p_slot -> 'secret') = 'string'
     and (p_slot ->> 'secret') ~ '^[a-z][a-z0-9_]{0,39}$', false)
$$;

create or replace function private.api_auth_ok(p_auth jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_type text := p_auth ->> 'type';
  v_values jsonb := p_auth -> 'values';
begin
  if jsonb_typeof(p_auth) is distinct from 'object' then
    return false;
  end if;
  if v_type = 'none' then
    return (select count(*) from jsonb_object_keys(p_auth)) = 1;
  end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p_auth) k) is distinct from array['type', 'values'] then
    return false;
  end if;
  if jsonb_typeof(v_values) is distinct from 'object' then
    return false;
  end if;
  if v_type = 'bearer' then
    return coalesce((select array_agg(k order by k) from jsonb_object_keys(v_values) k) = array['token']
       and private.api_secret_slot_ok(v_values -> 'token'), false);
  elsif v_type = 'api_key' then
    return coalesce((select array_agg(k order by k) from jsonb_object_keys(v_values) k) = array['location', 'name', 'value']
       and (v_values ->> 'location') in ('header', 'query')
       and jsonb_typeof(v_values -> 'name') = 'string'
       and char_length(btrim(v_values ->> 'name')) between 1 and 256
       and private.api_secret_slot_ok(v_values -> 'value'), false);
  elsif v_type = 'basic' then
    return coalesce((select array_agg(k order by k) from jsonb_object_keys(v_values) k) = array['password', 'username']
       and jsonb_typeof(v_values -> 'username') = 'string'
       and char_length(v_values ->> 'username') <= 256
       and private.api_secret_slot_ok(v_values -> 'password'), false);
  end if;
  return false;
end $$;

create or replace function private.api_checked_content(p_content jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_content) is distinct from 'object'
     or p_content -> 'format' is distinct from '1'::jsonb
     or jsonb_typeof(p_content -> 'definition') is distinct from 'object'
     or jsonb_typeof(p_content -> 'variables') is distinct from 'array' then
    raise exception 'This is not a saved request.' using errcode = '22023';
  end if;
  if (p_content -> 'definition') ? 'id' or (p_content -> 'definition') ? 'revision' then
    raise exception 'A saved request cannot carry its own id or revision.' using errcode = '22023';
  end if;
  -- coalesce: a missing auth gives null, and `not null` would let it through.
  if not coalesce(private.api_auth_ok(p_content -> 'definition' -> 'auth'), false) then
    raise exception 'Authentication can only name a secret (none, bearer, api_key or basic). The value is never saved.' using errcode = '22023';
  end if;
  if p_content -> 'definition' -> 'body' ->> 'kind' is null
     or p_content -> 'definition' -> 'body' ->> 'kind' not in ('none', 'raw', 'urlencoded') then
    raise exception 'Saved requests can have no body, a text body or a form body.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_content -> 'variables') > 100 then
    raise exception 'A request can have 100 variables.' using errcode = '22023';
  end if;
  if octet_length(p_content::text) > 288 * 1024 then
    raise exception 'This request is too large to save.' using errcode = '22023';
  end if;
end $$;

revoke all on function private.api_secret_slot_ok(jsonb), private.api_auth_ok(jsonb) from public, anon, authenticated;
