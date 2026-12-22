# Deep scan resilience tests

Three opt-in passes that run after the normal crawl and break things on purpose, inside the browser, so nothing faulted reaches the site. How to switch them on and read results: [Exploratory Scan](./exploratory-scan-implementation.md).

```mermaid
flowchart LR
  Crawl["Crawl: baseline per page"] --> Fault["API failures"]
  Fault --> Slow["Slow network and CPU"]
  Slow --> Offline["Connection loss"]
  Offline --> Report["Findings and coverage notes"]
```

Every rule compares a page with its own normal load, so a slow scan machine does not create findings by itself. Findings say "possible problem": they are heuristics. The page probe returns counts only; page text never leaves the browser. Each pass adds about 30 seconds to the time budget and stops at its cap or the deadline, noting that under Coverage.

Both runtimes run all three: the companion (Playwright) and the in-browser scan (`chrome.debugger`). If the debugger cannot be attached, the pass is reported unavailable, not passed.

## API failures

Field `ScanRequest.resilience`, CLI `--faults`. Per page, up to 3 first-party GET API calls that succeeded, at most 18 loads per run. Each call fails in turn: `http_500`, `network_error` (aborted) or `empty_body` (200 with nothing).

| Compared with the normal visit | Result |
| --- | --- |
| New uncaught exception or rejection | FAIL `fault-exception` |
| 50% or more of visible text gone and no error message (90% or more is High) | FAIL `fault-content-loss` |
| Error message shown, or content kept and nothing thrown | PASS `fault-handled` |
| The page never made the call while it was set to fail | Not tested: coverage note `resilience_skipped`, no PASS |

A faulted load waits as long for a late call as the normal visit did (up to about 2.5 seconds more), then counts how many
requests were really answered with the fault. Without one, the same page with nothing broken would look usable, so the
result is a coverage note, not a pass. The content comparison needs at least 200 characters of normal text. Failures behind a POST cannot be tested, because Deep never sends writes. Code: `faultEvaluator.ts`, `faultLoop.ts`, `server/scan/faultInjection.ts`, `browserFaultPass.ts`.

## Slow network and CPU

Field `ScanRequest.throttling`, CLI `--throttle slow_4g`. Profile: 150 ms latency, 200 KB/s, CPU 4× slower. Up to 5 pages, each loaded once normally and once slowed.

| Under throttling | Result |
| --- | --- |
| Over 3× the normal load and over 8 s, or still loading after 15 s | FAIL `slow-load`, naming the request |
| Content missing or a loading indicator still showing | FAIL `slow-stuck` |
| Layout shift up by 0.1 or more | FAIL `slow-layout-shift` |
| None of these | PASS `slow-ok` |

The companion answers every request itself, so Chrome's network emulation has no effect there: it delays responses in `server/scan/networkShaper.ts` and uses CDP only for the CPU. The in-browser scan uses CDP for both, with the cache off, measures to the load event, and does not block third-party requests. Code: `throttleEvaluator.ts`, `throttleLoop.ts`.

A trial on five public demo sites (nine pages) produced findings only on three heavy pages, so the thresholds were left unchanged. That sample is small.

## Connection loss

Field `ScanRequest.checkOffline`, CLI `--offline`. Up to 5 pages: load, cut the connection, watch 3 seconds.

| After the cut | Result |
| --- | --- |
| New uncaught exception | FAIL `offline-exception` |
| 50% or more of visible text gone and no message (90% or more is High) | FAIL `offline-content-loss` |
| Offline or error message, or unchanged | PASS `offline-handled` |

Only pages that do something afterwards (polling, retries, `offline` listeners) can fail. Reloading while offline is not tested. The companion both aborts requests in `crawlNetwork.ts` and sets the context offline so `navigator.onLine` changes. Code: `offlineLoop.ts`, `server/scan/offlinePass.ts`, `browserOfflinePass.ts`.

Fixtures for all three are in `server/scan/fixtureServer.ts`.
