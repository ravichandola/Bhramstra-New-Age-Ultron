# Supabase backend

Bhramastra is local-first: every recording, test case, suite, run and scan lives in IndexedDB (Dexie) or `chrome.storage` on one computer. Supabase is an optional team backend on top. The extension keeps working fully offline and without an account; signing in adds sharing and review across machines.

```mermaid
erDiagram
  workspaces ||--o{ workspace_members : has
  workspaces ||--o{ invites : has
  workspaces ||--o{ test_cases : has
  test_cases ||--o{ test_case_reviews : records
  test_cases ||--o{ test_case_vitals : measures
  workspaces ||--o{ suites : has
  workspaces ||--o{ regression_runs : has
  workspaces ||--o{ manual_runs : has
  workspaces ||--o{ scan_reports : has
  workspaces ||--o{ shared_elements : has
  workspaces ||--o{ reusable_blocks : has
```

## Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Backend | Supabase: Auth, Postgres with row-level security, Storage, Realtime, Edge Functions | One service covers sign-in, data, files and live updates. No server of our own to run. |
| Sign-in | Supabase Auth: Google, Microsoft (Azure), GitHub, and email + password | Provider secrets stay in Supabase. The extension holds only the project URL and the public anon key. |
| Source of truth | Local Dexie stays the source of truth on each machine; Supabase is the shared copy | Recording writes many events per second and must work offline. Only finished work is shared. |
| What syncs | Finished, reviewable work: test cases, suites, manual runs, regression runs, scan reports, settings | These are what a team shares. |
| What never leaves the machine | Live capture queue, in-progress recording, LLM API keys, companion login state (cookies), secrets typed into fields | Credentials and half-captured data. |
| Without an account | Everything works as today | Nobody is forced to sign in. |
| Conflicts | Last write wins per row, except review status, which only the server changes | Review is the one place where two people act on the same item. |

## What is shared

| Data | Without a workspace | With a workspace open |
| --- | --- | --- |
| Live recording and recording history | Local | Local; a recording is shared only inside a test case |
| Test cases | Local | Drafts when you share them, and submitted cases; review runs on the server |
| Suites, manual runs, regression runs | Local | Shared; failure screenshots go to Storage; traces stay local |
| Scan reports | Local | Finished and partly finished scans |
| Shared elements, reusable blocks, environments, page names | Local | Shared |
| Web Vitals | Local | Sent after a shared submit, as page path and numbers only |
| AI Tester key, saved logins, typed secrets, theme | Local | Never uploaded |

**Delete all data** clears this computer only. The database has `delete_my_account()`, but no screen calls it yet.

## Data model (Postgres)

Every shared table carries `workspace_id`, `created_by`, `created_at`, `updated_at` and `deleted_at` (a tombstone, so deletes sync). Ids are the same ids the extension already makes, so a row matches its Dexie record.

| Table | Key columns | Notes |
| --- | --- | --- |
| `profiles` | `id` = `auth.users.id`, `display_name`, `avatar_url` | Filled by a trigger on sign-up. |
| `workspaces` | `id`, `name` | Created from the extension's account menu; the owner is a row in `workspace_members`. |
| `shared_elements`, `reusable_blocks` | `id`, `workspace_id` | See [Test maintenance](./test-maintenance.md). |
| `workspace_members` | `workspace_id`, `user_id`, `role` (owner, admin, reviewer, tester) | Only reviewers, admins and owners can authorize test cases. |
| `invites` | `workspace_id`, `email`, `role`, `expires_at` | Matched to the signed-in email; `send-invites` emails them. |
| `environments` | `workspace_id`, `label`, `origin` | Replaces the per-device custom environment list when signed in. |
| `test_cases` | `id`, `workspace_id`, `title`, `status`, `steps` (jsonb), `author_id`, `reviewer_id`, `submitted_at`, `decided_at`, `review_comment` | `recording` snapshot goes to Storage when larger than about 256 KB, otherwise jsonb. |
| `suites` | `id`, `workspace_id`, `name`, `base_url`, `items` (jsonb), `login` (jsonb) | |
| `regression_runs` | `id`, `suite_id`, `started_at`, `outcome`, `summary` (jsonb), `results` (jsonb) | Artifact paths point to Storage. |
| `manual_suites`, `manual_runs` | as today, plus `tester_id` | |
| `scan_reports` | `run_id`, `workspace_id`, `origin`, `mode`, `summary` (jsonb), `report_path` | |

