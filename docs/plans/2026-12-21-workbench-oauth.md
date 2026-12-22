# OAuth 2.0 for the API Workbench

Size: L. Status: approved, built (ADR-017). Requirement: WB-EXE-05.

## What already exists

- `packages/api-contracts/src/request.ts` `auth` union (`none`, `bearer`, `api_key`, `basic`) and `bridgeAuthSchema` in
  `workbenchBridge.ts`. Secret slots are names only (`SECRET_NAME_PATTERN`).
- `packages/api-core/src/auth.ts` `materializeAuth`, `runner.ts` and `responseRedaction.ts` (every resolved secret is
  redacted from responses).
- The extension secret store keyed by user, workspace, destination origin and name; `SECRET_STATUS` and `SECRET_SETUP`
  one-shot messages; the bridge stays at version 1 (ADR-016, `docs/plans/2026-12-21-workbench-secrets-auth.md`).
- `private.api_auth_ok` in `supabase/migrations/20261228090000_api_saved_request_auth.sql` accepts only the known types.
- The `identity` permission is already in `wxt.config.ts`; sign-in uses `chrome.identity.launchWebAuthFlow`
  (`src/auth/providers.ts`). No new permission is needed.
- Importers: the OpenAPI importer turns an OAuth2 scheme into a Bearer slot with a warning (`openapi.ts`). The Postman
  importer sends `oauth2` to "needs manual setup" and imports `none`.
- Not there yet: any Keycloak setup, a realm file, or a token endpoint in `packages/api-testing/src/fixtureServer.ts`.

## Problem

Testers whose API uses OAuth 2.0 get a token outside Workbench (Postman, curl, a script), paste it into a Bearer secret,
and repeat that when it expires.

## Goals and non-goals

- **Client credentials:** a request gets its token on its own at Send, keeps it and renews it before it expires.
- **Authorization code with PKCE:** Get token opens a sign-in window; after that Send uses and refreshes the token.
- A saved request holds settings that are not secret, plus the client secret's name. Tokens and the client secret never
  reach the Console, Supabase or the activity log.
- OAuth 2 schemes from OpenAPI and Postman import as OAuth 2.0 with URLs and scopes filled in.
- Non-goals (R1): password grant (see decision 1), implicit, device code, OpenID Connect discovery, `private_key_jwt`,
  mTLS client authentication, token revocation, auth inherited from collections (WB-EXT-01), DPoP.

## Decisions

