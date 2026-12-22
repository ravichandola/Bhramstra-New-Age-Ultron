# Supabase Storage & Realtime Security

## Storage Architecture (`workspace` Bucket)
- **Private Bucket Only**: Bhramastra uses one private bucket `workspace` (`public = false`). Never flip it to `public = true`.
- **Canonical Path Convention**:
  - `<workspace_id>/recordings/<id>.json` (recordings > 256 KB)
  - `<workspace_id>/runs/<run_id>/...` (failure screenshots)
  - `<workspace_id>/scans/<scan_id>.json` and `.html`
  - `<workspace_id>/evidence/<evidence_id>` (server-derived immutable path)
- **Storage RLS (`storage.objects`)**:
  - Enforce membership via `private.path_workspace(name)` (extracting the leading UUID segment safely, returning `NULL` on malformed paths!) and `private.my_role(private.path_workspace(name)) is not null`.
  - Restrict `DELETE` / `UPDATE` to owners/admins or the uploader (`owner = (select auth.uid())`), or route deletes through `private.storage_trash`.
  - Enforce `file_size_limit` and `allowed_mime_types` (`supabase/config.jsonc` / bucket definition / `security_evidence` checks).
- **Access via Signed URLs**:
  - Read objects using short-lived signed URLs (`createSignedUrl(path, 300)` for 5 min in Admin Console, `600` for 10 min in `ci-suites`), never public URLs.
  - Note: Local `supabase/config.jsonc` currently has `storage.enabled = false` to keep the E2E stack small; PGlite tests stub `storage.buckets` and `storage.objects` (`supabase/tests/db.ts`).
- **Orphan File Cleanup**:
  - SQL triggers cannot call Storage HTTP APIs. Deleted rows enqueue object paths into `private.storage_trash`, and the `purge-storage` Edge Function (`supabase/functions/purge-storage/index.ts`) removes them via `service_role`.
  - Never assume Postgres backups include Storage objects (`backup-recovery.md`).

## Realtime Authorization & Cost Control
- **Current Config**: `realtime.enabled = false` in local `supabase/config.jsonc` (enabled on hosted Supabase for panel updates and run queue push).
- **Private Broadcast Channels (Preferred for Signals)**:
  - Example (`20261225090000_run_request_push.sql`): `private.run_requests` trigger calls `realtime.send(payload, event, 'runs:' || workspace_id || ':' || person_id, true)`.
  - Enforce policies on `realtime.messages` (`FOR SELECT` and `FOR INSERT` if presence/broadcast needed) checking `realtime.topic()` + `private.can_hear_runs(...)` (active workspace membership + target user). Deny client broadcasts when only DB triggers should emit events (`WITH CHECK (false)` or omit `INSERT` policy).
- **`postgres_changes` Caution**:
  - Every subscribed client multiplies RLS evaluation per row change (`WAL -> Realtime -> RLS check per subscriber`).
  - Keep `supabase_realtime` publication strictly limited to tables that truly need live UI push (`test_cases`), and prefer lightweight private `broadcast` (IDs only, no sensitive payloads) for high-frequency events.
- **Channel Cleanup**: Clients must unsubscribe on panel close / workspace switch to avoid idle Realtime connection quota exhaustion.
