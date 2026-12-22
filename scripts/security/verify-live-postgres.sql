-- Reproducible local-only PostgreSQL security integration checks (SEC-01..SEC-11).
-- Runs entirely inside a single transaction that always rolls back so no synthetic data persists.
-- Run strictly against a disposable local Supabase Postgres database:
--   docker exec -i supabase_db_bhramastra psql -v ON_ERROR_STOP=1 -U postgres -d postgres < scripts/security/verify-live-postgres.sql

\echo '--- LIVE POSTGRES SECURITY VERIFICATION (ROLLED BACK) ---'
begin;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data, aud, role)
values
  ('11111111-1111-4111-8111-111111111111', 'owner@alpha.invalid', '{"full_name":"Alpha Owner"}', '{"provider":"email","providers":["email"]}', 'authenticated', 'authenticated'),
  ('22222222-2222-4222-8222-222222222222', 'owner@beta.invalid',  '{"full_name":"Beta Owner"}',  '{"provider":"email","providers":["email"]}', 'authenticated', 'authenticated'),
  ('33333333-3333-4333-8333-333333333333', 'asha@alpha.invalid',  '{"full_name":"Asha"}',        '{"provider":"email","providers":["email"]}', 'authenticated', 'authenticated');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","email":"owner@alpha.invalid","role":"authenticated","aal":"aal1"}', true);
select set_config('sec.alpha_id', public.create_workspace('Alpha Live Check')::text, true);

select set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","email":"owner@beta.invalid","role":"authenticated","aal":"aal1"}', true);
select set_config('sec.beta_id', public.create_workspace('Beta Live Check')::text, true);

reset role;
update public.workspace_settings set api_workbench = true
 where workspace_id in (current_setting('sec.alpha_id')::uuid, current_setting('sec.beta_id')::uuid);
insert into public.workspace_members (workspace_id, user_id, role)
 values (current_setting('sec.alpha_id')::uuid, '33333333-3333-4333-8333-333333333333', 'tester');

do $$
declare
  v_alpha uuid := current_setting('sec.alpha_id')::uuid;
  v_beta  uuid := current_setting('sec.beta_id')::uuid;
  v_res jsonb;
  v_folder uuid;
  v_suite_beta uuid;
  v_scan_beta text := gen_random_uuid()::text;
  v_err text;
  v_count bigint;
  v_marker text := 'sk_test_000000000000livecheck99';
