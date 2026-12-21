# 15 Shared history and kept response bodies

Size: M. Requirements: WB-RES-02 (download kept bodies), WB-RES-05 (history), NFR-PRIV-01, WB-ADM-02. Release: R1/R2.
Branch: `feature/workbench-history`. Storage for kept bodies needs plan 14's retention setting.

## What exists

- A **Recent** list of the person's own sends, kept locally; it stores the request snapshot that was sent (not the
  response body) and reopens it as an unsaved draft.
- Response preview is bounded; a truncated body is marked, but cannot be downloaded.

## Goal

- **Download** a response body when it was kept completely (up to the cap), from the response viewer.
- **History** stays local by default; a person may **share** a history entry with the workspace (explicit click, per
  entry), and the workspace policy decides whether bodies may be stored at all.

## Non-goals

Automatic sharing, full-text search of bodies, storing bodies by default.

## Design decisions

1. **Local first:** the extension keeps the last 50 sends' *metadata* and, if the person turns on "Keep response
   bodies on this computer", the bodies in IndexedDB with a total cap of 50 MB and a 7-day expiry. A body is never
   written to `chrome.storage.sync`.
2. **Download** uses the in-memory body of the current send up to the runner's cap (bytes, not the text preview, so
   binary survives). Over the cap the viewer says "Too large to keep. Showing the first X KB" and offers no download.
3. **Share to workspace:** an RPC writes a **history entry** (`api_history`: request snapshot content with the same
   safety check as saved requests, status, timings, runner, created_by, and **no body** unless
   `workspace_settings.api_retention_days > 0` **and** the sender ticks "Include the response body"; the body goes to
   Storage as an artifact with `expires_at`). The saved-request content check applies to the snapshot (secrets are
   names only). Redaction runs before upload; a canary test proves it.
4. **Console:** History drawer with tabs **Mine** and **Shared**; each shared entry shows who and when; open as
   draft, delete own entries, admins delete any.
5. **Never render HTML bodies** with scripts or on the Console origin (WB-RES-03): download only, and the viewer
   shows text.

## Slices

1. Extension local history store with caps and expiry (fake timers) and the "keep bodies" switch; tests in
   `src/apiWorkbench/`.
2. Download in the viewer with correct file name and content type; a safe default name; tests.
3. Migration `<timestamp>_api_history.sql` and RPCs; PGlite tests: RLS, retention gate, content check, role matrix.
4. Console History drawer, share dialog with plain-language privacy text, tests.
5. Docs and the privacy doc line (`docs/privacy-policy.md` needs a person to approve wording).

## Acceptance

- Given retention 0, then "Include the response body" is disabled with a reason.
- Given a shared entry whose request had a bearer secret, then only the secret name is stored.
- Given an expired artifact, then the entry stays and shows "Body expired".
