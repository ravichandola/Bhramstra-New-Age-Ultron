# 04 Tabs and drafts that survive a reload

Size: M. Requirement: WB-REQ-05. Release: R1. Branch: `feature/workbench-tabs`.

## What exists

- `WorkbenchPage.tsx` and `SavedWorkbench.tsx` hold one open request. "Drafts live in the page": a reload loses them.
- `useRequestDocument.ts`, `draftRequest.ts`, `draftContent.ts`, `variableProfiles.ts` (profiles are kept in this
  browser per workspace, so there is a pattern for local storage keyed by workspace).
- Revisions, conflict handling (`SaveConflictNote.tsx`) and Save/Save as already work for one request.

## Goal

Several requests open in tabs; each tab keeps its unsaved edits, its last response summary and its place in the saved
tree; a reload or a crash brings them back.

## Non-goals

Syncing tabs between computers, collaborative editing, keeping response bodies.

## Design decisions

1. **State shape** (new, `web/src/application/workbenchTabs.ts`, pure and unit-tested): `{ tabs: Tab[]; activeId }`,
   `Tab = { id; requestId?: string; baseRevision?: number; draft: RequestDraft; dirty: boolean; title }`. A tab
   without `requestId` is a new unsaved request.
2. **Storage:** IndexedDB through Dexie? The Console has no Dexie. Use `localStorage` for tab metadata and
   `indexedDB` only if a draft exceeds 256 KiB. Key: `bhramastra:workbench:tabs:<userId>:<workspaceId>`. Write
   debounced (500 ms) and on `visibilitychange`. Never store secret values (the draft has names only), never store
   response bodies.
3. **Conflicts on restore:** if a tab's `baseRevision` is older than the head, mark the tab "changed by someone
   else" and reuse the existing conflict note on the next Save; do not auto-merge.
4. **Limits:** 20 tabs; opening more asks to close one. A closed dirty tab asks to discard.
5. **Keyboard:** Ctrl/Cmd+T new, Ctrl/Cmd+W close, Ctrl+Tab and Ctrl+Shift+Tab switch, arrow keys inside the tab list;
   tab list is a real `role="tablist"`. Add these to `CommandPalette.tsx`.
6. Opening a saved request from the panel opens (or focuses) its tab instead of replacing the editor.

## Slices

1. Reducer and storage helpers with tests: open, focus existing, close, dirty flag, limit, restore with a deleted
   request, restore with a newer head, corrupted storage (must not crash; start clean).
2. Hook `useWorkbenchTabs` that replaces the single-document state in `SavedWorkbench.tsx`; keep Send/Save logic
   per tab. Existing tests must pass unchanged where they test one request.
3. Tab bar component in `web/src/features/api-workbench/` using `@bhramastra/ui`; overflow menu for many tabs.
4. Persistence wiring and "Restored your unsaved work" notice.
5. Docs.

## Acceptance

- Given two tabs with unsaved edits, when the page reloads, then both come back with edits and the active tab.
- Given a tab whose request was deleted by someone else, when restored, then it opens as an unsaved copy with a note.
- Given a draft holding a variable named `token`, then no secret value is in storage (it never had one; canary).
