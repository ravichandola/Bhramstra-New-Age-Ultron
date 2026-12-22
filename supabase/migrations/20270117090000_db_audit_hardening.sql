-- Migration: 20270117090000_db_audit_hardening.sql
-- Purpose: Add missing workspace_id / structural composite FK indexes, enable defense-in-depth RLS on legacy
--   private tables, and revoke PUBLIC/anon EXECUTE on private trigger/helper functions.
-- Rollback / Recovery: Forward-fix only; drop added indexes in a later migration if unused.
-- Deployment Note: Safe additive hardening; no breaking API or schema changes.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Missing leading workspace_id & structural composite FK indexes
--    (Audit-column FKs like created_by/updated_by/deleted_by are intentionally left unindexed to avoid
--     unnecessary write amplification.)
-- ---------------------------------------------------------------------------------------------------------

create index if not exists api_artifacts_workspace_created
  on private.api_artifacts (workspace_id, created_at desc);

create index if not exists api_history_bodies_workspace
  on private.api_history_bodies (workspace_id);

create index if not exists api_jobs_workspace_run
  on private.api_jobs (workspace_id, run_id);

create index if not exists api_schedules_workspace_suite
  on private.api_schedules (workspace_id, suite_id);

create index if not exists api_collections_workspace_parent
  on private.api_collections (workspace_id, parent_id)
  where parent_id is not null;

create index if not exists api_suites_workspace_approved
  on private.api_suites (workspace_id, id, approved_revision)
  where approved_revision is not null;

create index if not exists jira_oauth_states_workspace
  on private.jira_oauth_states (workspace_id);

create index if not exists mcp_calls_workspace_called
  on private.mcp_calls (workspace_id, called_at desc);

create index if not exists security_action_contexts_workspace
  on private.security_action_contexts (workspace_id);

create index if not exists security_action_intents_workspace
  on private.security_action_intents (workspace_id);

create index if not exists security_evidence_cleanup_workspace_evidence
  on private.security_evidence_cleanup (workspace_id, evidence_id);

create index if not exists security_dispatches_workspace_approval
  on private.security_dispatches (workspace_id, approval_id);

create index if not exists security_dispatches_workspace_run
  on private.security_dispatches (workspace_id, run_id);

create index if not exists security_execution_approvals_request_rev
  on private.security_execution_approvals (workspace_id, request_id, request_revision);

create index if not exists security_execution_approvals_env_rev
  on private.security_execution_approvals (workspace_id, environment_id, environment_revision);

create index if not exists security_execution_grants_workspace_user
  on private.security_execution_grants (workspace_id, user_id);

-- ---------------------------------------------------------------------------------------------------------
-- 2. Defense-in-depth RLS on legacy private tables (already revoked from public/anon/authenticated)
-- ---------------------------------------------------------------------------------------------------------

alter table private.ci_tokens enable row level security;
alter table private.disabled_features enable row level security;
alter table private.features enable row level security;
alter table private.jira_apps enable row level security;
alter table private.jira_connections enable row level security;
alter table private.jira_oauth_states enable row level security;
alter table private.mcp_calls enable row level security;
alter table private.mcp_tokens enable row level security;
alter table private.run_agents enable row level security;
alter table private.run_requests enable row level security;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Revoke default PUBLIC/anon/authenticated EXECUTE on internal private helpers & triggers
-- ---------------------------------------------------------------------------------------------------------

revoke all on function
  private.expire_run_requests(uuid, uuid),
  private.profile_from_user(),
  private.require_member(uuid),
  private.settings_changed(),
  private.workspace_renamed()
from public, anon, authenticated;
