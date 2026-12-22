# 09 Cloud gateway and destination guard

Size: L. Requirements: WB-EXE-08, WB-ADM-04 (limits), NFR-SEC-02, NFR-PERF-02. Release: R1.
Branch: `feature/workbench-cloud-gateway`. Needs plan 08 (`packages/api-node`). Security-sensitive: reviewer must
read [HLD §6](../../Workbench/03-architecture-hld.md) first, and the PR waits for a security review.

## What exists

- Nothing hosted. The Console Send goes only to the extension. `server/api/` does not exist; no gateway, no egress
  rules, no SSRF corpus (`packages/api-testing/src/ssrf/` is planned).

## Goal

A **Cloud** runner for **public hosts only**, for people without the extension and for CI-like runs. A request goes
Console → gateway → destination, with a destination guard on every connection and every redirect.

## Non-goals

Private or VPN targets (use Computer), self-hosted runner pools, Kubernetes, billing.

## Design decisions

1. **Gateway** in `server/api/gateway/` (Node 22, a container, Fastify or the repo's existing HTTP style; reuse what
   `server/` uses). Auth by the user's Supabase JWT; workspace and the Workbench flag checked through one RPC
   (`api_gateway_authorize(workspace)` returning the role and limits). Streams NDJSON to the Console (ADR-011).
2. **Destination guard** `DestinationGuard.check(url)` in `packages/api-node`: resolve DNS yourself, refuse private,
   loopback, link-local, CGNAT, multicast, metadata (`169.254.169.254`, `fd00:ec2::254`), IPv4-mapped IPv6 and the
   IPv6 equivalents; **connect to the pinned address you checked** (never resolve twice, defeating DNS rebinding);
   re-check every redirect hop; refuse non-http(s) schemes and userinfo in URLs; cap response size and time.
3. **Egress firewall** as defence in depth: the container's network rules deny private ranges (`infra/` and
   `compose.yaml` are plan owner A10's paths; write the rule and a test that proves the container cannot reach a
   private fixture). The app guard is not the only line.
4. **Limits:** per workspace and per destination host token buckets (default 5 requests/second per host; above that
   needs proof of domain control, plan 14 stores the proof). Counted in `api_usage` (plan 14); until then in logs.
5. **Logs:** execution ID, workspace, host, status, bytes, timings. Never URL query, headers, bodies, secrets. A
   canary test greps the log output.
6. **Secrets for cloud sends:** only Supabase Vault secrets (plan 14). Before that, a cloud send with an auth secret
   stops with "Cloud sends need hosted secrets"; unauthenticated public APIs work.
7. **Console:** the runner picker lists Cloud when the workspace allows it; the capability table says no private
   hosts, no local files.

## Slices

1. **SSRF corpus** first in `packages/api-testing/src/ssrf/`: a table of hostile URLs and DNS answers (decimal and
   octal IPs, `0`, `[::1]`, `localtest.me`-style names resolving to loopback, redirect to metadata, rebinding fake
   resolver). Tests fail before the guard exists.
2. Guard in `packages/api-node` until the corpus is green; unit tests with an injectable resolver.
3. Gateway routes: execute, cancel, health; request validation with the shared Zod schemas; limits.
4. Contract suite run for the cloud runner (against the gateway with the fixture server on a public-looking test
   address; the guard has a test-only allowlist injected by the harness, never by env var in production).
5. Dockerfile and a compose service; egress rule and its test (A10).
6. Console wiring and docs; operations notes into `docs/Workbench/08-deployment-and-operations.md`.

## Acceptance

- Given a URL resolving to `10.0.0.5`, or a public host redirecting to `http://169.254.169.254/`, then no connection
  is made, the result is `config_error destination_guard`, and the attempt is counted.
- Given a DNS name that returns a public address first and a private one second, then only the checked address is used.
- Given 6 sends per second to one host, then the sixth is limited with a clear message.

## Status (December 2026)

Code part built on `feature/workbench-cloud-gateway`; the pull request needs a security review.

| Slice | State |
| --- | --- |
| 1. SSRF corpus | Done: `packages/api-testing/src/ssrf/` (read by the guard and gateway tests) |
| 2. Guard | Done as pure logic in `packages/api-core/src/destinationGuard.ts` (not `packages/api-node`, to stay clear of plan 08). The transport must connect to the address it returns |
| 3. Gateway routes and limits | Done with fake ports: `server/api/gateway/`, `packages/api-core/src/gatewayLimits.ts`. Real undici transport and the Supabase authorizer are **not wired** |
| 4. Contract suite against the gateway | Not done (needs the real transport) |
| 5. Dockerfile, compose, egress rule | Written in `infra/gateway/`; the firewall rule and its test are **not verified** |
| 6. Console wiring | Not done. Operations notes are in `docs/Workbench/08-deployment-and-operations.md` section 10 |