Row-level security on every table: a member reads and writes rows of their own workspaces; only authorized roles can change review status, and only through the review functions. The anon key in the extension is safe to ship because of these policies. The service-role key is used only inside Edge Functions.

Storage: one private bucket, `workspace/<workspace_id>/...`, with the same membership policy. Files are read through short-lived signed URLs.

## Sync

- A Dexie `outbox` table records every change to a synced table (`table`, `id`, `op`, `at`). A sync worker in the panel pushes it in batches when online and signed in, and retries with backoff.
- Pull: on panel open and on workspace switch, fetch rows changed since the last `updated_at` per table. Realtime pushes test case and run changes while the panel is open.
- Before upload, values pass the existing redaction (`regression/redact.ts`, `shared/sanitize.ts`). Typed values that would be hidden or shortened are replaced by test data variable names with no value ([Typed values](./recorder-capture-and-replay.md)).
- Signing out keeps the local copy. Switching workspace swaps which rows are shown; it does not delete.

## Sign-in flow

1. The panel asks Supabase for the provider's sign-in address (`signInWithOAuth`, PKCE, redirect to `https://<extension-id>.chromiumapp.org/`).
2. Chrome opens it in its sign-in window (`chrome.identity.launchWebAuthFlow`).
3. The provider returns to Supabase, Supabase returns a code to the extension, and the extension exchanges it for a session (`exchangeCodeForSession`).
4. Email and password use `signInWithPassword` and `signUp`. A new account is confirmed with the 6-digit code from the email; a forgotten password is reset with a code too, so no link has to open inside the extension.

Setup: [Sign-in](./sign-in.md).

## Testing

- Local Supabase in Docker (`supabase start`) with the migrations in `supabase/migrations`.
- PGlite tests (`supabase/tests`) for the row-level security rules: a non-member reads nothing; a tester cannot approve; an author cannot approve their own case.
- Vitest for the sync engine against a fake client: offline queue, retry, tombstones, conflict.
- Playwright: sign in with email against local Supabase; two browser contexts for submit and approve. `pnpm test:e2e:backend` covers sign-in, workspaces and access ([Testing](./testing.md)).

## Costs and limits

The free plan is enough to build and try this. It pauses a project after a week without use, so a team in daily use needs the paid plan. Check current prices on supabase.com before deciding. Screenshots dominate storage; keep only failed-attempt screenshots (as the companion already does) and expire them with the run retention.

## Decided

1. **A recording is shared only as part of a test case.** It goes to the team when the tester submits the test case for review, never before. Practice and unfinished recordings stay on the computer. (2026-12-10)
2. **Creating a workspace** is done from the extension's account menu.
3. **Where the data lives**: Tokyo (ap-northeast-1), the current project. India (Mumbai) was considered on 2026-12-10 and dropped; moving later means a new Supabase project. The Admin Console only shows the region.

## What the migrations add

