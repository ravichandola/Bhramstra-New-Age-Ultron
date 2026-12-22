-- Migration: 20270117090000_db_audit_hardening.sql
-- Purpose: Add missing workspace_id / structural composite FK indexes, enable defense-in-depth RLS on legacy
--   private tables, and revoke PUBLIC/anon EXECUTE on private trigger/helper functions.
-- Rollback / Recovery: Forward-fix only; drop added indexes in a later migration if unused.
-- Deployment Note: Safe additive hardening. Guarded with to_regclass/to_regprocedure so it does not fail if an
--   earlier optional feature migration has not been applied yet (apply 20270109-20270116 in order first for full effect).

-- ---------------------------------------------------------------------------------------------------------
-- 1. Missing leading workspace_id & structural composite FK indexes
--    (Audit-column FKs like created_by/updated_by/deleted_by are intentionally left unindexed to avoid
--     unnecessary write amplification.)
-- ---------------------------------------------------------------------------------------------------------

do $$
begin
  if to_regclass('private.api_artifacts') is not null then
    execute 'create index if not exists api_artifacts_workspace on private.api_artifacts (workspace_id)';
  end if;
  if to_regclass('private.api_history_bodies') is not null then
    execute 'create index if not exists api_history_bodies_workspace on private.api_history_bodies (workspace_id)';
  end if;
  if to_regclass('private.api_jobs') is not null then
    execute 'create index if not exists api_jobs_workspace_run on private.api_jobs (workspace_id, run_id)';
  end if;
  if to_regclass('private.api_schedules') is not null then
    execute 'create index if not exists api_schedules_workspace_suite on private.api_schedules (workspace_id, suite_id)';
  end if;
  if to_regclass('private.api_collections') is not null then
    execute 'create index if not exists api_collections_workspace_parent on private.api_collections (workspace_id, parent_id) where parent_id is not null';
  end if;
  if to_regclass('private.api_suites') is not null then
    execute 'create index if not exists api_suites_workspace_approved on private.api_suites (workspace_id, id, approved_revision) where approved_revision is not null';
  end if;
  if to_regclass('private.jira_oauth_states') is not null then
    execute 'create index if not exists jira_oauth_states_workspace on private.jira_oauth_states (workspace_id)';
  end if;
  if to_regclass('private.mcp_calls') is not null then
    execute 'create index if not exists mcp_calls_workspace_called on private.mcp_calls (workspace_id, called_at desc)';
  end if;
  if to_regclass('private.security_action_contexts') is not null then
    execute 'create index if not exists security_action_contexts_workspace on private.security_action_contexts (workspace_id)';
  end if;
  if to_regclass('private.security_action_intents') is not null then
    execute 'create index if not exists security_action_intents_workspace on private.security_action_intents (workspace_id)';
  end if;
  if to_regclass('private.security_evidence_cleanup') is not null then
    execute 'create index if not exists security_evidence_cleanup_workspace_evidence on private.security_evidence_cleanup (workspace_id, evidence_id)';
  end if;
  if to_regclass('private.security_dispatches') is not null then
    execute 'create index if not exists security_dispatches_workspace_approval on private.security_dispatches (workspace_id, approval_id)';
    execute 'create index if not exists security_dispatches_workspace_run on private.security_dispatches (workspace_id, run_id)';
  end if;
  if to_regclass('private.security_execution_approvals') is not null then
    execute 'create index if not exists security_execution_approvals_request_rev on private.security_execution_approvals (workspace_id, request_id, request_revision)';
    execute 'create index if not exists security_execution_approvals_env_rev on private.security_execution_approvals (workspace_id, environment_id, environment_revision)';
  end if;
  if to_regclass('private.security_execution_grants') is not null then
    execute 'create index if not exists security_execution_grants_workspace_user on private.security_execution_grants (workspace_id, user_id)';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Defense-in-depth RLS on legacy private tables (already revoked from public/anon/authenticated)
-- ---------------------------------------------------------------------------------------------------------

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'private.ci_tokens',
    'private.disabled_features',
    'private.features',
    'private.jira_apps',
    'private.jira_connections',
    'private.jira_oauth_states',
    'private.mcp_calls',
    'private.mcp_tokens',
    'private.run_agents',
    'private.run_requests'
  ] loop
    if to_regclass(tbl) is not null then
      execute format('alter table %s enable row level security', tbl);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Revoke default PUBLIC/anon/authenticated EXECUTE on internal private helpers & triggers
-- ---------------------------------------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'private.expire_run_requests(uuid, uuid)',
    'private.profile_from_user()',
    'private.require_member(uuid)',
    'private.settings_changed()',
    'private.workspace_renamed()'
  ] loop
    if to_regprocedure(fn) is not null then
      execute format('revoke all on function %s from public, anon, authenticated', fn);
    end if;
  end loop;
end $$;
