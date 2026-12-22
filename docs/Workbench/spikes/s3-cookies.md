# Spike S3: Cookie jar and redirects in the MV3 browser runner

Date: 2026-12-21
Status: **Decided: Option B (2026-12-22) — keep `wxt.config.ts` unchanged**
Plan: [02 Redirects and cookie jar](../../plans/workbench/02-redirects-and-cookies.md)
ADR: [ADR-003](../09-decision-log.md#adr-003-browser-runner-by-default)

## Question

Can the Bhramastra Chrome extension read `Set-Cookie` / `Location` headers and send a custom `Cookie` header on its own
Workbench `fetch()` requests without adding new manifest permissions?

## Findings from the repository manifest (`wxt.config.ts`)

Current permissions in [wxt.config.ts](../../../wxt.config.ts):

- `sidePanel`, `storage`, `unlimitedStorage`, `downloads`, `tabs`, `scripting`, `webNavigation`, **`webRequest`**,
  `nativeMessaging`, `debugger`, `identity`
- `host_permissions`: `http://*/*`, `https://*/*`

Missing permission:

- **`declarativeNetRequest`** is **not** in `wxt.config.ts`.

## What Chrome MV3 allows

1. **Reading `Set-Cookie` on extension `fetch()`:**
   - Standard `fetch()` in browsers strips `Set-Cookie` from `Response.headers` (forbidden response header).
   - With the existing `webRequest` permission and `host_permissions`, `chrome.webRequest.onHeadersReceived` with
     `extraHeaders` can observe `Set-Cookie` headers on extension-initiated requests (scoped by `tabId === -1` and
     the runner's own request URL / header correlation token) **without** a new permission.
2. **Reading redirect hops (`301`/`302`/`303`/`307`/`308` + `Location`):**
   - `fetch(..., { redirect: 'manual' })` returns an `opaqueredirect` response with no status or `Location` header.
   - Observing redirect headers requires `chrome.webRequest.onHeadersReceived` correlation (`extraHeaders`) or the
     companion/cloud transport (Plan 08 / 09).
3. **Sending a custom `Cookie` header on extension `fetch()`:**
   - `Cookie` is a forbidden request header in Fetch; `new Request(..., { headers: { Cookie: '...' } })` silently drops it.
   - MV3 removed blocking `webRequest.onBeforeSendHeaders`, so injecting `Cookie` on extension `fetch()` requires
     **`declarativeNetRequest`** (session rules scoped to the exact request URL + unique correlation header / rule ID,
     removed immediately after headers are sent).

## Decision (2026-12-22)

- **Chosen: Option B.** Leave `wxt.config.ts` unchanged (`redirectHops: false` and `cookieJar: false` on the browser
  transport) so no new Chrome permission (`declarativeNetRequest` / `declarativeNetRequestWithHostAccess`) is added.
- Full redirect following and cookie-jar support run through the Companion runner (Plan 08) and Cloud gateway
  (Plan 09), using the pure engine (`packages/api-core/src/redirects.ts` and `cookieJar.ts`), contracts, runner loop,
  fixture routes, and Console UI already implemented here.
- Option A (adding `declarativeNetRequestWithHostAccess` with short-lived session rules and per-hop approval prompts)
  remains available as a future change if live browser-runner support is requested before the Companion runner ships.
