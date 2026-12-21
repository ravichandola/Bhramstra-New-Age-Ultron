# Saved requests for the API Workbench

Size L (new tables, row-level security, RPCs). Decided 2026-12-21. Context: [API Workbench](../Workbench/README.md),
builds on [Console Send](./2026-12-21-workbench-console-send.md).

## Problem

A member can draft a request in the Console and send it, but the draft lives only in the page. It is lost on leaving,
cannot be shared with the team, and nothing has a stable version that later runs or suites could point at. This
covers WB-REQ-01 (folders), WB-REQ-03 (immutable revisions, ADR-010), WB-REQ-04 (optimistic lock) and WB-ACC-01 to 03.

## Goals and non-goals

- Save the open draft into a collection or folder; reopen, rename, duplicate, move and delete it (delete asks first).
- Every content save creates an immutable revision with a SHA-256 hash computed by the server. Saving identical
  content creates no revision.
- A stale save returns `conflict` with the newer head and what differs. Nothing is overwritten silently.
- Show a request's revisions and restore one. Restoring loads it into the editor as unsaved changes.
- Every RPC refuses non-members, signed-out callers and workspaces where `api_workbench` is off, and every change is
  written to `activity_log` with the new kind `workbench`.
- Send keeps working on whatever draft is open, saved or not.
- Not in this change: secrets and auth other than `none`, environments, imports, other runners, suites, run history,
  sharing outside the workspace, manual ordering, moving folders, tabs, drafts that survive a reload, restoring
  deleted items, pruning revisions.

## Decisions

1. **Content format 1** (`packages/api-contracts/src/savedRequest.ts`): `{ format: 1, definition, variables }`.
   The definition is the bridge definition without `id` and `revision`, so the hash means "this content" and a reader
   rebuilds a `RequestDefinition` from the request id and revision. Auth is only `none`; bodies are none, raw or
   urlencoded. Variables are the request's own defaults and feed the same `local` scope Send uses.
2. **Credential rule (decided by the owner).** The Console refuses to save a header or query value under a
   credential-looking name unless the value is a template reference (`{{token}}`, `Bearer {{token}}`), and saves
   credential-named variables with an empty value. The database accepts only `auth: none`. The shared rule is
   `isCredentialName` in `packages/api-core`.
3. **Every role may create, edit, rename, move, duplicate and delete (decided by the owner).** Delete is soft and logged.
4. **Limit of 256 KiB for saved content (decided by the owner)**, measured in the Console; the database allows 288 KiB.
5. **Database.** Three private tables (`api_collections`, `api_requests`, `api_request_revisions`), no table grants,
   composite foreign keys so nothing can point into another workspace, an update trigger that makes revisions
   immutable (except `created_by` becoming null on account deletion), and `security definer` RPCs that each start
   with `private.workbench_member`, a wrapper of `private.require_api_workbench` for all four roles. Content is checked by
   `private.api_checked_content`. The hash is `sha256` of the jsonb text.
6. **Conflicts are data, not exceptions.** `api_save_request` returns `saved`, `unchanged` or `conflict` (with the head
   content), because `friendlyRpcError` turns `40001` into a generic message and the diff needs the head.
7. **Limits:** name 200 characters; folder depth 6; 500 folders and 2,000 requests per workspace; 100 variables.
8. **Console.** Domain types and tree helpers, a `SavedRequestRepository` port, a Supabase adapter, and in
   `features/api-workbench` a controlled `RequestEditor`, a `useRequestDocument` hook (dirty state, save, conflicts,
   leave guard), a tree panel and drawers for saving and revisions. The panel is nested lists with disclosure
   buttons, not `role="tree"`.

## Alternatives rejected

- Public tables with RLS and direct writes: the atomic "revision plus head" step, the lock, the hash and the gate would
  be split across policies and triggers.
- A conflict raised as an exception: it loses the head content.
- Variables as collection or environment variables: needs an environment editor, which is out of scope.
- Requests at the workspace root: adds an "Unfiled" case everywhere. The first save creates a collection.
- Hard delete: revisions must stay addressable for audit and future runs.

## Failure modes

| Case | The person sees |
| --- | --- |
| Migration not applied | The panel shows a load error; drafting and Send still work |
| Network drop while saving | An error; the draft and "Unsaved changes" stay |
| Someone saved first | A note with who, when and what changed; load theirs, save mine as a new revision, or save a copy |
| Same content saved again | "No changes to save"; no revision |
| Deleted by someone else | A message; the draft stays open as unsaved; Save as is offered |
| Workbench turned off | The existing "disabled" message |
| Unreadable stored content | Opens read-only with a note |
| Account deleted | Revisions keep the author's name; the author id becomes null |

## Security and privacy

Only workspace members with `api_workbench` on, through the RPCs; the tables are granted to nobody. No secret values in
revisions (ADR-009, WB-ENV-02), by the credential rule above; a secret typed into a body or under a harmless name
cannot be detected, so the page says that variable values are shared with workspace members. Saved definitions and
non-credential variable values now go to Supabase, so `docs/privacy-policy.md` changes. Responses are never stored.

## Testing

Unit tests per slice (contract, credential rule, tree and diff helpers, draft conversion, repository, document hook,
panel). Database tests in PGlite (`supabase/tests/apiSavedRequests.test.ts`): the gate, all four roles, denied direct
access, immutable revisions, two writers with one expected revision, hash stability, limits, cross-workspace ids, soft
delete of a folder subtree, activity rows, account deletion. A Console round trip in `webContract.test.ts`. No E2E.
Manual on the hosted project after the migration: save as a tester, open as a reviewer, resolve a conflict, check the
Activity log, turn the Workbench off.

## Rollout and rollback

The owner applies `20261227090000_api_saved_requests.sql` to the hosted project before merging; the PR says so. An old
Console ignores the new RPCs; a new Console without the migration shows the panel's load error. `api_workbench` gates
everything. Rollback: revert the Console and, if needed, turn the Workbench off; data stays. A full database rollback
is SQL kept in the PR description.

## Slices

1. Saved request format in the shared contracts
2. Database tables and folders for saved requests
3. Save requests as immutable revisions
4. Console repository for saved requests
5. Turn drafts into saved content
6. Save and reopen requests
7. Rename, duplicate, move and delete saved requests
8. Revision history and restore
9. Resolve save conflicts
10. Document saved requests
