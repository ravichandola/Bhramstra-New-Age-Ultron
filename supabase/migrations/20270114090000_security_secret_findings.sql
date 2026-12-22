-- SEC-09: server-side secret scanning on revision persistence and safe finding metadata storage.
-- Never stores, logs, or echoes raw matched values.

create table private.security_secret_findings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source_kind text not null check (source_kind in ('request', 'environment', 'suite', 'import', 'export')),
  location text not null check (char_length(location) between 1 and 200),
  finding_class text not null check (finding_class in (
    'authorization_header', 'jwt_token', 'vendor_api_key', 'private_key', 'url_userinfo', 'credential_assignment'
  )),
  confidence text not null check (confidence in ('high', 'uncertain')),
  resolution text not null default 'blocked' check (resolution in ('blocked', 'warned', 'excepted', 'resolved')),
  expires_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
alter table private.security_secret_findings enable row level security;
revoke all on private.security_secret_findings from public, anon, authenticated, service_role;
create index security_secret_findings_ws on private.security_secret_findings (workspace_id, created_at desc);

-- Scans JSON payloads recursively for high-confidence credential formats after stripping {{...}} placeholders.
-- Returns metadata objects only: { location, findingClass, confidence }. Never includes any matched value.
create function private.security_secret_scan(p_payload jsonb, p_prefix text default '')
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_findings jsonb := '[]'::jsonb;
  v_plain text;
  v_key text;
  v_val jsonb;
  v_idx integer := 0;
  v_child text;
  v_class text;
begin
  if p_payload is null or jsonb_array_length(v_findings) >= 50 then
    return v_findings;
  end if;

  case jsonb_typeof(p_payload)
    when 'string' then
      v_plain := regexp_replace(p_payload #>> '{}', '\{\{[^{}]*\}\}', '', 'g');
      if v_plain ~ '-----BEGIN ([A-Z0-9 ]+ )?PRIVATE KEY-----' then
        v_class := 'private_key';
      elsif v_plain ~* '\bhttps?://[^/\s:@]+:[^/\s@]+@' then
        v_class := 'url_userinfo';
      elsif v_plain ~ '\m(sk-[A-Za-z0-9]{16,}|(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,})' then
        v_class := 'vendor_api_key';
      elsif v_plain ~ '\meyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*' then
        v_class := 'jwt_token';
      elsif v_plain ~* '\m(bearer|basic|digest)\s+[A-Za-z0-9._~+/=-]{8,}' then
        v_class := 'authorization_header';
      end if;
      if v_class is not null then
        v_findings := jsonb_build_array(jsonb_build_object(
          'location', left(coalesce(nullif(p_prefix, ''), 'root'), 200),
          'findingClass', v_class,
          'confidence', 'high'
        ));
      end if;
    when 'array' then
      for v_val in select value from jsonb_array_elements(p_payload) loop
        v_findings := v_findings || private.security_secret_scan(v_val, coalesce(nullif(p_prefix, ''), 'root') || '[' || v_idx || ']');
        v_idx := v_idx + 1;
        exit when jsonb_array_length(v_findings) >= 50;
      end loop;
    when 'object' then
      for v_key, v_val in select key, value from jsonb_each(p_payload) loop
        v_child := case when coalesce(p_prefix, '') = '' then v_key else p_prefix || '.' || v_key end;
        v_findings := v_findings || private.security_secret_scan(v_val, v_child);
        exit when jsonb_array_length(v_findings) >= 50;
      end loop;
    else
      null;
  end case;

  return v_findings;
end $$;
revoke all on function private.security_secret_scan(jsonb, text) from public, anon, authenticated, service_role;

create function private.security_enforce_no_secrets()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_payload jsonb;
  v_kind text;
  v_findings jsonb;
  v_first jsonb;
begin
  if tg_table_name = 'api_request_revisions' then
    v_payload := new.content;
    v_kind := 'request';
  elsif tg_table_name = 'api_environment_revisions' then
    v_payload := new.values;
    v_kind := 'environment';
  elsif tg_table_name = 'api_suite_revisions' then
    v_payload := jsonb_build_object('steps', new.steps, 'data', new.data);
    v_kind := 'suite';
  else
    return new;
  end if;

  v_findings := private.security_secret_scan(v_payload, v_kind);
  if jsonb_array_length(v_findings) > 0 then
    v_first := v_findings -> 0;
    -- Safe location and class only; never include raw values in exception text.
    raise exception 'secret_detected:%:%', v_first ->> 'findingClass', v_first ->> 'location'
      using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function private.security_enforce_no_secrets() from public, anon, authenticated, service_role;

create trigger security_requests_no_secrets
  before insert or update on private.api_request_revisions
  for each row execute function private.security_enforce_no_secrets();
create trigger security_environments_no_secrets
  before insert or update on private.api_environment_revisions
  for each row execute function private.security_enforce_no_secrets();
create trigger security_suites_no_secrets
  before insert or update on private.api_suite_revisions
  for each row execute function private.security_enforce_no_secrets();

-- Authenticated dry-run/import check. Persists metadata-only findings when blocked and logs an audit event.
create function public.security_scan_check(p_workspace uuid, p_source_kind text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_role public.workspace_role;
  v_findings jsonb;
  v_item jsonb;
  v_req uuid := gen_random_uuid();
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode = '28000'; end if;
  v_role := private.my_role(p_workspace);
  if v_role is null then
    return jsonb_build_object('allowed', false, 'reasonCode', 'not_found', 'findings', '[]'::jsonb, 'requestId', v_req);
  end if;
  if p_source_kind is null or p_source_kind <> all(array['request', 'environment', 'suite', 'import', 'export']) then
    raise exception 'source_kind_invalid' using errcode = '22023';
  end if;
  v_findings := private.security_secret_scan(p_payload, p_source_kind);
  if jsonb_array_length(v_findings) > 0 then
    for v_item in select value from jsonb_array_elements(v_findings) loop
      insert into private.security_secret_findings(workspace_id, source_kind, location, finding_class, confidence, resolution, created_by)
      values (p_workspace, p_source_kind, v_item ->> 'location', v_item ->> 'findingClass', v_item ->> 'confidence', 'blocked', auth.uid());
    end loop;
    perform private.security_audit(p_workspace, 'policy.manage', null, 'DENY', 'role_denied', v_req);
    return jsonb_build_object('allowed', false, 'reasonCode', 'secret_detected', 'findings', v_findings, 'requestId', v_req);
  end if;
  return jsonb_build_object('allowed', true, 'reasonCode', 'allowed', 'findings', '[]'::jsonb, 'requestId', v_req);
end $$;
revoke all on function public.security_scan_check(uuid, text, jsonb) from public, anon;
grant execute on function public.security_scan_check(uuid, text, jsonb) to authenticated;

create function public.security_secret_findings_list(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_role(p_workspace, array['owner', 'admin']::public.workspace_role[]);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id,
      'sourceKind', f.source_kind,
      'location', f.location,
      'findingClass', f.finding_class,
      'confidence', f.confidence,
      'resolution', f.resolution,
      'expiresAt', f.expires_at,
      'createdAt', f.created_at
    ) order by f.created_at desc)
    from (select * from private.security_secret_findings where workspace_id = p_workspace order by created_at desc limit 200) f
  ), '[]'::jsonb);
end $$;
revoke all on function public.security_secret_findings_list(uuid) from public, anon;
grant execute on function public.security_secret_findings_list(uuid) to authenticated;
