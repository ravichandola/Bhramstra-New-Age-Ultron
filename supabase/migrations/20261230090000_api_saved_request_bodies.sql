-- Saved requests may now use multipart/form-data and binary bodies. Only metadata is saved: part names,
-- text values (accepting {{var}}), file name hints (fileRef) and optional content types. File bytes are
-- never saved and are refused by the exact key checks below. No table or RLS policy changes; this adds
-- body validation helpers and replaces private.api_checked_content.

create or replace function private.api_content_type_ok(p_value jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_text text;
begin
  if jsonb_typeof(p_value) is distinct from 'string' then
    return false;
  end if;
  v_text := p_value #>> '{}';
  return v_text = btrim(v_text)
     and char_length(v_text) between 1 and 256
     and v_text ~ ('^[' || chr(9) || chr(32) || '-' || chr(126) || chr(128) || '-' || chr(255) || ']+$');
end $$;

create or replace function private.api_part_key_ok(p_value jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_text text;
begin
  if jsonb_typeof(p_value) is distinct from 'string' then
    return false;
  end if;
  v_text := p_value #>> '{}';
  return v_text = btrim(v_text)
     and char_length(v_text) between 1 and 256
     and position(chr(13) in v_text) = 0
     and position(chr(10) in v_text) = 0;
end $$;

create or replace function private.api_multipart_part_ok(p_part jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_kind text := p_part ->> 'kind';
  v_keys text[];
begin
  if jsonb_typeof(p_part) is distinct from 'object' then
    return false;
  end if;
  v_keys := (select array_agg(k order by k collate "C") from jsonb_object_keys(p_part) k);
  if v_kind = 'text' then
    if v_keys is distinct from array['enabled', 'key', 'kind', 'value']
       and v_keys is distinct from array['contentType', 'enabled', 'key', 'kind', 'value'] then
      return false;
    end if;
    if p_part ? 'contentType' and not private.api_content_type_ok(p_part -> 'contentType') then
      return false;
    end if;
    return coalesce(
      jsonb_typeof(p_part -> 'enabled') = 'boolean'
      and jsonb_typeof(p_part -> 'key') = 'string'
      and char_length(p_part ->> 'key') <= 256
      and jsonb_typeof(p_part -> 'value') = 'string'
      and char_length(p_part ->> 'value') <= 8192,
      false
    );
  elsif v_kind = 'file' then
    if v_keys is distinct from array['enabled', 'fileRef', 'key', 'kind']
       and v_keys is distinct from array['contentType', 'enabled', 'fileRef', 'key', 'kind'] then
      return false;
    end if;
    if p_part ? 'contentType' and not private.api_content_type_ok(p_part -> 'contentType') then
      return false;
    end if;
    return coalesce(
      jsonb_typeof(p_part -> 'enabled') = 'boolean'
      and private.api_part_key_ok(p_part -> 'key')
      and private.api_part_key_ok(p_part -> 'fileRef'),
      false
    );
  end if;
  return false;
end $$;

create or replace function private.api_body_ok(p_body jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_kind text := p_body ->> 'kind';
  v_keys text[];
  v_item jsonb;
  v_field_keys text[];
begin
  if jsonb_typeof(p_body) is distinct from 'object' then
    return false;
  end if;
  v_keys := (select array_agg(k order by k collate "C") from jsonb_object_keys(p_body) k);
  if v_kind = 'none' then
    return v_keys = array['kind'];
  elsif v_kind = 'raw' then
    return v_keys = array['kind', 'mime', 'text']
       and private.api_content_type_ok(p_body -> 'mime')
       and coalesce(jsonb_typeof(p_body -> 'text') = 'string' and char_length(p_body ->> 'text') <= 2 * 1024 * 1024, false);
  elsif v_kind = 'urlencoded' then
    if v_keys is distinct from array['fields', 'kind']
       or jsonb_typeof(p_body -> 'fields') is distinct from 'array'
       or jsonb_array_length(p_body -> 'fields') > 100 then
      return false;
    end if;
    for v_item in select value from jsonb_array_elements(p_body -> 'fields') loop
      if jsonb_typeof(v_item) is distinct from 'object' then
        return false;
      end if;
      v_field_keys := (select array_agg(k order by k collate "C") from jsonb_object_keys(v_item) k);
      if v_field_keys is distinct from array['enabled', 'key', 'value']
         or jsonb_typeof(v_item -> 'enabled') is distinct from 'boolean'
         or jsonb_typeof(v_item -> 'key') is distinct from 'string'
         or char_length(v_item ->> 'key') > 256
         or jsonb_typeof(v_item -> 'value') is distinct from 'string'
         or char_length(v_item ->> 'value') > 8192 then
        return false;
      end if;
    end loop;
    return true;
  elsif v_kind = 'multipart' then
    if v_keys is distinct from array['kind', 'parts']
       or jsonb_typeof(p_body -> 'parts') is distinct from 'array'
       or jsonb_array_length(p_body -> 'parts') > 100 then
      return false;
    end if;
    for v_item in select value from jsonb_array_elements(p_body -> 'parts') loop
      if not private.api_multipart_part_ok(v_item) then
        return false;
      end if;
    end loop;
    return true;
  elsif v_kind = 'binary' then
    if v_keys is distinct from array['fileRef', 'kind']
       and v_keys is distinct from array['contentType', 'fileRef', 'kind'] then
      return false;
    end if;
    if p_body ? 'contentType' and not private.api_content_type_ok(p_body -> 'contentType') then
      return false;
    end if;
    return coalesce(private.api_part_key_ok(p_body -> 'fileRef'), false);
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
  if not coalesce(private.api_body_ok(p_content -> 'definition' -> 'body'), false) then
    raise exception 'Saved requests can have no body, a text body, a form body, a multipart body or a binary body with file metadata only.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_content -> 'variables') > 100 then
    raise exception 'A request can have 100 variables.' using errcode = '22023';
  end if;
  if octet_length(p_content::text) > 288 * 1024 then
    raise exception 'This request is too large to save.' using errcode = '22023';
  end if;
end $$;

revoke all on function private.api_content_type_ok(jsonb), private.api_part_key_ok(jsonb), private.api_multipart_part_ok(jsonb), private.api_body_ok(jsonb) from public, anon, authenticated;
