-- Saved requests may carry checks (assertions) and extractions. They sit beside `definition`, not in it, so an older
-- extension that checks the definition strictly can still send the request. A request without checks is saved exactly
-- as before (the keys are left out), so its content hash does not change. No table or policy changes: the save
-- functions already require request.write. This replaces the function they call.
--
-- Shape (packages/api-contracts/src/assertions.ts checks the same):
--   assertions: up to 50 of
--     {"type":"status","op":"eq","value":200} | {"type":"status","op":"in","values":[200,204]}
--     | {"type":"status","op":"range","min":200,"max":299}
--     | {"type":"header","name":"etag","op":"exists"} | {... "op":"eq"|"contains"|"matches","value":"x"}
--     | {"type":"jsonPath","path":"$.id","op":"exists"} | {... "op":"eq"|"neq"|"contains"|"matches"|"gt"|"gte"|"lt"|"lte","value":<scalar>}
--     | {"type":"jsonSchema","schema":{...}} | {"type":"responseTime","maxMs":500}
--     | {"type":"bodyContains","text":"ok","caseSensitive":false}
--   extractions: up to 20 of {"name":"token","from":"jsonPath"|"header"|"regex","expr":"$.access_token"}, unique names.
-- A credential header (Authorization, Cookie, X-Api-Key, ...) can only be checked with "exists", and a value that
-- looks like a pasted credential is refused. {{name}} references are fine.

create or replace function private.api_looks_like_credential_literal(p_text text) returns boolean
language sql immutable set search_path = '' as $$
  with plain as (select regexp_replace(p_text, '\{\{[^{}]*\}\}', '', 'g') as t)
  select t ~* '\m(bearer|basic|digest)\s+[A-Za-z0-9._~+/=-]{8,}'
      or t ~ 'eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*'
      or t ~ '(sk-[A-Za-z0-9]{16,}|(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,})'
  from plain;
$$;

