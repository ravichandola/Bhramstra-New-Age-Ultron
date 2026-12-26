# Storage paths inside the workspace, and sync pull paging: design

Size: L · Author: Claude, for Ravi · Status: approved

Two fixes from the repository audit of 2026-12-27. They ship as two pull requests: `fix/storage-path-guard` (bug 1)
and `fix/sync-pull-paging` (bug 2).

## Problem

**Bug 1.** A member of workspace A can save a file path that points into workspace B, such as
`<A>/test-cases/../../<B>/test-cases/x.json`. There are three ways to do it:

- `submit_test_case` and `share_test_case_draft` check only the start of the path, with `like`.
- `reusable_blocks` rows are upserted directly, with a `like` check.
- `scan_reports` rows are upserted the same way.

`ci_suites` returns the path. `_shared/ciSuites.ts` passes it to the service-role `file` and `signedUrl`, and URL
normalisation turns it into `/workspace/<B>/...`. Anyone holding a CI token for A can then read B's recordings.

**Bug 2.** `pull()` in `src/backend/sync.ts` pages by `updated_at >= from`, 500 rows a page. When more than 500 rows
share one `updated_at`, the cursor never moves and every later pull fetches the same 500 rows. One UPDATE that touches
many rows does this, such as the retention clear of unapproved recordings. More than 500 rows inside the 5 second
overlap window do it too. The other rows never reach that computer.

## Goals and non-goals

- Goal: the database refuses a path in any of these columns that is outside `<own workspace>/<folder>/`, that uses a
  character other than letters, digits, `.`, `_`, `-` and `/`, or that has an empty, `.` or `..` segment. It is an
  allow-list: a URL parser drops tabs and line breaks before it resolves `..`, so `.<tab>.` would pass a list of
  refused characters (found in the security review):
  - `test_cases.recording_path`
  - `reusable_blocks.recording_path`
  - `scan_reports.report_path`
  - `scan_reports.report_html_path`
- Goal: the migration clears rows that already hold such a path, and rewrites nothing else.
- Goal: `ci-suites` never reads, or signs a link for, a path that fails `isWorkspaceFile`, even one already stored.
- Goal: one pull fetches every changed row, however many share one `updated_at`.
- Non-goal: the other audit findings (the background binding race, the realtime pull herd).
- Non-goal: `reloadShared` finding its row among 1000 changes. That is a follow-up that fetches by id.
- Non-goal: re-creating the two submit functions for a friendlier message. A valid client never sends a bad path.

## Constraints and assumptions

- Storage reads with a user token are already safe, because storage RLS checks the normalised name. Only
  service-role readers matter:
  - `ci-suites`: vulnerable.
  - MCP and Jira: already use `isWorkspaceFile`.
  - purge-storage: `remove()` sends names in a JSON body, so a literal `..` matches no object.
- Every client path builder replaces unsafe characters with `_` (`testCaseSync.ts`, `blockSync.ts`,
  `settingsSync.ts`). Assumption: a row that fails the new check was tampered with.
- `published_snapshot.recording_path` is always copied from the column by `build_published_snapshot`.
- The worker can stop between pages. The cursor is saved after each page and keeps its format.
- Assumption: the Supabase CLI runs a migration file in one transaction, so disabling and re-enabling the triggers
  in it is atomic.

## Approach

### Bug 1a: migration `20270118090000_storage_path_guard.sql`

1. Lock `test_cases`, `reusable_blocks` and `scan_reports` in access exclusive mode, so no bad row arrives between
   the clean-up and the constraints. Adding a CHECK takes this lock anyway, so there is no upgrade half way through.
2. Create `private.is_workspace_file(p_path, p_workspace, p_folder)`, which mirrors `isWorkspaceFile`. It uses
   `left()` instead of `like`, so `_` and `%` are not wildcards. Revoke it from public and grant it to
   `authenticated` and `service_role`: a CHECK runs as the user doing the write, and blocks and scans are upserted
   by `authenticated`.
3. Clear the bad rows:
   - Turn off these triggers while clearing, so `keep_published` does not put the path back, the foreign path is
     not queued in `storage_trash`, no "changed" entry is logged, and `updated_by` (who wrote the path) is kept:
     - `test_cases_published` and `test_cases_trash`
     - `reusable_blocks_write`, `reusable_blocks_trash` and `reusable_blocks_log`
     - `scan_reports_write`, `scan_reports_trash` and `scan_reports_log`
   - `test_cases_touch` stays on; the block and scan updates set `updated_at` themselves. Either way computers pull
     the change.
   - Set each failing path to null, including `published_snapshot.recording_path`.
   - Turn the triggers back on.
4. Add four ordinary, validated constraints, each of the form
   `check (col is null or private.is_workspace_file(col, workspace_id, '<folder>'))`. The old `like` checks stay.