1. **Grants first:** client credentials, then authorization code with PKCE. Password grant is left out of R1 (RFC 9700
   forbids it, OAuth 2.1 removes it, and it would store a user's password in the extension). It is about 80 lines to
   add later.
2. **The token request runs in the extension worker**, never in the Console. Protocol code is pure and lives in
   `packages/api-core/src/oauth.ts` with `fetch` injected.
   - The token endpoint's origin must be in the person's destination approvals, checked before every token call. It is
     approved by setting the client secret (`SECRET_SETUP` with the token URL origin) or by pressing Continue in the
     OAuth window. At Send an unapproved token origin gives `config_error oauth_not_approved` and nothing is sent.
   - `oauthEndpointsOk()` checks token and authorization URLs: https (http only on loopback), no username or password,
     no fragment, no query key that `isCredentialName` flags. It runs in compile, in the bridge and before the fetch.
   - The token call is a `POST` with `application/x-www-form-urlencoded`, `redirect: 'manual'` (a redirect is an error),
     `credentials: 'omit'`, `cache: 'no-store'`, a 15 s timeout and a 64 KB cap on the response.
   - Client authentication: `basic` (default, RFC 6749 §2.3.1) or `body`. A public PKCE client sends only `client_id`.
   - The client secret is resolved for the token origin only (the ADR-016 rule).
3. **A saved OAuth request** stores a strict object under `auth`: `type: 'oauth2'` and `values` with `grant`
   (`client_credentials` or `authorization_code`), `tokenUrl`, `authUrl` (empty for client credentials), `clientId`,
   `clientSecret` (a secret slot, or null for a public PKCE client), `scopes`, `audience`, `clientAuth`. `{{var}}` works in
   the URLs, client id, scopes and audience, so variable profiles work as for the request URL.
   - New migration `20261229090000_api_saved_request_oauth.sql` replaces `private.api_auth_ok` (`create or replace`)
     with an `oauth2` branch: exact key set, allowed grants, lengths, `authUrl` required for authorization code,
     `clientSecret` required for client credentials, and a backstop refusing `client_secret=`, `password=`,
     `access_token=` or `refresh_token=` in the URLs. No table or row-level-security change.
4. **Tokens live in the extension** (`chrome.storage.session` (memory only, never on disk; a token is gone when the browser closes), key `bhramastra:workbench:oauth-tokens`, at most 200,
   written one at a time). A record is keyed by user, workspace, API origin and the compiled settings, so a token only
   goes to the origin it was obtained for.
   - A token is used until `expiresAt - min(60 s, 10% of its lifetime)`. Without `expires_in` it is used until a 401.
   - At Send: use a cached token; else refresh; else (client credentials) get a new one; else (authorization code) stop
     with `oauth_token_required` ("Press Get token"). `invalid_grant` on refresh deletes the record and falls back.
   - Two Sends at once share one refresh (single flight). A rotated refresh token is re-read before giving up.
   - On a 401 the runner renews the token and retries **once**, only if the token was not obtained in this execution,
     and emits the warning `token_renewed`.
5. **Authorization code with PKCE** runs from an extension window, not the worker (a sign-in with MFA can outlast the
   worker, and the person must see the origins).
   - `OAUTH_START` from the Console, after access checks, stores a pending entry in `chrome.storage.session`
     (`state` 32 random bytes, PKCE verifier 48 random bytes, S256 challenge, 10 minute expiry) and opens
     `workbench-approval.html#oauth:<id>`. A second open window answers `busy`.
   - The page shows the API origin, sign-in origin, token origin, client id, scopes and redirect URI. Continue calls
     `chrome.identity.launchWebAuthFlow`. The redirect URI is `https://<extension-id>.chromiumapp.org/workbench-oauth`.
   - The callback handler (extension pages only) checks `state` and the redirect prefix, exchanges the code with the
     verifier, approves the token origin, stores the tokens and closes the window. Replies never carry a value.
   - The pending entry is in session storage, so a worker restart in the middle still finishes the exchange.
6. **Redaction.** The access and refresh tokens are added to the runner's redaction list. Token responses never leave
   the worker. Console replies carry only a status (`none`, `valid`, `expired`, `refreshable`), `expiresAt`, granted
   scope and the redirect URI. Token endpoint errors are shown by their RFC 6749 `error` value; `error_description` is
   cut to 200 characters after masking secrets. Nothing is logged.
7. **Console UI** (`wb-*` tokens and `@bhramastra/ui` only). A fifth option "OAuth 2.0" in the type control. Cards:
   **Grant** (grant select, Token URL, Auth URL, Client ID, Scopes, an Advanced section with Audience and Client
   authentication), **Client secret** (name field and the existing `SecretStatus`, for the token URL origin),
   **Access token** (`OAuthTokenStatus`: status badge, scopes, Get token or Get new token, Clear token, and for
   authorization code the redirect URI with Copy). Send stops early when the extension is too old or when authorization
   code has no token.
8. **Importers.** OpenAPI: `clientCredentials` and `authorizationCode` flows (Swagger 2 `application` and `accessCode`)
   become OAuth 2.0 with token URL, authorization URL and scopes filled in, `clientId` as `{{client_id}}`, and a client
   secret name for client credentials. Implicit and password keep today's Bearer fallback. Postman: `client_credentials`
   and `authorization_code` (with or without PKCE, with a warning that PKCE is always used); a client secret value is
   never imported, only its name in a warning.

## Rejected

- Token call from the Console: the secret and tokens would sit in the page (breaks ADR-016).
- `launchWebAuthFlow` from the worker: a long sign-in can outlast it, and there is nowhere to show the origins.
- A hosted redirect page on the Console origin: the authorization code would pass through a web page.
- Tokens in `chrome.storage.local`: unencrypted files in the Chrome profile. Rejected after review; tokens are in memory only (`chrome.storage.session`) and the cost is a new sign-in after a browser restart.
- Tokens keyed only by settings: one token could be sent to any origin.
- Bridge version 2: forces a lockstep release; one-shot messages answered `incompatible` are enough.

## Failure modes

- Worker restarts: pending sign-in survives in session storage; a refresh simply runs again on the next Send.
- Token endpoint unreachable or malformed (not JSON, wrong `token_type`, over 64 KB): `oauth_token_unreachable` or
  `invalid_response`; the API is never called.
- Signed out or another account: `sign_in_required` or `account_mismatch`; tokens are keyed by user.
- Old extension: counts as `incompatible`; the Console blocks an OAuth Send with "Update the extension". Saving works.
- Two Get token clicks: `busy`. Closing the provider window: `access_denied`, shown as "Sign-in was cancelled".

## Security and privacy

- An injected Console script can do no more than under ADR-016: it can use tokens only from token origins the person
  approved and attach them only to API origins the person approved. It never reads a token, secret or verifier. An
  authorization-code start always shows the window with the origins large and needs Continue.
- State is checked, the redirect prefix must match, PKCE is S256 only. The token goes only in the Authorization header.
- Not in R1: RFC 9207 `iss` checking.
- Token calls go from the person's browser to their own authorization server. Supabase receives only the URLs, client
  id, scopes and audience, like request URLs today.
- Tokens are kept in memory only and never written to disk. Client secrets are still in `chrome.storage.local`, like every
  secret ([ADR-016](../Workbench/09-decision-log.md)); the privacy policy and `docs/store/permissions.md` say so.
- Known trade-off: a client-credentials token is attached to whichever approved API address the request names. Authorization
  code asks first (the sign-in window names the API). A per-pair consent for client credentials is a follow-up.

## Testing

- Contracts: each grant parses; refused are a missing `authUrl` for authorization code, a null secret for client
  credentials, extra keys, bad secret names. Bridge messages parse.
- `oauth.ts`: the RFC 7636 Appendix B vector, authorize URL, token request for each grant and client-auth mode,
  `parseTokenResponse`, `parseCallback`, `oauthEndpointsOk` (SSRF forms).
- Runner: `{{var}}` filled, conflict with an Authorization header, token masked in an echoed response, 401 retried
  exactly once, provider failures send nothing.
- Token store, provider (fake token server: early expiry, refresh, rotation, `invalid_grant`, single flight, unapproved
  origin, redirect refused, timeout, size cap), bridge and prompt (sender check, busy, restart), and a **canary test**:
  no message to the Console contains a token, client secret, code or verifier in any encoding.
- Console: draft conversions, `AuthSection`, `OAuthTokenStatus`, importer corpus (OpenAPI client credentials and
  authorization code, Swagger 2 `accessCode`, Postman client credentials and PKCE).
- Database: `supabase/tests/apiSavedRequestOAuth.test.ts` in PGlite; old shapes still pass.
- Keycloak: realm file in `e2e-backend/keycloak/`, `scripts/keycloak.mjs` (pinned image), a Node integration test
  skipped unless `WB_KEYCLOAK_URL` is set, and one E2E for client credentials. Authorization code in Chrome is checked
  by hand (Playwright may not drive `launchWebAuthFlow`).

## Rollout and rollback

1. Apply the migration before the Console save slice merges (the pull request says so).
2. Deploy the Console. 3. Release the extension.

Rollback: hide the OAuth 2.0 option in the Console but keep the contracts so saved revisions still open. A migration can
restore the previous `api_auth_ok` after checking no row uses `oauth2`.

## Slices

1. Contract: the `oauth2` variant and the `token_renewed` warning. The extension still refuses it (`invalid_auth`).
2. Migration and PGlite tests.
3. `api-core/oauth.ts` protocol helpers with the RFC vector.
4. Compile, `TokenProvider`, placement and the single 401 retry in the runner.
5. Extension token store.
6. Token client and provider (client credentials, refresh, early expiry, single flight).
7. Wire into `executeBridge`, with canary tests.
8. Status, start and clear messages and `oauthBridge` (client credentials and clear).
9. `oauthPrompt` and the callback handler (authorization code).
10. `OAuthPage` and the `oauth:` route.
11. Console ports, `chromeConnection`, draft variant.
12. `AuthSection` OAuth fields.
13. `OAuthTokenStatus`, Send stops early, response copy.
14. Importers: OpenAPI and Postman.
15. "Tokens on this computer" list with Remove.
16. Fixture-server token endpoint and a loopback integration test (done). Keycloak realm, start script and E2E: deferred.
17. Docs: ADR-017, LLD, requirements, test strategy, privacy policy, permissions, user guide.

## Open decisions

1. Password grant: change WB-EXE-05 to list it as Should, R2, and skip it for now. (Built later: plan 17 item A.)
2. Plain `http:` token endpoints on non-loopback hosts: refuse.
3. Each customer adds `https://<extension-id>.chromiumapp.org/workbench-oauth` to their OAuth client; the UI shows it
   with Copy.
4. Tokens kept in `chrome.storage.session` (changed after review: nothing on disk), with Clear in the Console and in the extension.
5. Only `audience` as an extra token parameter in R1.
