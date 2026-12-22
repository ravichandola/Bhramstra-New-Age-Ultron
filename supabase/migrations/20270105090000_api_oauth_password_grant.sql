-- OAuth 2.0 password grant (RFC 6749 section 4.3). A saved request may now say grant "password". Nothing else is
-- saved for it: the user name and password are typed once in an extension window and are never part of a request,
-- a revision, the activity log or any table (the shape below has no field that could hold them). RFC 9700 discourages
-- this grant, so the Console and the extension window say so. Same shape as before, one more grant:
--   grant "password": authUrl "" (not used), clientSecret a name or null (a public client), the rest as for the other grants.
-- Every earlier rule stays: exact keys, lengths, scope characters, no credential in a URL, a secret slot is a name only.
-- No table or policy changes. Replaces only private.api_oauth2_values_ok, which api_auth_ok already calls.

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
  if v_grant is null or v_grant not in ('client_credentials', 'authorization_code', 'password') then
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
    -- A public client: authorization code with PKCE, or the password grant of a provider that needs no client secret.
    return v_grant in ('authorization_code', 'password');
  end if;
  return private.api_secret_slot_ok(p_values -> 'clientSecret');
end $$;

revoke all on function private.api_oauth2_values_ok(jsonb) from public, anon, authenticated;
