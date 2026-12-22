# Backup, Disaster Recovery & Data Lifecycle

## Supabase Plan Reality Check
Do not assume enterprise DR features are active without checking the actual Supabase project plan:
- **Free Plan**: No automated daily backups or Point-in-Time Recovery (PITR); pauses project after 7 days of inactivity (`docs/supabase-backend.md`). Unacceptable for active team production.
- **Pro Plan**: Daily logical backups (7-day retention). PITR is an optional paid add-on.
- **Team / Enterprise**: Longer backup retention, PITR available, SOC2/compliance options.
- **Critical Gap**: **Supabase Postgres backups/PITR do NOT back up Storage bucket files** (`workspace/...` screenshots, recordings, scan HTML reports). Plan Storage redundancy/lifecycle separately!

## Defining RPO & RTO for Bhramastra
Because Bhramastra is **local-first** (Dexie holds local recordings/drafts on users' machines) and Supabase holds shared team state:
- **RPO (Recovery Point Objective)**:
  - Active Pro (daily backups only): up to 24 hours of shared DB state loss if catastrophic failure occurs.
  - Pro + PITR: target < 5 minutes RPO (WAL archiving). Recommend enabling PITR once paying teams depend on shared CI suites/audit logs as system of record.
- **RTO (Recovery Time Objective)**:
  - Target restore & verification window (e.g., < 2 hours for project restore + Edge Function/secret verification + client smoke test).

## Restore Verification & Incident Runbook
Untested backups are not backups. Periodically (and before major destructive migrations):
1. **Verify migration replayability**: Running all `supabase/migrations/*.sql` from scratch in local Docker (`supabase db reset`) or PGlite verifies schema/code reproducibility.
2. **Pre-migration snapshot**: Before risky production schema/data migrations, take a manual dump (`supabase db dump` / dashboard backup) and record the exact timestamp for PITR.
3. **Restore drill**: Restore into a staging/branch project (if available) and verify row counts, RLS active (`audit-rls.sql`), Edge Function secrets, and Storage object references (`scan_reports.report_path`, `test_cases.recording_path`).
4. **Incident Recovery Steps**:
   - Freeze writes / disable affected Edge Functions or feature flags if corruption is ongoing.
   - Assess whether a forward-fix SQL patch is safer than full DB rollback (full PITR rollback discards valid writes in *all* workspaces since the restore point!).
   - Reconcile any orphaned Storage references vs `private.storage_trash`.

## Data Retention & Safe Archival
- Bhramastra already implements workspace-configurable retention in `workspace_settings` (`keep_run_days = 90`, `keep_recording_days = 365`, `keep_log_days = 365`, `0` = keep forever) + `private.apply_retention()` + 90-day tombstone purge + `purge-storage` Edge Function.
- Keep `security_audit_events` and `security_evidence` governed by explicit retention/hold flags (`held = true` blocks cleanup).
- Never run unguarded `DELETE` without `WHERE workspace_id = ...` or retention window bounds.
