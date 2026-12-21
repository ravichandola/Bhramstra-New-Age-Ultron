# 06 Session export (C5)

Size: M. Release: P2. Branch: `feature/platform-session-export`. Security review required (cookies and tokens).
First consumers: companion suites without a login script, and a Workbench auth profile of kind `browser_session`
(Workbench WB-EXT-01, plan 07).

## What exists

- Saved logins for companion suites only: `server/scan/suite/auth.ts` (`AuthStore`, `LoginOnceManager`, `PROFILE_RE`),
  folder `0700`, file `0600`.
- The extension can read cookies (`chrome.cookies`) if the permission is present: check `wxt.config.ts`.

## Goal

Turn a signed-in tab into a **Playwright storage state** held by the companion under a profile name, so a suite or a
Workbench request can run as that person without a login script.

## Non-goals

Syncing sessions between people or computers, storing sessions in Supabase, refreshing expired sessions
automatically, exporting from sites the person has not opened.

## Design (platform document §8)

1. **What is exported:** cookies for the tab's site (`chrome.cookies.getAll` for the origin and parent domains the
   page can send to) and storage (CDP `DOMStorage` and `Storage` through the broker, plan 02: `localStorage`,
   `sessionStorage`, IndexedDB names are listed but IndexedDB content is out of scope for the first version).
2. **Preview and confirm:** a dialog in the extension shows the site, the **number** of cookies, the storage keys
   (names only) and the profile name; the person must confirm. Cancel exports nothing.
3. **Transport:** to the companion over the existing native messaging channel, saved by `AuthStore` under the profile
   name (validated with `PROFILE_RE`; folder `0700`, file `0600`). **Never** written to `chrome.storage`, never sent to
   Supabase, never logged.
4. **Workbench:** an auth profile of kind `browser_session` names the companion profile; the companion runner (Workbench
   plan 08) resolves it to a `Cookie` header for the destination and never returns it to the Console.
5. **Lifetime:** each profile shows exported-at time and the earliest cookie expiry; a delete action in the extension
   and companion. Warn that it is a copy of a live login.
6. **Permissions:** if `cookies` or host permissions would have to grow, **stop and ask a person**; prefer
   `chrome.debugger` `Network.getCookies` through the broker for the tab being exported (it needs no new permission).

## Slices

1. Companion: profile store write path for storage states with validation, size cap (1 MB), tests (Node environment).
2. Extension: collect cookies and storage from a tab (fake chrome APIs in tests), build the state, confirm dialog.
3. Native-message route and error handling (companion missing, name invalid, name taken: ask to overwrite).
4. Use in one suite: a suite whose login uses the exported profile runs signed in on the fixture site.
5. Workbench hook: `browser_session` resolution in the companion runner (small, behind the Workbench plan 07).
6. Docs: `docs/companion.md`, `docs/privacy-policy.md` line (a person approves wording).

## Tests

- The storage state loads in Playwright and the fixture shows the user signed in.
- Canary: nothing is written to `chrome.storage` or sent to Supabase (assert on the fakes and on the network layer).
- The profile name follows `PROFILE_RE`; path traversal names are refused.

## Done when

A suite runs signed in with an exported session and no login script, and the canary tests pass.
