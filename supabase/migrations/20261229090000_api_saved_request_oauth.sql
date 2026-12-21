-- Saved requests may now use OAuth 2.0. What is saved is settings that are not secret (grant, token and authorization
-- URLs, client id, scopes, audience, how the client authenticates) and, for a confidential client, the NAME of the
-- client secret. A client secret value and every token stay in the extension of each person. No table or policy
-- changes; this adds a check and replaces the two functions the save functions already call.
--
-- Shape accepted for definition.auth (the Console and packages/api-contracts check the same):
--   {"type":"oauth2","values":{
--      "grant":"client_credentials"|"authorization_code",
--      "tokenUrl":"https://auth.example/token",        1 to 2048 characters, may use {{var}}
--      "authUrl":"https://auth.example/authorize",     "" for client_credentials, required for authorization_code
--      "clientId":"{{client_id}}",                     1 to 256 characters
--      "clientSecret":{"secret":"client_secret"}|null, required for client_credentials; null is a public PKCE client
--      "scopes":"read write",                          RFC 6749 scope tokens separated by one space, may be ""
--      "audience":"",                                  up to 256 characters, "" means not sent
--      "clientAuth":"basic"|"body"}}
-- As a last guard, a URL that carries client_secret=, password=, access_token= or refresh_token= is refused.

create or replace function private.api_oauth2_values_ok(p_values jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_grant text := p_values ->> 'grant';
  v_scope_token text := '[\x21\x23-\x5B\x5D-\x7E]+';
begin
  if jsonb_typeof(p_values) is distinct from 'object' then
    return false;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(p_values) k)
     is distinct from array['audience', 'authUrl', 'clientAuth', 'clientId', 'clientSecret', 'grant', 'scopes', 'tokenUrl'] then
    return false;
  end if;
  if v_grant is null or v_grant not in ('client_credentials', 'authorization_code') then
    return false;
  end if;
  if not coalesce(
       jsonb_typeof(p_values -> 'tokenUrl') = 'string'
       and char_length(btrim(p_values ->> 'tokenUrl')) between 1 and 2048
       and jsonb_typeof(p_values -> 'authUrl') = 'string'
       and char_length(btrim(p_values ->> 'authUrl')) <= 2048
       and jsonb_typeof(p_values -> 'clientId') = 'string'
       and char_length(btrim(p_values ->> 'clientId')) between 1 and 256
       and jsonb_typeof(p_values -> 'scopes') = 'string'
       and char_length(p_values ->> 'scopes') <= 1024
       and (p_values ->> 'scopes') ~ ('^(' || v_scope_token || '( ' || v_scope_token || ')*)?$')
       and jsonb_typeof(p_values -> 'audience') = 'string'
       and char_length(btrim(p_values ->> 'audience')) <= 256
       and (p_values ->> 'clientAuth') in ('basic', 'body'), false) then
    return false;
  end if;
  if (p_values ->> 'tokenUrl') ~* '(client_secret|password|access_token|refresh_token)='
     or (p_values ->> 'authUrl') ~* '(client_secret|password|access_token|refresh_token)=' then
    return false;
  end if;
  if v_grant = 'authorization_code' and btrim(p_values ->> 'authUrl') = '' then
    return false;
  end if;
  if jsonb_typeof(p_values -> 'clientSecret') = 'null' then
    return v_grant = 'authorization_code';
  end if;
  return private.api_secret_slot_ok(p_values -> 'clientSecret');
end $$;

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
  elsif v_type = 'oauth2' then
    return private.api_oauth2_values_ok(v_values);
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
    raise exception 'Authentication can only name a secret (none, bearer, api_key, basic or oauth2). The value is never saved.' using errcode = '22023';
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

revoke all on function private.api_oauth2_values_ok(jsonb), private.api_auth_ok(jsonb) from public, anon, authenticated;
