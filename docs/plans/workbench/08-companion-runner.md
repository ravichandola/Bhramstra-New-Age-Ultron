# 08 Companion runner (full fidelity, on the person's computer)

Size: L. Requirements: WB-EXE-01, 03, 04 (full), WB-RES-04 (phase timing), prepares WB-EXE-06. Release: R1.
Branch: `feature/workbench-companion-runner`. Needs plan 02 (redirect and cookie engine).

## What exists

- The Node companion in `server/` (native messaging host and local HTTP routes, see [companion](../../companion.md)).
  `dist-server/` holds the built host; do not overwrite the real native host in tests (see project memory).
- The browser runner (`src/apiWorkbench/browserRunner.ts`) is the only runner. Fetch cannot set forbidden headers,
  cannot show DNS/TCP/TLS timing, has no HTTP/2 control and no client certificates.
- `server/api/` does not exist. The LLD plans `packages/api-node/` (undici transport, guard, cookie jar, timing,
  keyring) and `server/scan/apiRoutes.ts`.

## Goal

A second runner, **Computer**, that sends from the companion on the person's own computer with Node's undici:
forbidden headers, a real cookie jar, redirect hops, phase timing, HTTP/2, bigger bodies, and a keyring for secrets.
The Console shows what each runner can and cannot do before Send.

## Non-goals

Cloud sending (plan 09), mTLS and custom CA (plan 17), Digest/SigV4 (plan 17).

## Design decisions

1. **New package `packages/api-node`** (Node only). It implements the ports: `Transport` (undici `Agent` with a
   pinned-address `connect`), `CookieStore` (file in the companion's data folder, mode `0600`, per environment),
   `SecretResolver` (OS keyring through a vetted library; **spike S5 first**: choose the library and check its
   licence on macOS, Windows, Linux). Dependency rule: `api-core` never imports it; add to the architecture test.
2. **Phase timing** from undici `diagnostics_channel` (spike S4): DNS, TCP, TLS, wait (first byte), transfer, each
   marked measured, reused or unavailable (WB-RES-04).
3. **Routes** in `server/scan/apiRoutes.ts` under `/v1/api/*`, following the companion's existing auth (token, origin
   check, localhost bind). Execute returns **NDJSON** `ExecutionEvent`s (ADR-011); cancel by `AbortController` on
   connection close and an explicit `POST /v1/api/cancel`.
4. **Console and extension:** the extension forwards the execute message to the companion over native messaging or
   the local port (same path the scan features use). The runner picker shows a capability diff table. If the
   companion is missing, the picker says "Install the companion" with the existing install flow.
5. **Destination approval still applies** (person's list); the companion refuses unapproved destinations, since the
   Console is not trusted.
6. **No guard against private networks** here (the person's own machine), but the same size caps, deadlines and
   redaction as the browser runner.
7. **Runner contract suite** (`packages/api-testing/src/runnerContract.ts`) is created in this plan if plan 02 has
   not: one function, called by the browser runner and the companion runner tests, covering repeated headers, query
   order, every body kind, redirects, cancel before and after sending, deadlines, truncation, redaction and refusal of
   unsupported capabilities.

## Slices

1. Spikes S4 and S5 written to `docs/Workbench/spikes/`; decision recorded.
2. `packages/api-node`: transport, then timing, then cookie store, then keyring adapter, each with tests on the
   fixture server.
3. Runner contract suite; make the browser runner pass it (fix gaps by marking capabilities, not by weakening it).
4. Companion routes and tests (supertest-style against the real handler; node environment tests start with
   `// @vitest-environment node`).
5. Extension forwarding and Console runner picker with capability table.
6. e2e-backend test: import a collection, send through each runner, compare results.
7. Docs: install and troubleshooting; ADR if the keyring choice is notable.

## Acceptance

- Given `Host` header override on the companion runner, then the fixture sees it; on the browser runner the picker
  already said "not supported" and Send refuses with a configuration error.
- Given a redirect chain, then hops and per-phase timing are shown.
- Given the companion is stopped mid-send, then the Console shows a tool error, not an API error.

## Status (2026-12-22)

Code done on branch `feature/workbench-companion-runner` (needs security review before merge):
runner contract suite (browser and companion runners pass it), `packages/api-node` (transport, phase timing, file cookie store,
keyring interface with fake and stub), `/v1/api/*` routes, extension forwarding, runner picker and capability table.
Not done: choosing the keyring library (spike S5, a person decides), checks on real macOS, Windows and Linux, TLS and HTTP/2
timing against a TLS server, the e2e-backend comparison test (slice 6), and OAuth 2.0 tokens for the Computer runner.
