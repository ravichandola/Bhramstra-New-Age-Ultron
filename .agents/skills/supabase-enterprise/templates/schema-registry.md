# Bhramastra Schema Registry (Compact Index)

> Purpose: Token-efficient lookup of existing tables, schemas, and security boundaries so agents do not re-scan all migrations on every task. Update after adding/modifying migrations.

## Core Multi-Tenancy & Security (`public` + `private`)
- `public.profiles` (`id` -> `auth.users`, `email`, `display_name`, `avatar_url`) — RLS: self + shared workspace members.
- `public.workspaces` (`id`, `name`, `owner_id`) — RLS: active members; mutations via RPCs.
- `public.workspace_members` (`workspace_id`, `user_id`, `role` enum `owner|admin|reviewer|tester`) — partial unique `workspace_members_one_owner`.
- `public.workspace_settings` (`workspace_id`, `sign_in_methods`, `allowed_domains`, `approvals_required`, `allow_self_approval`, `attach_recording`, retention days, feature switches) — owner/admin managed.
- `public.invites` (`id`, `workspace_id`, `email`, `role`, `expires_at`, `accepted_at`, `closed_at`).
- `public.activity_log` (`id` identity, `workspace_id`, `actor_id`, `kind`, `message`, `detail` jsonb).
- `public.security_audit_events` (`id`, `occurred_at`, `workspace_id`, `actor_id`, `actor_type`, `action`, `object_id`, `outcome`, `reason_code`, `request_id`, `policy_version`) — `owner`/`admin` select only.
- `private.security_*`: `security_session_revocations`, `security_action_intents`, `security_action_proofs`, `security_action_contexts`, `security_workspace_epochs`, `security_execution_roles`, `security_execution_approvals`, `security_execution_grants`, `security_dispatches`, `security_evidence`, `security_evidence_grants`, `security_evidence_cleanup`, `security_secret_findings`, `security_sso_configs`, `security_sso_bindings`.

## Manual QA, Suites, Runs & Scans (`public` + `private`)
- `public.test_cases` + `public.test_case_reviews` + `public.test_case_vitals` — RPC-governed review & `published_snapshot`, Realtime enabled.
- `public.suites`, `public.manual_suites`, `public.manual_runs`, `public.regression_runs` — soft-delete `deleted_at`, Storage screenshots.
- `public.shared_elements`, `public.reusable_blocks`, `public.scan_reports`, `public.environments`, `public.page_labels`, `public.tcm_rollout_events`.
- `private.run_requests`, `private.run_agents` (Realtime broadcast on `runs:<workspace>:<person>`), `private.features`, `private.disabled_features`, `private.storage_trash`.

## Connectors & CI (`public` + `private`)
- `public.connector_settings`, `public.jira_issue_links` — workspace member read, admin/RPC write.
- `private.ci_tokens`, `private.jira_connections`, `private.jira_oauth_states`, `private.jira_apps`, `private.mcp_tokens`, `private.mcp_calls` — hashed tokens / encrypted secrets, `revoke all`.

## API Workbench (`private`, RPC-gated via `public.api_*`)
- `private.api_collections`, `private.api_requests`, `private.api_request_revisions` (immutable), `private.api_environments`, `private.api_environment_revisions`, `private.api_suites`, `private.api_suite_revisions`.
- `private.api_secret_refs`, `private.api_secret_resolutions`, `private.api_usage`, `private.api_domain_proofs`.
- `private.api_history`, `private.api_history_bodies`, `private.api_spec_revisions`, `private.api_operations`, `private.api_evidence_links`.
- `private.api_runs`, `private.api_run_steps`, `private.api_assertion_results`, `private.api_run_events`, `private.api_artifacts`, `private.api_jobs`, `private.api_schedules`.

## Storage & Realtime
- Storage bucket: `workspace` (private; `<workspace_id>/...` path policies via `private.path_workspace(name)`).
- Realtime: `supabase_realtime` publication (`test_cases`) + private broadcast policies on `realtime.messages` (`runs:<workspace>:<person>`).
