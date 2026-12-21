# 05 Environments and allowed hosts

Size: L. Requirements: WB-ENV-01, WB-ADM-01 (and the start of WB-EXT-08). Release: R1.
Branch: `feature/workbench-environments`.

## What exists

- **Variable profiles** (`variableProfiles.ts`): named variable sets kept in one browser, per workspace, never shared.
- Destination approval per person in the extension (`destinationApprovals.ts`).
- Saved requests, collections and revisions in `private.api_collections`, `private.api_requests` and
  `private.api_request_revisions` (migration `20261227090000_api_saved_requests.sql`); RPC pattern and
  `private.require_api_workbench` in `20261226090000_api_workbench.sql`.
- Not there: shared environments, a runner choice stored with an environment, admin-set allowed hosts.

## Goal

A workspace has **shared environments** (Development, Staging, ...) with a base URL, variables, the runner to use and
the hosts a request may call. Admins control the hosts. Each person still picks their own secret values locally.
Existing local profiles keep working and can be promoted to a shared environment.

## Non-goals

Environment inheritance, per-person overrides stored on the server (a person's local profile is the override),
secret values on the server (plan 14).

## Design decisions

1. **Tables** (additive migration `<timestamp>_api_environments.sql`, in `private`, reached by RPC):
   `api_environments (workspace_id, id, name, runner, allowed_hosts text[], kind, disposable, head_revision, deleted_at)`
   and `api_environment_revisions (workspace_id, environment_id, revision, values jsonb, content_hash, created_by, created_at)`
   immutable like request revisions. `values` holds plain values and `{secret: name}` slots only; a check function
   (like `api_checked_content`) refuses anything that looks like a credential value (reuse the credential-name rule).
2. **RPCs:** `api_environment_list`, `api_environment_get`, `api_environment_save(expected_revision)` returning
   `saved | unchanged | conflict` as data (same pattern as requests), `api_environment_delete`. Roles: testers can
   create and edit values; **only admin and owner change `runner` and `allowed_hosts`** (WB-ADM-01). Activity log entry
   on every change (plan 06 provides the helper; until then call the existing log function).
3. **Allowed hosts:** exact host or `*.domain`; no bare `*`; ports allowed as `host:port`. The Console warns before a
   Send to a host outside the list; the **extension enforces** it (a new optional field `allowedHosts` in the execute
   message; a request outside the list gets `config_error host_not_allowed`). The list is advice from the admin to the
   runner: it narrows, it never widens destination approval.
4. **Precedence** extends ADR-008: request variable with value, then the local profile, then the shared environment.
   Keep the existing rule that a credential-named variable never takes a value from a profile or environment.
5. **Kind and disposable** (`local | development | test | staging | production`, boolean): stored now, shown in the
   editor, used by security later (WB-EXT-08). Production environments show a banner on Send.
6. **UI:** `ProfileSwitcher.tsx` becomes an environment switcher with two groups (Shared, On this computer);
   `ProfilesManagerModal.tsx` gets a shared-environment editor; an admin-only "Allowed hosts" section. "Share this
   profile" promotes a local profile (credential-named values dropped, with a notice).

## Slices

1. Contracts: environment schema in `packages/api-contracts/src/environment.ts` with tests.
2. Migration and PGlite tests: role matrix, RLS, immutability, credential refusal, conflict result, flag off refuses.
3. Repository in `web/src/infrastructure/supabase/` and application hooks (respect the layer rules; read
   `web/src/__tests__/architecture.test.ts` first).
4. Engine: variable precedence with environments; tests.
5. Execute message gets `allowedHosts`; extension enforces; tests in `src/apiWorkbench/`.
6. UI and docs; migration note in the PR: **must be applied before merging**.

## Acceptance

- Given an admin sets `api.staging.example.com` as the only host, when a tester sends to another host, then nothing is
  sent and the message names the host list.
- Given a tester, then the Allowed hosts section is read-only.
- Given two people editing the same environment, then the second sees a conflict note, not an overwrite.
