# Spike S4: Phase timing from undici

Date: 2026-12-22
Status: **Decided** for the Computer runner. Plan: [08 Companion runner](../../plans/workbench/08-companion-runner.md)

## Question

Can the companion report DNS, TCP, TLS, first byte and transfer time for one request, and say honestly when it cannot (WB-RES-04)?

## Findings

- undici's `diagnostics_channel` events (`undici:request:create`, `undici:client:sendHeaders`, `undici:request:headers`)
  carry the request object, so first-byte time (headers sent to headers received) is measured per request.
- The connect events carry no request. DNS, TCP and TLS are therefore timed inside our own `connect` function
  (`packages/api-node/src/connect.ts`), which resolves the name once, connects to that address and hands the socket
  to undici. It also keeps the pinned address the cloud gateway will need.
- A request that opens a connection reports DNS (measured, or unavailable for an IP address), TCP (measured) and TLS
  (measured, or unavailable for plain HTTP). A request on an open connection reports all three as reused.
- Because connect events cannot be matched to a request, the transport sends one request at a time (`concurrentSends: false`).
- Transfer time is reported after the body is read; if the preview cut the body short it is unavailable, not guessed.
- undici may open a second connection when the next request starts before it has freed the first; phases then say
  measured, which is true for that request.

## Not verified

TLS timing and HTTP/2 against a real TLS server were not run in the fixture tests (the fixture is plain HTTP).
