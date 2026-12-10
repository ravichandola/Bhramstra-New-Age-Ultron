# Supabase backend: plan

Bhramastra is local-first today: every recording, test case, suite, run and scan lives in IndexedDB (Dexie) or `chrome.storage` on one computer. That keeps it private and fast, but a team cannot use it together. A tester and a test engineer cannot review the same test case from two machines, and nobody else can see a regression run.

This plan adds Supabase as an optional team backend. The extension keeps working fully offline and without an account. Signing in adds sharing and review across machines.

## Decisions

| Question | Decision | Why |
| --- | --- | --- |
| Backend | Supabase: Auth, Postgres with row-level security, Storage, Realtime, Edge Functions | One service covers sign-in, data, files and live updates. No server of our own to run. |
| Sign-in | Supabase Auth: Google, Microsoft (Azure), GitHub, and email + password | Provider secrets stay in Supabase. The extension holds only the project URL and the public anon key. GitHub no longer needs the device-code flow. |
| Source of truth | Local Dexie stays the source of truth on each machine; Supabase is the shared copy | Recording writes many events per second and must work offline. Only finished work is shared. |
| What syncs | Finished, reviewable work: test cases, suites, manual runs, regression runs, scan reports, settings | These are what a team shares. |
| What never leaves the machine | Live capture queue, in-progress recording, LLM API keys, companion login state (cookies), secrets typed into fields | Credentials and half-captured data. |
| Without an account | Everything works as today | Nobody is forced to sign in. |
| Conflicts | Last write wins per row, except review status, which only the server changes | Review is the one place where two people act on the same item. |

## Module by module

| Module | Data today (where) | With Supabase | Phase |
| --- | --- | --- | --- |
| Sign-in | Provider tokens read once, profile in `chrome.storage` (`bhramastra:auth`) | Supabase session in `chrome.storage.local`, refreshed by supabase-js. Email + password added. | 0 |
| Record (Overview) | `sessions`, `actions`, `checkpoints`, `vitalsEvents` in Dexie; live queue in `chrome.storage` | No change while recording. A stopped recording is shared only as part of a test case. | none |
| Recording history | `sessionRuns` (last 25) | Stays local. A recording is shared only inside the test case submitted for review. | none |
| Review | `testCases` with `submittedBy` / `reviewer` as typed names, same browser | Synced. Author and reviewer are real accounts. Submit, approve, reject and send back run as server functions that enforce the four-eyes rule (reviewer is not the author) and the status order. The reviewer gets the case live through Realtime. | 2 |
| Export | Built from the local snapshot | No change. A bug report can carry a link to the shared test case. | 4 |
| Repository: automation suites | `suites` | Synced per workspace. `login` (how to sign in) syncs; `authProfile` login state stays in the companion. | 3 |
| Repository: regression runs | `regressionRuns`; screenshots, traces and videos on the companion's disk | Run summary and results synced. Failure screenshots uploaded to a private Storage bucket after the redaction already used for reports. Traces and videos stay local unless someone shares them. | 3 |
| Repository: manual suites and runs | `manualSuites`, `manualRuns` | Synced; a run records the signed-in tester instead of free text. | 3 |
| Scan | `scanRuns` (already sanitized) | Summary row in Postgres, the full report in Storage, shared by link inside the workspace. | 4 |
| Metrics | Web Vitals inside recordings | Read from shared test case recordings to compare across the team. No new upload. | 5 |
| AI tester | API key in `chrome.storage` (`agentLlmConfig`) | Never uploaded. A server-side key proxy is a separate decision. | none |
| Settings | Theme, environments, page labels in `chrome.storage` and `localStorage` | Environments and page labels sync per workspace (shared vocabulary). Theme stays per device. | 4 |
| Delete all data | Clears Dexie and local settings | Clears this computer only and says so. "Delete my account" removes the cloud data through an Edge Function. | 1 |
| Header menu | Account name, sign out | Plus a workspace switcher and Invite. | 1 |

## Data model (Postgres)

Every shared table carries `workspace_id`, `created_by`, `created_at`, `updated_at` and `deleted_at` (a tombstone, so deletes sync). Ids are the same ids the extension already makes, so a row matches its Dexie record.

| Table | Key columns | Notes |
| --- | --- | --- |
| `profiles` | `id` = `auth.users.id`, `display_name`, `avatar_url` | Filled by a trigger on sign-up. |
| `workspaces` | `id`, `name`, `owner_id` | A personal workspace is made on first sign-in. |
| `workspace_members` | `workspace_id`, `user_id`, `role` (owner, admin, reviewer, tester) | Only reviewers, admins and owners can authorize test cases. |
| `invites` | `workspace_id`, `email`, `role`, `token`, `expires_at` | Sent by an Edge Function. |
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
- Before upload, values pass the existing redaction (`regression/redact.ts`, `shared/sanitize.ts`). Typed values that look personal are replaced by test data variable names.
- Signing out keeps the local copy. Switching workspace swaps which rows are shown; it does not delete.

## Sign-in flow (phase 0, built)

1. The panel asks Supabase for the provider's sign-in address (`signInWithOAuth`, PKCE, redirect to `https://<extension-id>.chromiumapp.org/`).
2. Chrome opens it in its sign-in window (`chrome.identity.launchWebAuthFlow`).
3. The provider returns to Supabase, Supabase returns a code to the extension, and the extension exchanges it for a session (`exchangeCodeForSession`).
4. Email and password use `signInWithPassword` and `signUp`. A new account is confirmed with the 6-digit code from the email; a forgotten password is reset with a code too, so no link has to open inside the extension.

Setup: [Sign-in](./sign-in.md).

## Phases

