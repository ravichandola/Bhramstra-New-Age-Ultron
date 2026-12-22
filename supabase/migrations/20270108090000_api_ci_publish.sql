-- Plan 13: the CLI posts a redacted summary of an API suite run with a CI token (WB-CI-02, ADR-023).
-- Nothing in the existing CI-token endpoint accepts a result (ci_suites only reads), so this adds one RPC. It stores the
-- summary as a workspace activity entry: totals, outcome and the names of failing steps. No request, response, header,
-- variable or data row ever reaches it, and the function refuses any key it does not know.
create function public.ci_publish_api_run(p_token_hash text, p_summary jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_token private.ci_tokens;
  v_suite private.api_suites;
  v_totals jsonb;
  v_failure jsonb;
  v_key text;
begin
  select * into v_token from private.ci_tokens t where t.token_hash = lower(p_token_hash) and t.revoked_at is null;
  if not found then
    return null;
  end if;

  if (select api_workbench from public.workspace_settings where workspace_id = v_token.workspace_id) is distinct from true then
    raise exception 'API Workbench is disabled for this workspace.' using errcode = '42501';
  end if;

  if p_summary is null or jsonb_typeof(p_summary) <> 'object' or octet_length(p_summary::text) > 32768 then
    raise exception 'The summary is missing or too large.' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_summary) loop
    if v_key <> all (array['reportVersion', 'tool', 'suite', 'outcome', 'startedAt', 'durationMs', 'totals', 'failures']) then
      raise exception 'The summary has a field that is not allowed.' using errcode = '22023';
    end if;
  end loop;
  if p_summary -> 'reportVersion' is distinct from '1'::jsonb
     or p_summary ->> 'outcome' is null or p_summary ->> 'outcome' <> all (array['passed', 'failed', 'configuration', 'tool_error'])
     or jsonb_typeof(p_summary -> 'totals') <> 'object'
     or jsonb_typeof(p_summary -> 'suite') <> 'object'
     or jsonb_typeof(coalesce(p_summary -> 'failures', '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_summary -> 'failures', '[]'::jsonb)) > 50 then
    raise exception 'The summary is not valid.' using errcode = '22023';
  end if;

  select * into v_suite from private.api_suites
   where workspace_id = v_token.workspace_id and id = nullif(p_summary -> 'suite' ->> 'id', '')::uuid and deleted_at is null;
  if not found then
    raise exception 'That suite does not exist in this workspace.' using errcode = 'P0002';
  end if;

  -- Counts only, rebuilt here so nothing else the caller sent is kept.
  v_totals := jsonb_build_object(
    'rows', coalesce((p_summary -> 'totals' ->> 'rows')::int, 0), 'steps', coalesce((p_summary -> 'totals' ->> 'steps')::int, 0),
    'passed', coalesce((p_summary -> 'totals' ->> 'passed')::int, 0), 'failed', coalesce((p_summary -> 'totals' ->> 'failed')::int, 0),
    'errors', coalesce((p_summary -> 'totals' ->> 'errors')::int, 0), 'unknown', coalesce((p_summary -> 'totals' ->> 'unknown')::int, 0),
    'skipped', coalesce((p_summary -> 'totals' ->> 'skipped')::int, 0));

  update private.ci_tokens set last_used_at = now() where id = v_token.id;
  perform private.api_log_event(
    v_token.workspace_id, 'workbench.ci_run.published',
    'CI ran the API suite "' || v_suite.name || '": ' || (p_summary ->> 'outcome'),
    jsonb_build_object(
      'suite', v_suite.id, 'revision', (p_summary -> 'suite' ->> 'revision')::int, 'token', v_token.id,
      'outcome', p_summary ->> 'outcome', 'totals', v_totals,
      'failedSteps', coalesce((select jsonb_agg(left(f ->> 'stepId', 64)) from jsonb_array_elements(coalesce(p_summary -> 'failures', '[]'::jsonb)) f), '[]'::jsonb)));
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.ci_publish_api_run(text, jsonb) from public, anon, authenticated;
grant execute on function public.ci_publish_api_run(text, jsonb) to service_role;
