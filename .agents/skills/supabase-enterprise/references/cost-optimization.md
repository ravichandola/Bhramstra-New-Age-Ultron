# Supabase Cost Optimization (FinOps)

## Principle: Spend Only on Measured Bottlenecks
Distinguish **today's actual workload** from **future scale**. Never recommend upgrading compute, adding read replicas, or buying add-ons without proving current resources are insufficient.

## Primary Cost Drivers in Bhramastra
1. **Storage & Egress (Biggest Risk: Screenshots & Recordings)**
   - Screenshots (`regression_runs`), recordings > 256 KB (`test_cases`), and HTML scan reports (`scan_reports`) dominate Storage volume and egress.
   - **Controls**:
     - Store only **failed-attempt screenshots** (`docs/supabase-backend.md`), never full-pass screenshots/videos in Storage.
     - Keep client-side redaction & size caps enforced before upload.
     - Enforce `workspace_settings` retention (`keep_run_days`, `keep_recording_days`) and run `purge-storage` daily so deleted objects stop accruing Storage billing.
     - Set reasonable signed-URL TTLs and cache headers where safe.
2. **Database Compute & Connections**
   - **Connection Pooling**: Use Supabase Supavisor **Transaction Mode** (port `6543`) for stateless/short-lived backend or Edge workers (`db.pooler.pool_mode = "transaction"` in `config.jsonc`); reserve Session mode / direct connections only for prepared-statement-heavy migrations or long-lived tools.
   - **Idle Round-Trips**: Bhramastra's local-first Dexie + batched `outbox` sync avoids chattering per keystroke/click. Keep `runs` polling fallback conservative (already 30s when Realtime is off/disconnected) and fetch deltas using `updated_at >= since` with `LIMIT`.
   - **Index Overhead**: Drop unused/duplicate indexes (`scripts/audit-indexes.sql`)—extra indexes consume RAM (pushing you to larger compute tiers) and slow writes.
3. **Realtime Connections & Messages**
   - Free/Pro plans enforce concurrent Realtime connection and message quotas.
   - Subscribe only while the panel/console view needs live updates; unsubscribe on sign-out/close.
   - Send compact IDs-only broadcast payloads (as `run_request_push` does) rather than large JSON documents over Realtime.
4. **Edge Functions & Log Retention**
   - Keep Edge Function payloads small and avoid chatty fan-out loops inside `ci-suites` or `purge-storage` (batch RPCs: `take_storage_trash(p_limit => 500)`).
   - Bound `activity_log` and `mcp_calls` via `keep_log_days` so table growth does not push disk/backup costs upward.

## Plan Upgrade Decision Thresholds
Recommend moving from Free -> Pro (or Pro -> larger compute) **only** when observed metrics show:
- Team daily usage (Free plan pauses after 7 days inactivity) or need for daily backups
- Sustained CPU > 70%, high disk I/O / low cache hit ratio (< 95% on active working set), or connection pool exhaustion despite transaction pooling and index fixes
- Storage/egress approaching included quota after retention cleanup is verified
