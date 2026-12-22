# 17 R4 parity: password grant, more auth, scripts and protocols

Size: XL, **split into separate pull requests**. Requirements: WB-EXE-05b, WB-EXE-06, WB-IMP-06. Releases R2 to R4.
Branch per item: `feature/workbench-r4-<item>`. Each item below is an independent plan; **decide before starting**.

Do not start an item without a short decision note from a person (marked **Decision**). Each item adds an ADR.

## A. OAuth 2.0 password grant (R2, about 80 lines)

**Status: built** on `feature/workbench-password-grant` (recommended design, approved). See the ADR-017 addendum in
`docs/Workbench/09-decision-log.md`. Migration `20270105090000_api_oauth_password_grant.sql` must be applied before merging.
Needs a security review. Items B to F are not started.

- **Decision:** how the person's password is asked for. Recommended: a one-time extension window (like Get token)
  that never saves the password, only the refresh token; RFC 9700 discourages the grant, so show a warning.
- Work: extend `oauth2.ts` grant union and the token call in `packages/api-core/src/oauth.ts`; extend
  `private.api_oauth2_values_ok` (new migration, `create or replace`); UI grant option; prompt window in
  `src/apiWorkbench/oauthPrompt.ts`; tests with the loopback token endpoint (`oauthFixture.test.ts`).

## B. More auth (R4): Digest, AWS Signature v4, client certificates (mTLS), custom CA, proxy

- Digest and SigV4 are pure engine strategies (`api-core/src/auth/`), added as **registered strategies**, tested with
  published test vectors (AWS SigV4 test suite, RFC 7616 examples).
- mTLS, custom CA and proxy exist only in the companion and cloud runners (Node), never the browser runner; the
  capability table says so. Certificates and keys are secret files in the companion keyring/folder, never in Supabase;
  the Console only holds names. **Decision:** certificate storage UX.

## C. Script sandbox and `pm.*` subset (R4)

- Imported Postman scripts are kept and shown read-only today (WB-IMP-06). Running them needs a real sandbox
  (ADR-007: microVM or equivalent), not `eval`, not `vm`. **Decision:** which `pm.*` APIs form the subset (open
  question Q5); the sandbox technology.
- Start with a spike report ranking options (isolated-vm, QuickJS-WASM, Firecracker) on isolation, startup time and
  maintenance; **do not ship a script runner in the browser extension**.

## D. Mock servers and published docs (R4)

- Mock from OpenAPI examples, run in the cloud or companion. Published docs as static pages from a spec revision.
  Size and design each as its own brief; no engine change should be required.

## E. Other protocols (R4)

- GraphQL first (it is HTTP: query editor, variables, introspection), then SSE, WebSocket, gRPC. New request kinds,
  new capability flags, new events. Each is a contract-first change plus a runner contract suite extension.

## F. Self-hosted runner pools and SSO (when a customer needs them)

- Only plan after a signed requirement; reuse the worker protocol of plan 12 with a runner registration token.

## Common rules

Parity is measured per feature against Postman's behaviour with a recorded parity matrix (`docs/Workbench/parity.md`);
a feature is done when the matrix row has observed results, not when code exists.