| Phase | Scope | Done when |
| --- | --- | --- |
| 0 | Supabase project, Auth with four sign-in methods, the new sign-in screen | A person signs in with each method and stays signed in after Chrome restarts. |
| 1 | Profiles, workspaces, members, invites, account deletion, header workspace switcher | Two accounts share one workspace. |
| 2 | Test case sync and server-side review (built) | A tester submits on one machine and a reviewer approves on another within seconds. |
| 3 | Suites, manual runs, regression runs, failure screenshots (built) | A teammate opens a run and its screenshots. |
| 4 | Scan reports, shared environments and page labels (built) | A teammate sees a new environment, and the team's scans are in the Admin Console. |
| 5 | Team metrics, CI token to pull authorized suites (built) | The Admin Console shows Web Vitals per page; a CI job pulls the approved suites with a token. |

## Testing

- Local Supabase in Docker (`supabase start`) with the migrations in `supabase/migrations`.
- pgTAP tests for every row-level security policy: a non-member reads nothing; a tester cannot approve; an author cannot approve their own case.
- Vitest for the sync engine against a fake client: offline queue, retry, tombstones, conflict.
- Playwright: sign in with email against local Supabase; two browser contexts for submit and approve. Phase 0 and 1 are covered by `pnpm test:e2e:backend` (`e2e-backend/`, see [testing.md](testing.md)).

## Costs and limits

The free plan is enough to build and try this. It pauses a project after a week without use, so a team in daily use needs the paid plan. Check current prices on supabase.com before deciding. Screenshots dominate storage; keep only failed-attempt screenshots (as the companion already does) and expire them with the run retention.

## Decided

1. **A recording is shared only as part of a test case.** It goes to the team when the tester submits the test case for review, never before. Practice and unfinished recordings stay on the computer. (2026-12-10)
2. **Who can create a workspace** is set in the Admin Console (to be designed).
3. **Where the data lives**: Tokyo (ap-northeast-1), the current project. India (Mumbai) was considered on 2026-12-10 and dropped; moving later means a new Supabase project. The Admin Console only shows the region.

Phase 0 is live: sign-in with Google, Microsoft, GitHub, and email and password was confirmed working on 2026-12-10.

Phase 1 is live (2026-12-10): the migration in `supabase/migrations` adds workspaces, members, invites, rules and the activity log; the extension's account menu switches workspace and joins invites; the Admin Console (`admin/`, `pnpm admin:dev`) manages members, rules, data and the log. Two accounts sharing one workspace was confirmed. Invite emails (the `send-invites` Edge Function) and hosting the Admin Console are described in [admin-console.md](admin-console.md). Database rules are tested in PGlite (`supabase/tests`), so `pnpm test` needs no Docker.

Phase 2 is built, not yet run against Supabase (2026-12-11). To try it, paste `supabase/migrations/20261211090000_test_case_review.sql` into the Supabase SQL Editor after the phase 1 file. It adds:

- `test_cases` (one row per submitted test case, keyed by workspace and the extension's id) and `test_case_reviews` (every submit, approval, rejection, send back, withdrawal and delete). Nobody writes to them directly: `submit_test_case`, `review_test_case` (approve, reject, send back), `withdraw_test_case` and `delete_test_case` enforce the status order, the four-eyes rule, the reviewer roles and the workspace rules (approvals needed 0 to 2, self-approval, attach recordings). Every step is in the activity log.
- The private Storage bucket `workspace` with folder-per-workspace policies. A recording over 256 KB is uploaded there; a smaller one stays in the row.
- `test_cases` in the Realtime publication, so a reviewer sees a submitted test case while the panel is open.

In the extension, Submit while signed in with a workspace open shares the test case under the person's account; typed values that look personal become test data variables and the rest passes the report redaction. Changes wait in a Dexie `outbox` and are sent in order with backoff; pulls fetch rows changed since the last `updated_at`. The Review tab names real authors and reviewers and shows approvals progress. The Admin Console Overview lists what is waiting for review. Tested in PGlite, including the extension's own store and sync engine running two "computers" against the migrations.

Phase 3 is built, not yet run against Supabase (2026-12-12). Run `supabase/migrations/20261212090000_suites_and_runs.sql` in the SQL Editor after the phase 2 file. It adds:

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

Phase 4 is built, not yet run against Supabase (2026-12-13). Run `supabase/migrations/20261213090000_scans_and_shared_settings.sql` in the SQL Editor after the phase 3 file. It adds:

- `scan_reports`: one summary row per shared scan. The full report is in the bucket at `workspace/<id>/scans/<scan>.json` and `.html`. Only the person who shared a scan, an admin or the owner changes it.
- `environments` and `page_labels`, shared per workspace. Any member adds, changes or removes one. A page label is stored in lower case, so "Checkout" and "checkout" are one label. An environment address cannot carry a user name or password.
- Retention also covers scans (`keep_run_days`), and their report files go to `private.storage_trash` for `purge-storage`.

In the extension:

- An environment or page added while a workspace is open is shared with the team; one removed is removed for everyone. Environments and pages added before joining, the theme, and the environment and page picked stay on the computer.
- A scan that finishes (or partly finishes) while a workspace is open is shared with its report. Failed and cancelled scans are not.
- A bug report exported from a recording whose test case was shared names the test case. When the Admin Console address is set (`WXT_ADMIN_URL`), it links to it.

The Admin Console has a Scans page that opens each HTML report in a sandboxed frame, and a test case page for the links in bug reports (`#/case/<workspace>/<test case>`).

Phase 5 is built, not yet run against Supabase (2026-12-14). Run `supabase/migrations/20261214090000_team_metrics_and_ci.sql` in the SQL Editor after the phase 4 file. It adds:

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