create or replace function private.api_http_status_ok(p_value jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_value) = 'number' and (p_value #>> '{}') ~ '^[0-9]{1,4}$'
         and (p_value #>> '{}')::int between 100 and 599;
$$;

create or replace function private.api_assertion_ok(p jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v_keys text[];
  v_type text := p ->> 'type';
  v_op text := p ->> 'op';
  v_value jsonb := p -> 'value';
  v_status jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    return false;
  end if;
  select array_agg(k order by k collate "C") into v_keys from jsonb_object_keys(p) k;

  if v_type = 'status' then
    if v_op = 'eq' then
      return v_keys = array['op', 'type', 'value'] and private.api_http_status_ok(v_value);
    elsif v_op = 'in' then
      if v_keys <> array['op', 'type', 'values'] or jsonb_typeof(p -> 'values') is distinct from 'array'
         or jsonb_array_length(p -> 'values') not between 1 and 20 then
        return false;
      end if;
      for v_status in select * from jsonb_array_elements(p -> 'values') loop
        if not private.api_http_status_ok(v_status) then return false; end if;
      end loop;
      return true;
    elsif v_op = 'range' then
      return v_keys = array['max', 'min', 'op', 'type'] and private.api_http_status_ok(p -> 'min')
         and private.api_http_status_ok(p -> 'max') and (p ->> 'min')::int <= (p ->> 'max')::int;
    end if;
    return false;

  elsif v_type = 'header' then
    if jsonb_typeof(p -> 'name') is distinct from 'string'
       or char_length(p ->> 'name') not between 1 and 256
       or (p ->> 'name') !~ '^[!#$%&''*+.^_`|~0-9A-Za-z-]+$' then
      return false;
    end if;
    if v_op = 'exists' then
      return v_keys = array['name', 'op', 'type'];
    elsif v_op in ('eq', 'contains', 'matches') then
      return v_keys = array['name', 'op', 'type', 'value']
         and jsonb_typeof(v_value) = 'string'
         and private.api_profile_text_fits(v_value #>> '{}', 1, 1024, false)
         and not private.api_is_credential_name(p ->> 'name')
         and not private.api_looks_like_credential_literal(v_value #>> '{}');
    end if;
    return false;

  elsif v_type = 'jsonPath' then
    if jsonb_typeof(p -> 'path') is distinct from 'string'
       or not private.api_profile_text_fits(p ->> 'path', 1, 512, false)
       or left(p ->> 'path', 1) <> '$' then
      return false;
    end if;
    if v_op = 'exists' then
      return v_keys = array['op', 'path', 'type'];
    elsif v_op in ('eq', 'neq', 'contains', 'matches', 'gt', 'gte', 'lt', 'lte') then
      if v_keys <> array['op', 'path', 'type', 'value'] then return false; end if;
      if jsonb_typeof(v_value) = 'string' then
        return private.api_profile_text_fits(v_value #>> '{}', 0, 1024, false)
           and not private.api_looks_like_credential_literal(v_value #>> '{}');
      end if;
      return jsonb_typeof(v_value) in ('number', 'boolean', 'null');
    end if;
    return false;

  elsif v_type = 'jsonSchema' then
    -- jsonb text adds spaces, so the database allows a little more than the 64 KB the Console checks.
    return v_keys = array['schema', 'type'] and jsonb_typeof(p -> 'schema') = 'object'
       and octet_length((p -> 'schema')::text) <= 72 * 1024;

  elsif v_type = 'responseTime' then
    return v_keys = array['maxMs', 'type'] and jsonb_typeof(p -> 'maxMs') = 'number'
       and (p ->> 'maxMs') ~ '^[0-9]{1,7}$' and (p ->> 'maxMs')::int between 1 and 3600000;

  elsif v_type = 'bodyContains' then
    return v_keys = array['caseSensitive', 'text', 'type']
       and jsonb_typeof(p -> 'caseSensitive') = 'boolean'
       and jsonb_typeof(p -> 'text') = 'string'
       and private.api_profile_text_fits(p ->> 'text', 1, 1024, false)
       and not private.api_looks_like_credential_literal(p ->> 'text');
  end if;
  return false;
end $$;

create or replace function private.api_extraction_ok(p jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p) is distinct from 'object' then
    return false;
  end if;
  return coalesce(
    (select array_agg(k order by k collate "C") from jsonb_object_keys(p) k) = array['expr', 'from', 'name']
    and jsonb_typeof(p -> 'name') = 'string' and (p ->> 'name') ~ '^[A-Za-z_][A-Za-z0-9_]{0,63}$'
    and (p ->> 'from') in ('jsonPath', 'header', 'regex')
    and jsonb_typeof(p -> 'expr') = 'string' and private.api_profile_text_fits(p ->> 'expr', 1, 512, false), false);
end $$;

-- Checks both lists. A missing key means no checks.
create or replace function private.api_checked_assertions(p_content jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_item jsonb;
  v_names text[] := '{}';
begin
  if p_content ? 'assertions' then
    if jsonb_typeof(p_content -> 'assertions') is distinct from 'array' or jsonb_array_length(p_content -> 'assertions') > 50 then
      raise exception 'A request can have 50 checks.' using errcode = '22023';
    end if;
    for v_item in select * from jsonb_array_elements(p_content -> 'assertions') loop
      if not coalesce(private.api_assertion_ok(v_item), false) then
        raise exception 'A check is not valid. Checks never hold a credential: use a {{variable}}.' using errcode = '22023';
      end if;
    end loop;
  end if;
  if p_content ? 'extractions' then
    if jsonb_typeof(p_content -> 'extractions') is distinct from 'array' or jsonb_array_length(p_content -> 'extractions') > 20 then
      raise exception 'A request can have 20 extractions.' using errcode = '22023';
    end if;
    for v_item in select * from jsonb_array_elements(p_content -> 'extractions') loop
      if not coalesce(private.api_extraction_ok(v_item), false) or (v_item ->> 'name') = any (v_names) then
        raise exception 'An extraction is not valid. Names must be unique.' using errcode = '22023';
      end if;
      v_names := v_names || (v_item ->> 'name');
    end loop;
  end if;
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
  if exists (select 1 from jsonb_object_keys(p_content) k where k not in ('format', 'definition', 'variables', 'assertions', 'extractions')) then
    raise exception 'This is not a saved request.' using errcode = '22023';
  end if;
  if (p_content -> 'definition') ? 'id' or (p_content -> 'definition') ? 'revision' then
    raise exception 'A saved request cannot carry its own id or revision.' using errcode = '22023';
  end if;
  -- coalesce: a missing auth gives null, and `not null` would let it through.
  if not coalesce(private.api_auth_ok(p_content -> 'definition' -> 'auth'), false) then
    raise exception 'Authentication can only name a secret or auth profile (none, bearer, api_key, basic, oauth2 or profile). The value is never saved.' using errcode = '22023';
  end if;
  if not coalesce(private.api_body_ok(p_content -> 'definition' -> 'body'), false) then
    raise exception 'Saved requests can have no body, a text body, a form body, a multipart body or a binary body with file metadata only.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_content -> 'variables') > 100 then
    raise exception 'A request can have 100 variables.' using errcode = '22023';
  end if;
  perform private.api_checked_assertions(p_content);
  if octet_length(p_content::text) > 288 * 1024 then
    raise exception 'This request is too large to save.' using errcode = '22023';
  end if;
end $$;

revoke all on function private.api_looks_like_credential_literal(text),
  private.api_http_status_ok(jsonb),
  private.api_assertion_ok(jsonb),
  private.api_extraction_ok(jsonb),
  private.api_checked_assertions(jsonb),
  private.api_checked_content(jsonb)
  from public, anon, authenticated;
