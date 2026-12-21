# 11 Suites, data rows and approval

Size: L. Requirements: WB-RUN-01, 02, WB-EXT-05. Release: R2. Branch: `feature/workbench-suites`.
Needs plan 10 (assertions) and plan 05 (environments).

## What exists

- Single requests, revisions and environments (after plan 05). No suite, step or data file concept; LLD §11 lists
  `api_suites` and `api_suite_revisions`.

## Goal

A **suite** is an ordered list of request revisions with their assertions and extractions, plus an optional data
file (CSV or JSON) that runs it once per row. A **reviewer approves** a suite revision before CI or a schedule may
run it; approval pins the revision.

## Non-goals

Executing suites (plan 12), CI packaging (plan 13), branching or loops inside a suite, sub-suites.

## Design decisions

1. **Tables** (`<timestamp>_api_suites.sql`): `api_suites (workspace_id, id, name, approved_revision, head_revision,
   deleted_at)` and immutable `api_suite_revisions (workspace_id, suite_id, revision, steps jsonb, data jsonb null,
   approved_by, approved_at, content_hash)`. A step is `{ requestId, requestRevision, environmentOverride?,
   authProfile?, onFail: 'stop'|'continue', extract overrides? }`. Steps **pin revisions**, not heads (ADR-010).
2. **Data rows** are stored in the revision (cap 1 MB, 1,000 rows, columns become variables `{{data.col}}`) or are a
   reference to a file kept only in the Git pack (plan 13). Secret-looking columns (header names matching the
   credential rule) are refused with a message; use secret references.
3. **Approval:** RPC `api_suite_approve(suite, revision)` needs `suite.approve` (plan 06 matrix: reviewer, admin,
   owner), and **the approver cannot be the author of that revision** (configurable off for one-person workspaces by
   an admin setting). Editing creates a new revision which is **not** approved; `approved_revision` still points at
   the old one so CI keeps running the approved version.
4. **Per-step auth profile** (WB-EXT-05): `authProfile` names a profile of the environment (plan 07).
5. **UI:** a Suites page next to Saved requests: step list with drag reorder (keyboard accessible), add step from the
   saved tree, data file upload with preview and column mapping, revision history, a banner "Approved revision 4,
   you are editing revision 6", Approve button for reviewers.
6. Validation shared between UI and RPC: a suite step with a deleted request is flagged, not silently dropped.

## Slices

1. Contracts for `SuiteDefinition`, `Step`, `DataSet` with tests.
2. Migration + PGlite tests: roles, immutability, approval rules (self-approval refused), pinned revisions, size
   limits, flag off.
3. Pure functions in `api-core`: `expandDataRows(suite)` (cartesian rules: one run per row), variable naming, row
   validation, with CSV parsing that handles quotes, BOM and CRLF.
4. Repository + hooks in `web/` (layer rules).
5. UI and tests.
6. Docs and ADR "approval pins a revision" is already ADR-010: link, do not repeat.

## Acceptance

- Given a suite approved at revision 4, when an author saves revision 5, then the approved revision stays 4.
- Given the author tries to approve their own revision, then it is refused with a clear message.
- Given a CSV with a column named `password`, then upload is refused with the secret-reference hint.
