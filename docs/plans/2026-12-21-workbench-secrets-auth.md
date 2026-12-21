# Secrets and auth types for the API Workbench

Size: L. Status: proposed. ADR-016 once approved.

## What already exists

- `packages/api-contracts/src/request.ts` has the `auth` union with secret-reference slots: `bearer {token}`,
  `api_key {location, name, value}`, `basic {username, password}`.
- `packages/api-core/src/auth.ts` `materializeAuth` rejects a filled slot (`auth_conflict`), refuses reserved headers,
  returns `missing_secret` with the name only, and never puts values in errors.
- `packages/api-core/src/runner.ts` checks the destination before it looks up a secret, and feeds each resolved value to
  the response redactor (`responseRedaction.ts`, including URI, form, JSON and Basic-base64 forms).
- Blocking today: `bridgeDefinitionSchema.auth` accepts only `none`; `savedRequestContentSchema` reuses it;
  `createBrowserExecuteDeps` passes `NO_SECRETS` (`src/apiWorkbench/executeBridge.ts`); `private.api_checked_content`
  refuses any auth but `none`; the Console always writes `auth: {type:'none'}`.
- `background.ts` already sets `chrome.storage.local` to `TRUSTED_CONTEXTS`.

## Problem

Testers type `Authorization: Bearer {{token}}` and paste the token into a variable every session. It crosses the
bridge in plain text and lives in the Console's memory; a saved request keeps it empty (ADR-015); a teammate cannot
tell which secret a shared request needs.

## Decisions

1. **Saved auth holds references only.** `{type:'bearer', values:{token:{secret:'token'}}}`, `api_key` (header or
   query, name up to 256) and `basic` (plain username, which may use `{{var}}`; secret password). A secret name matches
   `^[a-z][a-z0-9_]{0,39}$`, lower-case and short so a pasted token fails the pattern. The database repeats the pattern.
   The header/query credential rule and empty credential variables stay (ADR-015); only the error copy points to
   Authentication. Auth profiles on collections or environments (WB-EXT-01) come later as an additive `inherit` type.
2. **Values live in the extension**, per account, workspace, destination origin and name, in `chrome.storage.local`
   (`bhramastra:workbench:secrets`), written only by the worker, one write at a time (like `destinationApprovals.ts`).
   A secret can only be attached to a request to the origin it was set for. At most 500 items, a value is 1 to 8,192
   characters. Values are unencrypted in the Chrome profile, like the sign-in session.
3. **The value never crosses the bridge.** Execute carries references. After access checks, compile and destination
   approval, the bridge builds the runner with a resolver scoped to user, workspace and the destination origin. The
   bridge version stays 1; two new one-shot messages (`SECRET_STATUS`, `SECRET_SETUP`) return names and open the window.
   An extension that does not answer them is "incompatible" and only auth sends are refused.
4. **UI.** Console: an Authentication section (type, secret name, API-key location and name, Basic username), a badge
   "Set on this computer" or "Not set" for the destination, a Set secret button, a masked line in the preview. Extension:
   a window that shows the origin large, takes the value in a password field, saves it and approves the destination in
   the same step; a "Secrets on this computer" list with Remove on the Approved destinations page.
5. **Missing secret.** The Console stops before opening a port and names the key; the runner repeats the check
   (`missing_secret`). Nothing is sent.
6. **Database.** Migration `20261228090000_api_saved_request_auth.sql` replaces `private.api_checked_content` with
   `create or replace`: auth types none, bearer, api_key, basic; every secret slot exactly `{secret: name}` matching the
   pattern; no extra keys. No table or RLS change. Every role can save auth references.
7. **Activity log.** Only saves, as today. Setting or removing a secret is local and is not logged.

## Rejected

- Console session memory with the value sent each time: a Console script can read it.
- Supabase Vault shared per workspace now: every member's extension would need decrypted values; kept for R2.
- One value for several origins: staging and prod would clash; keying by origin gives environments for free.
- `{{secret:x}}` anywhere: much larger leak and redaction surface.
- Bridge version 2: forces a lockstep release.

## Security

A script injected into the Console can send authenticated requests, as the person, to addresses where they approved
the destination and set that secret. It cannot read a value, attach it to another origin or approve an origin. The
set-secret window shows the origin and says where the value goes. Privacy policy and `docs/store/permissions.md` change.

## Failure modes

Worker stops while the window is open: the pending entry is in session storage, so Save still works. Secret removed
after the check: `missing_secret`. Other account: values are keyed by user. Old extension: "Update the extension to send
requests with authentication". Token pasted as a name: refused by the pattern and by the database. Authorization header
plus Bearer: refused. Two set-secret requests: the second gets `busy`.

## Tests

Contracts (each type parses; literals, extra keys and bad names refused). Secret store (isolation by user, workspace
and origin; caps; malformed store is empty; `listSecrets` never holds a value). `executeBridge` with a canary secret
echoed by a fake transport: no posted message contains it or its encoded forms. Bridge handlers (sender checks, user
mismatch, busy, save and remove replies hold no value). Window and list components. Console connection mapping. Draft
conversions and the Send check. PGlite tests for what the migration accepts and refuses (the old "cannot hold
authentication" expectations in `apiSavedRequestRevisions.test.ts` change). Manual in Chrome with
`WXT_WORKBENCH_BRIDGE=1`: set, restart the worker mid-window, same name on two origins, remove then Send, echo endpoint
masking, other account, old extension.

## Rollout and rollback

Apply the migration, release the extension, then ship the Console slices. Rollback: hide the Authentication section
(keep the contracts so revisions with auth still open); optionally a migration restoring the old function body.

## Slices

1. Contracts: auth with secret references (the extension still resolves none, so it fails safely).
2. Migration and PGlite tests. Must be applied before the Console save slice merges.
3. Extension secret store and scoped resolver.
4. `executeBridge` wiring and canary tests.
5. Set-secret window, `secretPrompt`, status and setup handlers.
6. "Secrets on this computer" list and Remove.
7. Console connection: `secretStatus`, `openSecretSetup`.
8. Console: Bearer, API key, Basic in the Draft, conversions, `AuthSection`, preview.
9. Send stops and names a missing secret; response copy for the new codes.
10. Docs: ADR-016, LLD, requirements WB-ENV-03 wording, privacy policy, permissions.
