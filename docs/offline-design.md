# Connection-loss test for Deep scan

Status: implemented (both runtimes, form, CLI, tests).

## Goal

Find pages that break when the connection drops after they have loaded. Deep scan loads a page, cuts the connection, watches it for 3 seconds and reports what changed. Opt-in, read-only, and one page load per page, because the page is its own baseline.

## What it can and cannot see

Cutting the connection only matters to a page that does something afterwards: polling, retries, `offline` listeners, background sync. A static page does nothing, so it passes ("stayed usable"). On the two demo sites we tried (petstore.swagger.io, httpbin.org) every page passed, which is the expected result and no false alarm. Per-API failures are covered better by [failure simulation](./fault-injection-design.md); this test adds only whole-connection loss after load.

Reloading a page while offline is deliberately not tested. Nearly every site fails that (the browser shows its own error page) unless it is a PWA with a service worker, so it would flag almost everything.

## Decisions

| Question | Decision |
| --- | --- |
| On by default? | No. `ScanRequest.checkOffline`, a literal `true`. |
| Budget | +30 s (`OFFLINE_EXTRA_DEADLINE_MS`), up to 5 pages (`OFFLINE_MAX_PAGES`), 3 s watch (`OFFLINE_OBSERVE_MS`). Stops at the page cap or the deadline and says so under Coverage. |
| Wording | "possible problem": the rules are heuristics, and the page may be right to do nothing. |
| Runtimes | Both, sharing one loop (`offlineLoop.ts`). |

## How it works

```
Crawl (BFS) -> per page (max 5): load -> wait for quiet -> probe -> cut connection -> watch 3 s -> probe
```

| Rule | Result |
| --- | --- |
| A new uncaught exception after the cut (exceptions already seen before the cut are ignored, so a page that always throws is not blamed) | FAIL `offline-exception`, profile severity |
| 50% or more of the visible text disappeared and no error or offline message appeared (90% or more is High) | FAIL `offline-content-loss` |
| An offline or error message appeared, or the page stayed as it was | PASS `offline-handled` |
| The page could not be inspected afterwards | Coverage `offline_skipped` |

The probe (`resilienceProbe.ts`) returns counts only; page text never leaves the browser. Its "error message" detection now also recognises "offline", "no connection" and "connection lost".

### Companion

The scan serves every request itself, so Chromium's offline switch alone does not stop requests (a spike showed `navigator.onLine` and the `offline` event change, yet a polling fetch kept succeeding and reached the server). Two things therefore go offline together: the policy handler in `crawlNetwork.ts` aborts every request (`setOffline`), and `context.setOffline(true)` makes `navigator.onLine` and the page's `offline` event behave as for a real user. Both are restored in a `finally`.

### In-browser

`Network.emulateNetworkConditions` with `offline: true` through `chrome.debugger`, which also flips `navigator.onLine` and fires the event. Exceptions come from `Runtime.exceptionThrown`, described the same way as in the companion (class plus redacted `at /path:line:col`). If the connection cannot be cut, the page is skipped rather than passed. `offline_unavailable` is reported only if the debugger could not be attached.

## Fixtures

`/offline-fragile` (polls and lets the failure escape: FAIL exception), `/offline-blank` (empties itself on the `offline` event: FAIL content loss, High), `/offline-aware` (shows a notice: PASS), and `/resilient` (PASS, stayed usable). Covered by a companion e2e and live extension e2e.