Run them in name order ([setup](./admin-console.md#set-up-the-database-and-functions)).

Phase 1: workspaces, members, invites, rules and the activity log; the extension's account menu switches workspace and joins invites; the [Admin Console](admin-console.md) manages members, rules, data and the log. Database rules are tested in PGlite, so `pnpm test` needs no Docker. Setting up migrations and functions is described in the [Admin Console guide](admin-console.md#set-up-the-database-and-functions).

Phase 2 (`supabase/migrations/20261211090000_test_case_review.sql`) adds:

- `test_cases` (one row per submitted test case, keyed by workspace and the extension's id) and `test_case_reviews` (every submit, approval, rejection, send back, withdrawal and delete). Nobody writes to them directly: `submit_test_case`, `review_test_case` (approve, reject, send back), `withdraw_test_case` and `delete_test_case` enforce the status order, the four-eyes rule, the reviewer roles and the workspace rules (approvals needed 0 to 2, self-approval, attach recordings). Every step is in the activity log.
- The private Storage bucket `workspace` with folder-per-workspace policies. A recording over 256 KB is uploaded there; a smaller one stays in the row.
- `test_cases` in the Realtime publication, so a reviewer sees a submitted test case while the panel is open.

In the extension, Submit while signed in with a workspace open shares the test case under the person's account; typed values that redaction would change become empty test data variables and free text passes the report redaction. Changes wait in a Dexie `outbox` and are sent in order with backoff; pulls fetch rows changed since the last `updated_at`. The Review tab names real authors and reviewers and shows approvals progress. The Admin Console Overview lists what is waiting for review. Tested in PGlite, including the extension's own store and sync engine running two "computers" against the migrations.

Phase 3 (`supabase/migrations/20261212090000_suites_and_runs.sql`) adds:

- `suites`, `manual_suites`, `manual_runs` and `regression_runs`. For a manual run, the database records the signed-in account as the tester.
- Who may change what: any member adds or changes a suite. Only the person who ran a run, an admin or the owner changes that run. Deletes are tombstones.
- `private.apply_retention()`, which makes the retention rules take effect:
  - `keep_run_days`: removes older runs.
  - `keep_recording_days`: removes older recordings of test cases that were not authorized.
  - `keep_log_days`: removes older activity log entries.
  - It also clears tombstones after 90 days.

To have retention run daily, turn on pg_cron (Database → Extensions) before running the migration. Otherwise the `purge-storage` Edge Function runs it.

SQL cannot delete Storage files. Deleted runs and recordings queue their files in `private.storage_trash`, and `purge-storage` removes them:

    supabase functions deploy purge-storage --no-verify-jwt
    supabase secrets set PURGE_SECRET=<long random string>
    # daily: POST https://<project-ref>.supabase.co/functions/v1/purge-storage with header x-purge-secret

In the extension:

- A suite created or changed while a workspace is open is shared with it. Its finished manual runs and regression runs follow.
- Failure screenshots go to `workspace/<id>/runs/<run>/`.
- Traces and videos stay on the computer, and saved login state stays in the companion.

The Admin Console has a Regression runs page that lists failures and opens their screenshots through five-minute signed links.

Phase 4 (`supabase/migrations/20261213090000_scans_and_shared_settings.sql`) adds:

- `scan_reports`: one summary row per shared scan. The full report is in the bucket at `workspace/<id>/scans/<scan>.json` and `.html`. Only the person who shared a scan, an admin or the owner changes it.
- `environments` and `page_labels`, shared per workspace. Any member adds, changes or removes one. A page label is stored in lower case, so "Checkout" and "checkout" are one label. An environment address cannot carry a user name or password.
- Retention also covers scans (`keep_run_days`), and their report files go to `private.storage_trash` for `purge-storage`.

In the extension:

- An environment or page added while a workspace is open is shared with the team; one removed is removed for everyone. Environments and pages added before joining, the theme, and the environment and page picked stay on the computer.
- A scan that finishes (or partly finishes) while a workspace is open is shared with its report. Failed and cancelled scans are not.
- A bug report exported from a recording whose test case was shared names the test case. When the Admin Console address is set (`WXT_ADMIN_URL`), it links to it.

The Admin Console has a Scans page that opens each HTML report in a sandboxed frame, and a test case page for the links in bug reports (`#/case/<workspace>/<test case>`).

Phase 5 (`supabase/migrations/20261214090000_team_metrics_and_ci.sql`) adds:

- `test_case_vitals`: after a shared submit, the extension sends the Web Vitals measured while recording. It sends only the page path (redacted, without the query), the metric, the value and the rating. Only the author sends them, at most 200 per test case, and each submit replaces the last.
- `team_metrics(workspace, days)`: the 75th percentile per page and metric, from test cases that are still shared.
- CI tokens. An owner or admin creates one (`create_ci_token`) and revokes it (`revoke_ci_token`). The token is shown once; the database keeps only its SHA-256 hash and the first 10 characters. A workspace has at most 20 active tokens. `ci_suites(token hash)` returns each suite with its enabled, approved test cases in order. Only the service role can call it.

Deploy the Edge Function. It reads the service-role key from its own environment:

    supabase functions deploy ci-suites --no-verify-jwt

A CI job calls it with the token:

    curl -H "Authorization: Bearer $BHRAMASTRA_CI_TOKEN" https://<project-ref>.supabase.co/functions/v1/ci-suites

Recordings stored as files come back as links that work for 10 minutes. The Admin Console has two new pages:

- Team metrics: the 75th percentile per page, over 7, 30 or 90 days.
- CI tokens: create, copy once and revoke tokens.

Test case drafts and revisions (`20261216090000` to `20261216110000`):

- `share_test_case_draft` and `save_test_case_draft` for the web editor, with a revision number that refuses stale saves.
- `edit_approved_test_case`, `submit_web_test_case` and a `published_snapshot` that keeps the approved version runnable while a new one is reviewed.
- `ci_suites` serves that snapshot. See [Test cases](./test-cases.md).
- A `tcm_enabled` workspace switch and `record_tcm_event` counters that no client uses yet.

Connectors (`supabase/migrations/20261217090000_connectors.sql`) adds:

- `connector_settings` and `jira_issue_links` (members read them), and in the private schema the Jira connection (tokens encrypted by the function, AES-GCM), OAuth states, MCP tokens (hash only) and MCP calls.
- Removing a member revokes their MCP tokens. Call history and issue links follow `keep_log_days`.
- The `jira`, `jira-callback` and `mcp` Edge Functions. Setup is in the [Admin Console guide](admin-console.md#connectors-optional), the design in [connectors-design.md](connectors-design.md).

Run queue push (`supabase/migrations/20261225090000_run_request_push.sql`) adds a trigger on `private.run_requests` that sends a Realtime broadcast (ids only) on the private topic `runs:<workspace>:<person>` when a run is queued or a running one is asked to stop, and two policies on `realtime.messages`: only that person, while a member, may hear the topic or track presence on it, and no client may broadcast on it. No table changes. **Apply this migration before merging the pull request that adds it**; until then the side panel falls back to asking every 30 seconds and nothing breaks. Tests: `supabase/tests/runRequestPush.test.ts` (PGlite with a small Realtime stub; the WebSocket join itself is checked by hand). Rollback: a later migration that drops the trigger, the two policies and `private.can_hear_runs`; the panel falls back by itself. See [Running tests from the Admin Console](./web-runs-design.md#how-the-panel-hears-about-a-request).

PDF checks (`supabase/migrations/20261224120000_pdf_checks.sql`) replaces `private.validate_case_for_submit` again, keeping every kind allowed so far and adding `pdf`. A PDF step must carry a `pdf` object whose `check.type` is `text`, `pageCount` or `fileName`, at most 4,000 characters of JSON. No table and no row-level security change. **Apply this migration before merging the pull request that adds PDF checks**; until then only "submit for review" of a case with a PDF check is refused ("Unsupported assertion kind: pdf."). Then run `pnpm functions:build` and redeploy `ci-suites`. Tests: `supabase/tests/pdfChecks.test.ts`. Rollback: hide the PDF check in the composer and add a later migration that drops the kind; do not edit this one.

Table checks (`supabase/migrations/20261224090000_table_checks.sql`) replaces `private.validate_case_for_submit` so a submitted test case may hold the `table` check kind. A table step must carry a `table` object with a known `check.type` and at most 20,000 characters of JSON. There is no new table and no change to row-level security. **Apply this migration before releasing the extension or the Admin Console that create table checks**, then run `pnpm functions:build` and redeploy `ci-suites` (only its kind list changes). Tests: `supabase/tests/tableChecks.test.ts`. The migration can stay if the release is rolled back. See [Table and grid checks](./recorder-capture-and-replay.md#table-and-grid-checks).

Storage path guard (`supabase/migrations/20270118090000_storage_path_guard.sql`) adds `private.is_workspace_file()`, the same check as `isWorkspaceFile` in `supabase/functions/_shared/storagePath.ts`, and four constraints with it. A path in one of these columns must name a file in its own workspace's folder, use only letters, digits, `.`, `_`, `-` and `/`, and have no empty, `.` or `..` segment:

- `test_cases.recording_path` (`test-cases/`)
- `reusable_blocks.recording_path` (`blocks/`)
- `scan_reports.report_path` and `report_html_path` (`scans/`)

The earlier checks compared only the start of the path, so `<A>/test-cases/../../<B>/...` passed, and `ci-suites` reached workspace B's files with the service role. The check is an allow-list because a URL parser drops tabs and line breaks before it resolves `..`. `ci-suites`, the MCP tools and Jira use the same check in `isWorkspaceFile`, so `ci-suites` now also treats such a path as no file.

The migration sets paths that already fail the check to null, including the one in `published_snapshot`, and moves their `updated_at` so computers pull the change. It keeps `created_by` and `updated_by`, and changes nothing else.

To deploy:

1. **Before applying**, run the read-only query in `supabase/forensics/20270118090000_storage_path_guard.sql` and keep its output: the migration clears the evidence. Treat any row it returns as a possible leak: check `ci_tokens.last_used_at` for that workspace and tell its owner.
2. **Apply this migration before merging the pull request that adds it.**
3. Redeploy `ci-suites`.

Tests: `supabase/tests/storagePathGuard.test.ts` and `supabase/tests/ciSuites.test.ts`. Rollback: a later migration that drops the constraints and the function. The cleared paths are not restored. See [the design](./plans/2026-12-27-storage-paths-and-sync-paging.md).
