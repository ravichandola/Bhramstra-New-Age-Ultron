# 07 Auth profiles and run overrides

Size: L. Requirements: WB-EXT-01, 02, 03, 07, 09 (and WB-EXT-05 prepared for plan 11). Release: R1.
Branch: `feature/workbench-auth-profiles`. Needs plan 05 (environments).

## Why

The security module ([ADR-013](../../Workbench/09-decision-log.md)) is built on this engine. These are small
extension points that must exist before suites and runners multiply, so they never need a breaking change. A
Workbench user sees only one thing: an auth setting can be a **named profile**.

## What exists

- Auth is configured per request (`auth: { type, values }`), including OAuth 2.0; tokens in the extension.
- `packages/api-core/src/runner.ts` `execute` has no override parameter; `Capabilities` has no `cookieHeader`,
  `rawCapture` or `concurrentSends`; `responseRedaction.ts` redacts the secrets resolved at the start of a run.

## Goal

1. **Auth profile** (WB-EXT-01): a named auth setting stored on an environment or collection; a request can say
   `auth: { type: 'profile', name: 'admin' }`. A run can swap the profile.
2. **Overrides** (WB-EXT-02): `Runner.execute` accepts `{ authOverride?, variablesOverride?, extraHeaders? }` that
   apply to this execution only, never saved.
3. **Raw exchange for trusted callers** (WB-EXT-03): the full request as sent, all response headers and the body up
   to a capture cap, returned **in process only** (never sent to the Console, never stored).
4. **Capabilities** (WB-EXT-07): `cookieHeader`, `rawCapture`, `concurrentSends`.
5. **Late-learned secrets** (WB-EXT-09): the redactor accepts values added while an execution or run is going
   (a token the run just obtained).

## Non-goals

Security tests themselves, UI for swapping identities in a run (comes with suites, plan 11), inheritance of auth from
a collection to its requests beyond "a request may name a profile".

## Design decisions

1. **Contracts first** (separate small PR if possible): `AuthConfig` gains `{ type: 'profile'; values: { name } }`;
   `ExecuteInput` gains `overrides`; `Capabilities` three booleans (default false so old runners still parse);
   `ExecutionResult` gains an optional `rawExchange` that only the in-process API returns. Zod strict, tests.
2. **Profiles live in the environment revision** (plan 05) as `authProfiles: Record<string, AuthConfig>`. A profile is
   itself an auth setting with secret slots (names only). The migration extends the environment check function. A
   profile cannot refer to another profile (no cycles).
3. **Resolution order at compile:** override, then the profile named by the request, then the request's own auth.
   Unknown profile gives `config_error auth_profile_not_found`, nothing is sent.
4. **Redactor:** `createRedactor()` gets `addSecret(value)`; `materializeAuth` calls it for tokens it obtains; a
   canary test shows a token learned mid-run is masked in later events and errors.
5. **Raw exchange** is a separate method `executeRaw(...)` on the runner object, not a flag on the public message, so
   the bridge cannot ask for it. The bridge schema is unchanged.
6. **Capabilities per runner:** browser runner `cookieHeader: false` (until plan 02 spike says otherwise),
   `rawCapture: true` (only response headers the browser exposes), `concurrentSends: true`.

## Slices

1. Contracts and tests.
2. Engine: profile resolution, overrides, `addSecret`, `executeRaw`; unit tests with the fixture runner.
3. Migration + PGlite tests for `authProfiles` in environments (credential values refused, no cycles, size cap).
4. Console: AuthSection gets "Use profile…" with the environment's profiles; profile editor in the environment dialog.
5. Runner contract suite (plan 08 creates the file; until then add cases to `runner.fixture.test.ts`).
6. Docs and an ADR "auth profiles".

## Acceptance

- Given a request using profile `admin`, when sent with an override to profile `user`, then the fixture sees the
  `user` token and the saved request is unchanged.
- Given a token obtained during the run, when an error message later contains it, then it is masked.
- Given the Console asks the bridge for a raw exchange, then the bridge refuses (schema has no such field).