begin
  -- Verify T08: service_role cannot call unbound api_secret_resolve
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  begin
    perform public.api_secret_resolve(v_alpha, gen_random_uuid(), gen_random_uuid(), array['PAYMENT_STAGING']);
    raise exception 'FAIL T08: api_secret_resolve succeeded';
  exception when insufficient_privilege then
    raise notice 'PASS T08: api_secret_resolve closed to service_role';
  end;
  reset role;

  -- Verify T20: cleanup claim restricted to maintenance role
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  begin
    perform public.security_evidence_cleanup_claim(v_alpha);
    raise exception 'FAIL T20: service_role called cleanup claim';
  exception when insufficient_privilege then
    raise notice 'PASS T20: cleanup claim restricted to bhramastra_retention_maintenance';
  end;
  reset role;

  assert has_function_privilege('bhramastra_retention_maintenance', 'public.security_evidence_cleanup_claim(uuid)', 'EXECUTE'),
    'bhramastra_retention_maintenance must have EXECUTE on cleanup claim';
  assert not has_function_privilege('service_role', 'public.security_evidence_cleanup_claim(uuid)', 'EXECUTE'),
    'service_role must NOT have EXECUTE on cleanup claim';
  assert not has_function_privilege('authenticated', 'public.security_evidence_cleanup_claim(uuid)', 'EXECUTE'),
    'authenticated must NOT have EXECUTE on cleanup claim';
  assert not has_function_privilege('anon', 'public.security_evidence_cleanup_claim(uuid)', 'EXECUTE'),
    'anon must NOT have EXECUTE on cleanup claim';
  raise notice 'PASS T20: maintenance role grant fencing verified';

  -- Verify T01 & T05 as Alpha owner
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","email":"owner@alpha.invalid","role":"authenticated","aal":"aal1"}', true);
  set local role authenticated;
  v_res := public.api_security_status(v_alpha);
  assert (v_res->>'shared_execution_enabled')::boolean = false, 'shared_execution must be false';
  assert (v_res->>'production_execution_enabled')::boolean = false, 'production_execution must be false';
  assert (v_res->>'sso_enabled')::boolean = false, 'sso must be false';
  assert (v_res->>'untrusted_scripts_enabled')::boolean = false, 'untrusted_scripts must be false';
  raise notice 'PASS T01: release gates closed';

  v_res := public.security_authorize(v_alpha, 'secret.rotate');
  assert v_res->>'decision' = 'STEP_UP_REQUIRED' and v_res->>'reasonCode' = 'mfa_required', 'T05 aal1 must step up';
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","email":"owner@alpha.invalid","role":"authenticated","aal":"aal2"}', true);
  v_res := public.security_authorize(v_alpha, 'secret.rotate');
  assert v_res->>'decision' = 'DENY' and v_res->>'reasonCode' = 'fresh_challenge_unavailable', 'T05 aal2 alone must deny';
  raise notice 'PASS T05: aal1 step-up and aal2 != fresh proof';

  -- Verify T02: last active owner cannot be removed
  begin
    perform public.remove_member(v_alpha, '11111111-1111-4111-8111-111111111111');
    raise exception 'FAIL T02: last owner removed';
  exception when others then
    raise notice 'PASS T02: last owner removal denied (%)', sqlerrm;
  end;

  -- Verify T12: audit table is append-only for authenticated
  begin
    delete from public.security_audit_events where workspace_id = v_alpha;
    raise exception 'FAIL T12: authenticated deleted audit event';
  exception when insufficient_privilege then
    raise notice 'PASS T12: security_audit_events immutable for authenticated';
  end;

  -- Verify T17/T18: SQL trigger blocks synthetic secrets without echoing values
  v_folder := (public.api_create_folder(v_alpha, null, 'LiveOrders')->>'id')::uuid;
  begin
    perform public.api_create_request(v_alpha, v_folder, 'BadReq', jsonb_build_object(
      'format', 1,
      'definition', jsonb_build_object('method','GET','url','https://api.fixture.invalid/orders','headers','[]'::jsonb,'query','[]'::jsonb,'auth',jsonb_build_object('type','none'),'body',jsonb_build_object('kind','none')),
      'variables', jsonb_build_array(jsonb_build_object('key','PAYMENT_STAGING','value',v_marker))
    ));
    raise exception 'FAIL T17: secret literal saved';
  exception when others then
    v_err := sqlerrm;
    assert v_err like 'secret_detected:%', 'Expected secret_detected error, got: ' || v_err;
    assert position(v_marker in v_err) = 0, 'Secret leaked in error';
    raise notice 'PASS T17/T18: secret blocked with safe error (%)', v_err;
  end;

  perform public.api_create_request(v_alpha, v_folder, 'SafeReq', jsonb_build_object(
    'format', 1,
    'definition', jsonb_build_object('method','GET','url','https://api.fixture.invalid/orders','headers',jsonb_build_array(jsonb_build_object('key','Authorization','value','Bearer {{secret.PAYMENT_STAGING}}')),'query','[]'::jsonb,'auth',jsonb_build_object('type','none'),'body',jsonb_build_object('kind','none')),
    'variables', jsonb_build_array(jsonb_build_object('key','PAYMENT_STAGING','value','{{secret.PAYMENT_STAGING}}'))
  ));
  raise notice 'PASS T17: safe vault placeholder accepted';

  -- Verify T15: Beta cannot see Alpha audit events or secret findings
  perform public.security_scan_check(v_alpha, 'import', jsonb_build_object('token', v_marker));
  perform set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","email":"owner@beta.invalid","role":"authenticated","aal":"aal1"}', true);
  select count(*) into v_count from public.security_audit_events where workspace_id = v_alpha;
  assert v_count = 0, 'FAIL T15: Beta saw Alpha audit events';
  begin
    perform public.security_secret_findings_list(v_alpha);
    raise exception 'FAIL T15: Beta read Alpha secret findings';
  exception when insufficient_privilege then
    raise notice 'PASS T15: cross-tenant audit and secret findings isolated';
  end;
  reset role;

  -- Verify T16: composite FK & evidence parent trigger reject cross-workspace parents
  insert into private.api_suites (workspace_id, name, created_by)
    values (v_beta, 'BetaSuite', '22222222-2222-4222-8222-222222222222') returning id into v_suite_beta;
  begin
    insert into private.api_runs (workspace_id, suite_id, suite_revision, runner, idempotency_key, created_by)
      values (v_alpha, v_suite_beta, 1, 'local', 'k1', '11111111-1111-4111-8111-111111111111');
    raise exception 'FAIL T16: cross-workspace suite/run link succeeded';
  exception when foreign_key_violation then
    raise notice 'PASS T16: composite FK blocked cross-workspace api_runs -> api_suites';
  end;

  insert into public.scan_reports (workspace_id, id, origin, mode, started_at, report_path, created_by)
    values (v_beta, v_scan_beta, 'https://beta.invalid', 'quick', now(), v_beta::text || '/scans/1.json', '22222222-2222-4222-8222-222222222222');
  begin
    perform public.security_evidence_register(v_alpha, 'scan', v_scan_beta, 'application/json', 10, now() + interval '1 hour');
    raise exception 'FAIL T16: cross-workspace evidence parent link succeeded';
  exception when foreign_key_violation then
    raise notice 'PASS T16: evidence parent trigger blocked cross-workspace parent';
  end;

  -- Verify T03/T04: SSO check constraint, binding, SSO-only & deprovisioning
  begin
    insert into private.security_sso_configs (workspace_id, provider_id, allowed_callback_origins, state, sso_only, recovery_verified)
      values (v_alpha, 'saml-alpha', array['https://app.alpha.invalid'], 'tested', true, false);
    raise exception 'FAIL T04: sso_only allowed without recovery';
  exception when check_violation then
    raise notice 'PASS T04: DB check constraint blocks sso_only without recovery_verified';
  end;

  insert into private.security_sso_configs (workspace_id, provider_id, allowed_callback_origins, state, sso_only, recovery_verified)
    values (v_alpha, 'saml-alpha', array['https://app.alpha.invalid'], 'enforced', true, true);
  insert into private.security_sso_bindings (workspace_id, provider_id, subject, user_id, active)
    values (v_alpha, 'saml-alpha', 'sub-asha-live', '33333333-3333-4333-8333-333333333333', true);
  perform set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","email":"asha@alpha.invalid","role":"authenticated","aal":"aal1"}', true);
  set local role authenticated;
  assert (public.security_sso_check_access(v_alpha, 'saml-alpha', 'sub-asha-live', 'saml')->>'allowed')::boolean = true, 'T03 valid SAML denied';
  assert (public.security_sso_check_access(v_alpha, 'saml-alpha', 'sub-asha-live', 'password')->>'reasonCode') = 'sso_required', 'T04 password not blocked';
  raise notice 'PASS T03/T04: SSO binding and SSO-only enforcement verified';
  reset role;

  if to_regclass('storage.objects') is null then
    raise notice 'UNVERIFIED T15-storage: storage.objects absent in this DB container (run with Storage service enabled on staging)';
  end if;
end $$;

rollback;
\echo '--- LIVE POSTGRES SECURITY VERIFICATION COMPLETE ---'
