# 06 Roles and the activity log

Size: M. Requirements: WB-ACC-02, WB-ACC-03. Release: R1. Branch: `feature/workbench-roles-activity`.

## What exists

- `private.require_api_workbench(...)` checks the workspace switch and a role list; saved-request RPCs allow every
  role ("every role can change it").
- The workspace roles and the Activity page (`docs/admin-console.md`, `web/src/features/activity`), and the existing
  activity log table and writer used by other features.
- The saved-requests design says no activity entries are written yet.

## Goal

Roles follow WB-ACC-02: **tester** create and run, **reviewer** also approve suites (plan 11), **admin and owner** also
settings, hosts and secret references. Every change to a shared Workbench asset is written to the activity log, with
no request content in the entry.

## Non-goals

New roles, per-collection permissions, read-only guests (an open question; ask the product owner before adding).

## Design decisions

1. **Role matrix first, as a table in code:** `private.api_role_allows(role, action)` where `action` is one of
   `request.write`, `request.run`, `environment.write`, `environment.hosts`, `suite.write`, `suite.approve`,
   `settings.write`, `secret_ref.write`. RPCs call it instead of listing roles inline, so later plans only add actions.
   The same matrix is exported as a TypeScript constant in `packages/api-contracts` (a test fails if the SQL list and
   the TS list differ; parse the migration text or use a PGlite call).
2. **Activity entries:** event names `workbench.request.created|updated|deleted|moved`, `workbench.collection.*`,
   `workbench.environment.*`, `workbench.settings.updated`. Payload is **ids, names, revision numbers and a changed
   field list**, never URL, headers, bodies, variables or secret names' values. Writing is inside the same
   transaction as the change.
3. **Console:** Activity page labels and filters for the new events; a request's History drawer shows "who and when"
   (already in revisions) and links to the activity entry.
4. **Console hides what a role cannot do** (disabled buttons with a reason in a tooltip), but the database is the
   protection ([Feature access](../../feature-access.md)).

## Slices

1. Matrix function and TS mirror with a drift test.
2. Migration: replace the saved-request and environment RPC role checks with the matrix; add activity writes; PGlite
   tests per role and action, including "a tester cannot change allowed hosts" and "payload has no content".
3. Console: activity labels, disabled states, tests.
4. Docs: a roles table in `docs/Workbench/README.md`.

## Acceptance

- Given a tester, when they try to change allowed hosts through the API, then the RPC returns a permission error.
- Given any change, then exactly one activity entry exists with ids only (a canary URL inside the request must not
  appear in the entry).
