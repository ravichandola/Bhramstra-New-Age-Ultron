# 14 Hosted secrets, usage metering and retention

Size: M. Requirements: WB-ENV-03 (hosted), WB-ADM-02, WB-ADM-03, WB-ADM-04 (proof of domain), NFR-COST-01.
Release: R2. Branch: `feature/workbench-hosted-secrets`. Needs plan 09. Security review required.

## What exists

- Secret values live only in the extension per person (and, after plan 08, the companion keyring).
- No Vault use, no `api_usage`, no retention setting, no domain proof.

## Goal

1. **Hosted secrets:** admins store secret values in **Supabase Vault** for cloud and scheduled runs, referenced by
   name from environments. Values can be set and replaced but **never read back** by anyone, including admins.
2. **Usage:** count sends, run minutes and stored bytes per workspace per day.
3. **Retention:** admins choose how long kept response bodies stay (default: not kept; plan 15 uses it).
4. **Proof of domain control** for sending more than 5 requests per second to one host (plan 09's limit).

## Non-goals

Billing, plans, payment, a general secret manager.

## Design decisions

1. **Vault access only inside `security definer` RPCs and the worker.** Table `private.api_secret_refs (workspace_id,
   environment_id, key, vault_secret_id, updated_by, updated_at)`. RPC `api_secret_set(environment, key, value)`
   (admin/owner) stores in Vault and the ref; `api_secret_list` returns names and `has_value`; `api_secret_delete`.
   **No RPC returns a value.** The worker resolves with a separate function restricted to the service role and the
   run's workspace; each resolution is logged (name, run, no value). Pen-test thinking in the PR: show that a tester
   cannot obtain any value by any RPC.
2. **Resolution order for a hosted run:** Vault, then (CI) environment variables. Missing secret stops the run
   before sending (WB-ENV-04).
3. **Usage:** `private.api_usage (workspace_id, day, sends, run_seconds, stored_bytes)` updated by RPC from the
   gateway and worker (increment functions, `on conflict do update`). A Console **Usage** panel for admins with a
   simple table (days, sends, minutes, bytes) and a note that nothing is billed yet. Cost per suite run is computed
   from run seconds and reported (NFR-COST-01) in an admin-only view.
4. **Retention:** `workspace_settings.api_retention_days` (0 = do not keep, max 90). A cleanup job deletes expired
   `api_artifacts` rows and objects; test with a fake clock. Changing the setting is an activity-log event (plan 06).
5. **Domain proof:** the admin adds a host; the Console shows a DNS TXT record
   `_bhramastra-verify.<host>` with a random token (or a well-known file `/.well-known/bhramastra-verify.txt`); an
   RPC calls the gateway's verify endpoint (which uses the destination guard to look it up) and marks the host
   verified. Verified hosts raise the per-host limit. Re-verify every 30 days.

## Slices

1. Migration for refs, usage, retention, domain proof; PGlite tests including "no RPC returns a value" (a scan test
   over all `api_*` functions' return types is a good guard) and role matrix.
2. Gateway and worker integration: resolve, usage increments, retention cleanup.
3. Console: Secrets (names, set, replace, delete; value field is write-only with a clear label), Usage, Retention,
   Domains.
4. Docs, runbook for Vault key rotation, and a note listing what an admin can and cannot do.

## Acceptance

- Given an admin sets a secret, then no endpoint returns it, and the Console only shows "Set on <date>".
- Given retention 0, then no body is stored and the usage `stored_bytes` stays 0.
- Given a host without proof, then more than 5 requests per second to it are limited.