`NOT VALID` was rejected. Postgres still checks a `NOT VALID` constraint on every update of an old row, and
`apply_retention` updates `scan_reports` and `test_cases` rows without changing their paths. So one tampered row would
make retention fail for every workspace.

### Bug 1b: `ci-suites`

- `storagePath.ts`: the folder can also be `'test-cases'` or `'blocks'`.
- `ciSuites.ts`: right after the RPC, a case path that fails `isWorkspaceFile(..., 'test-cases')` becomes null. In
  `inlineBlocks`, a block path that fails `isWorkspaceFile(..., 'blocks')` is treated as null.
- A bad path counts as "no file", not "file could not be read", because trying again cannot fix it:
  - A block with no recording becomes the existing failing step.
  - A case that uses blocks is expanded without its own recording.
  - A case without blocks gets `recordingUrl: null`.

### Bug 2: keyset paging on `(updated_at, id)`

- `SyncClient.changes(table, ws, since, limit, afterId?)`:
  - With no `afterId`: `updated_at >= since`, as today.
  - With `afterId`: rows where `updated_at > since`, or `updated_at = since and id > afterId`.
  - Always ordered by `updated_at, id`.
- `syncClient.ts`:
  - Builds the filter with `quoteFilterValue` and `afterKeyFilter`: values in double quotes, with `"` and `\`
    escaped by a backslash.
  - Sends it with `.or(...)`.
  - The server's own collation orders and compares the ids.
- `pull()`:
  - The first page is unchanged (5 second overlap, four arguments).
  - Each later page passes the last row's `updated_at` exactly as the server sent it, plus its id.
  - It stops at a short page, or when the key did not move (a server that ignores `afterId` cannot loop).
  - The saved cursor keeps its shape.
- `supabase/tests/pgliteClient.ts`:
  - Uses the same keyset in SQL.
  - Returns `updated_at` with its microseconds, as PostgREST does.
- No new index: every synced table has `(workspace_id, updated_at)`.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `NOT VALID` constraints without clearing bad rows | Retention would fail for every workspace, and the row could not be deleted. |
| Re-create both submit functions with the stronger check | Two long functions for a message only an attacker sees. The table constraint also covers blocks and scans. |
| Only the check in `ci-suites` | Bad data stays for any later service-role reader. The database should be the guard. |
| Two plain requests (`eq`, then `gt`) per page | Two round trips, and harder to test than a pure filter string. |
| A `sync_changes()` database function | A migration and dynamic SQL across 10 tables for something PostgREST already does. |

## Data and interfaces

- New `private.is_workspace_file(text, uuid, text) returns boolean`.
- Four new constraints. No new columns and no RLS change. Old rows: only invalid paths become null.
- `SyncClient.changes` gains an optional fifth argument. Existing callers keep working.
- `ci-suites` keeps its response shape.

## Failure modes

- A tampered write gets `23514`, which the sync client already treats as refused: the entry is dropped and
  `onRejected` runs.
- A CI token that reaches a stored bad path gets `recordingUrl: null` or the failing block step. No foreign file is
  read.
- A worker restart in the middle of a pull resumes from the saved cursor minus 5 seconds and pages through the rest.
- Concurrent writes during the migration wait for the table lock (small tables, well under a second).

## Security and privacy

- Members can write paths only into their own workspace folder.
- Cross-workspace reads through `ci-suites` are closed twice: by the constraint and by the handler.
- No new permissions or secrets.
- If the read-only forensic query in the pull request finds rows, treat it as a possible leak through CI tokens.

## Testing

- Unit:
  - `isWorkspaceFile` and the SQL function agree on one table of paths.
  - `ciSuites` traversal cases: a case path, a block path, and a case using blocks.
  - `sync` keyset paging with 600 tied rows, the call shape, the repeat guard, and resuming after a failure.
  - `syncClient` quoting and query calls.
- Database (PGlite):
  - Cross-workspace refusals for blocks, scans and both submit functions.
  - Normal flows still pass: submit, approve, `ci_suites`, retention, delete.
  - Legacy rows are cleaned: the constraints are validated and the triggers are back on.
  - 600 rows written in one statement reach a second computer in one pull.
- E2E: not needed, as nothing in the interface changes.

## Rollout and rollback

1. Run the read-only query in `supabase/forensics/20270118090000_storage_path_guard.sql` on production and save its
   output before applying. The migration clears the evidence.
2. Apply `20270118090000_storage_path_guard.sql` before merging `fix/storage-path-guard`.
3. Redeploy `ci-suites` (`supabase functions deploy ci-suites --no-verify-jwt`). The handler check does not depend on
   the migration.
4. The sync fix needs no server change and ships with the next extension release.

Rollback:

- Database: forward-only. A later migration drops the constraints and the function. The cleared paths were invalid
  and are not restored.
- Extension: revert the release.
