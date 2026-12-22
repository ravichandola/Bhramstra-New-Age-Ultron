# Supabase Authentication & Authorization Integration

## Bhramastra Auth Configuration
- **Providers**: Google, Microsoft (`azure`), GitHub, and Email + Password with 6-digit OTP confirmation/reset (`supabase/config.jsonc`, `supabase/templates/`).
- **Flow**: Extension uses `signInWithOAuth` (PKCE, `chrome.identity.launchWebAuthFlow`) and `exchangeCodeForSession`; Admin Console uses standard browser PKCE/password flow.
- **Session Settings**: `enable_refresh_token_rotation = true`, `refresh_token_reuse_interval = 10s`, `jwt_expiry = 3600s` (1 hour), `enable_anonymous_sign_ins = false`.

## JWT Claims & Trust Boundaries
1. **Trusted vs. Untrusted Claims**:
   - `auth.uid()` (`sub`), `auth.jwt() ->> 'email'`, `auth.jwt() -> 'app_metadata'`, and `auth.jwt() ->> 'aal'` are server-managed claims signed by GoTrue.
   - `auth.jwt() -> 'user_metadata'` (`raw_user_meta_data`) is **user-editable** via `supabase.auth.updateUser()`. **NEVER** use `user_metadata` for roles, permissions, tenant membership, or feature access.
2. **Workspace Sign-in Restrictions**:
   - `private.my_methods()` maps `app_metadata.providers` (normalizing `azure` -> `microsoft`) and checks `workspace_settings.sign_in_methods` + `allowed_domains`.
   - When an admin restricts sign-in providers or email domains, non-matching members lose effective role immediately via `private.my_role()`, except the workspace `owner`.
3. **Step-Up / MFA Assurance (`aal2`)**:
   - Sensitive governance actions (`secret.bind`, `secret.rotate`, `membership.manage`, `policy.manage`, `retention.manage`) check `auth.jwt() ->> 'aal' = 'aal2'` and action-bound proof (`security_action_proofs` / `security_authorize`).
   - Note: `supabase/config.jsonc` disables TOTP locally unless configured for Pro/testing; test MFA gates cleanly in PGlite by setting `aal` in `request.jwt.claims`.
4. **Session Revocation**:
   - Because JWTs are stateless until `jwt_expiry`, high-risk operations or enterprise SSO revocation check `private.security_session_revocations` or `security_workspace_epochs` inside `SECURITY DEFINER` RPCs where immediate revocation is required.

## Secret & Edge Function Auth Hygiene
- **Client Apps (`src/`, `web/`)**: Hold **only** `SUPABASE_URL` and the public `ANON` key (or publishable key).
- **Edge Functions (`supabase/functions/`)**:
  - Functions verifying user sessions must validate the `Authorization: Bearer <jwt>` using `supabase.auth.getUser()` (not just decoding JWT payloads locally).
  - Functions using custom machine tokens (`ci-suites`, `mcp`, `purge-storage`) deployed with `--no-verify-jwt` must verify a constant-time/SHA-256 hash against `private.ci_tokens`, `private.mcp_tokens`, or `Deno.env.get('PURGE_SECRET')` before touching `service_role` data.
- **Never** log JWTs, refresh tokens, `service_role` keys, OAuth secrets, or OTP codes.
