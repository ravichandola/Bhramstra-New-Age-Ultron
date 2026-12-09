# Slow network and CPU pass for Deep scan

Status: implemented (both runtimes, form, CLI, tests). The pass runs in the companion and in the in-browser scan; `throttling_unavailable` is only reported if the debugger could not be attached to the scan tab.

## Goal

Find pages that work on a fast office connection but break or crawl for real users. Deep scan reloads each page once under a slow network and a slower CPU, then compares that visit with the normal one.

It follows the shape of [failure simulation](./fault-injection-design.md): an opt-in extra pass that runs after the normal crawl, inside the browser, so the scan stays read-only.

## Decisions

| Question | Decision |
| --- | --- |
| On by default? | No. Opt-in (`ScanRequest.throttling`), because it adds one page load per page and the slow loads take seconds. |
| Time budget | +30 s (`THROTTLE_EXTRA_DEADLINE_MS`) only when on, added the same way as `RESILIENCE_EXTRA_DEADLINE_MS`. The pass stops at the page cap or the deadline and says so under Coverage. |
| Profiles | One built-in profile to start: `slow_4g` (latency 150 ms, 200 KB/s down and up, CPU 4x slower; Lighthouse's "Slow 4G"). Numbers live in one constant so they can be tuned or extended later. |
| Page cap | At most 5 pages per run, taken in crawl order, so the cost stays bounded. |
| Wording | Findings say "possible problem". Timing depends on the machine running the scan, so a finding is a hint to check by hand, not proof. |
| Runtimes | Both. The `chrome.debugger` check passed, so the in-browser runtime can run it too; `throttling_unavailable` is only reported if the debugger could not be attached to the scan tab. |

## How it works

```
Crawl (BFS)  ->  per page: baseline load metrics (already collected)
     |
Throttled pass (serial, after the failure pass, within budget)
  per page (max 5):
     fresh page + CDP throttle -> load -> same metrics + probe -> compare with baseline
     |
Findings (SLOW_NETWORK) and coverage notes
```

CDP commands, both on the page's own session:

- `Network.emulateNetworkConditions` with `offline: false`, `latency`, `downloadThroughput`, `uploadThroughput`.
- `Emulation.setCPUThrottlingRate` with `rate`.

Both are reset at the end of each page, and the throttled page is always closed afterwards, so throttling cannot leak into later checks. The existing network policy handler in `crawlNetwork.ts` stays the only code that talks to the site; throttling only slows what it lets through.

## Verified

A spike with a real Chromium and a local server (a 100 ms blocking script plus a 300 KB fetch) gave:

| Mode | Load until the fetch finished |
| --- | --- |
| No throttling | 152 ms |
| `slow_4g` values above | 6978 ms |

So the commands apply on Playwright's CDP session and have a large, measurable effect.

The same page through `chrome.debugger`, run inside the built extension's service worker on a background tab:

| Step | Load until the fetch finished |
| --- | --- |
| Baseline | 206 ms |
| `Network.emulateNetworkConditions` + `Emulation.setCPUThrottlingRate` + `Network.setCacheDisabled` (all accepted) | 7013 ms |
| After resetting all three | 161 ms |

So both runtimes can do it, and resetting restores normal speed on the reused tab. The in-browser Deep scan reuses one background tab, so it must always reset in a `finally` before the next page.

## Companion: how the network is slowed

The first plan used CDP `Network.emulateNetworkConditions` on both runtimes. A spike showed that it does nothing in the companion: Deep scan answers every browser request through its own policy handler (`route.fetch`, then `route.fulfill`), so the response never goes through the browser's network stack (39 ms without and 14 ms with the setting). The companion therefore holds each response back inside that handler instead (`server/scan/networkShaper.ts`):

- All responses share one pipe, so bytes queue at the profile's throughput; each response also pays the latency once, in parallel with the others.
- It is switched on only while a throttled load runs (`setNetworkShaping`) and is never active for the crawl or the failure pass.
- CPU slowdown still comes from CDP (`Emulation.setCPUThrottlingRate`) and is reset before the page is probed.
- The in-browser runtime has no such handler, so it keeps using the CDP network command that step 1 verified.

The pass loads each page twice, a normal load and a throttled one, both fresh and measured the same way (navigation start until the network is quiet, capped), rather than comparing against the timing of the crawl visit. A throttled load that is still not loaded after the full 15 s (`THROTTLE_LOAD_LIMIT_MS`) is a `slow-load` finding that says so and names the request it was waiting on, provided the normal load was quick. It is `throttling_skipped` only when the wait was cut short by the scan's own time budget or the page could not be inspected.

## Pages that never finish loading

If the slow load is still not loaded when the full 15 s limit ends, `evaluateThrottleRun` files `slow-load` with the time waited, the normal load time and the request it was waiting on (evidence is capped at 140 characters, so the message is short). Guards against wrong findings:

- The limit counts only when the wait got all 15 s. If the scan's time budget cut it short, the result is still `throttling_skipped`.
- The normal load must have been quick (the slow wait must exceed 3 times it); otherwise the page is just slow everywhere and the result is skipped.
- A timeout never counts as the normal load.

Fixture: `/slow-document` (a 4 MB script that takes about 20 s at 200 KB/s). Both runtimes are covered by e2e.

## In-browser runtime

The orchestration (page cap, time budget, comparing and filing results) is one shared function, `runThrottleLoop`; each runtime only supplies how to load a page once.

- **Network:** the browser's real network stack is slowed with `Network.emulateNetworkConditions`. The HTTP cache is switched off for both loads, because the browser cache would otherwise make the second load look fast. (The companion serves everything itself, so it has no such cache.)
- **CPU:** `Emulation.setCPUThrottlingRate`, lifted before the page is probed. Everything is also reset in a `finally`, and detaching the debugger clears it as a last resort. If either command is refused the page is skipped rather than judged without throttling.
- **Load time** is measured until the tab reports it has finished loading (the load event), not until the network is quiet as in the companion. Each runtime compares only with its own normal load, so the two numbers are not interchangeable.
- **Slowest request** comes from `Network.requestWillBeSent` and `loadingFinished`; a request still running when the tab finished loading is named as unfinished.
- **Third-party requests are not blocked** in the in-browser scan, so its throttled loads include them, unlike the companion's.
- Live extension e2e: `/heavy` is flagged (about 11 s against well under a second) and `/resilient` is left alone.

## Fixtures

A layout shift that happens on a normal load too is correctly ignored, because every rule compares with the page's own normal load. Two first attempts at a throttle-only shift (an image without reserved space, and a script that inserts a banner) shifted just as much on the normal load in headless Chrome, so the rule rightly stayed quiet. `/slow-banner` instead mirrors a real pattern: a "taking longer than usual" notice that appears only when the page is still loading after 1.5 s.

When a request is still running when the scan stops waiting, the evidence names it as "still loading" instead of the slowest finished request, which would be misleading.

## What it reports

Rules are deliberately few and relative to the baseline, so a slow scan machine does not create findings on its own.

| Signal | Result |
| --- | --- |
| Load takes more than 3x the baseline and is over 8 s under throttling | FAIL `slow-load`, profile severity. Evidence names the slowest request path and its size. |
| A visible-content probe that matched at baseline is missing after the load settles (blank page, or a spinner that never goes away) | FAIL `slow-stuck`. |
| Layout shift under throttling rises by at least 0.1 over baseline | FAIL `slow-layout-shift`, reusing the existing culprit detection. |
| None of the above | PASS `slow-ok`. |

Page text never leaves the browser; probes return counts only, as in failure simulation. Evidence names redacted request paths and numbers.

## Contract changes

- `CheckType`: `Throttling`. `IssueCategory`: `SLOW_NETWORK` (medium in every profile; a profile may raise it later).
- `ScanRequest.throttling?: { profiles: ThrottleProfileId[] }`; absent or empty means off. Parsed in `validate.ts` like `resilience`.
- `clampScanBudgets` adds `THROTTLE_EXTRA_DEADLINE_MS` for deep when it is on.
- Coverage codes: `throttling_skipped` (page could not be inspected, or the budget ran out), `throttling_unavailable` (runtime cannot do it).
- UI: checkbox "Test on slow network (experimental)" next to the failure simulation one. CLI: `--throttle slow_4g`.

## Implementation steps

1. ~~Live check of both CDP commands through `chrome.debugger`~~ Done, see Verified.
2. ~~Contracts, validation, budget clamp, coverage codes.~~ Done: `ScanThrottling`, `THROTTLE_PROFILES`, `parseThrottling`, `SLOW_NETWORK` severity in every profile, rule ids and report labels, with tests in `throttlingRequest.test.ts`.
3. ~~Pure evaluator `src/scan/checks/throttleEvaluator.ts` with unit tests for every rule and for the PASS case.~~ Done: `evaluateThrottleRun` takes a baseline and a throttled `LoadSample` (load ms, probe counts, CLS and its target) plus the slowest request; a page that could not be inspected gives `throttling_skipped` instead of a result. A busy indicator that is still showing also counts as `slow-stuck`, and content loss of 90% or more is `high`.
4. ~~`server/scan/throttlePass.ts` and the crawler wiring, after the failure pass.~~ Done, with one change to the plan described under "Companion: how the network is slowed".
5. ~~Fixture routes and a Playwright e2e~~ Done: `/heavy` (`slow-load`), `/slow-spinner` (`slow-stuck`), `/slow-banner` (`slow-layout-shift`) and `/resilient` (`slow-ok`). The e2e also checks the feature is off by default and that nothing is written. See "Fixtures" below for a trap we hit.
6. ~~Form checkbox, store field, CLI flag, docs section~~ Done: checkbox `scan-throttling-checkbox`, `throttlingEnabled` in the store, `--throttle slow_4g|all`, and a section in `exploratory-scan-implementation.md`. The in-browser scan says it skipped the test (live extension e2e).
7. ~~In-browser runtime~~ Done: `browserThrottlePass.ts` runs the same loop (`throttleLoop.ts`, shared with the companion) on the crawler tab through CDP. See "In-browser runtime" below.
8. ~~Real-site trial~~ Done, see "Real-site trial" below.

## Real-site trial

Run on two public demo sites with `--throttle slow_4g`, 3 pages at most (GET only):

| Site | Result |
| --- | --- |
| httpbin.org | 2 pages PASS `slow-ok` (1.3 s against 0.8 to 1.0 s normally), repeated twice. The first two attempts failed before the pass started because httpbin did not answer the normal crawl in time, which is that site being flaky, not the pass. |
| petstore.swagger.io | `throttling_skipped`: its page needs a 1.5 MB script, a 250 KB script and a 155 KB stylesheet, which take about 38 s at 50 KB/s, so the page cannot start within the 15 s limit. |

After retuning `slow_4g` to 150 ms and 200 KB/s the same two sites gave:

| Site | Result |
| --- | --- |
| petstore.swagger.io | FAIL `slow-load`: 12.4 s on the slow connection against 3.2 s normally; slowest `/swagger-ui-bundle.js` (1475 KB). It was `throttling_skipped` at the old speed. |
| httpbin.org | `/` FAIL `slow-load`: 14.7 s against 2.8 s; slowest is its 1.6 MB `swagger-ui-bundle.js`. `/forms/post` and `/headers` PASS `slow-ok` (about 1.0 s against 0.8 s). |

Both FAILs name a real 1.5 MB script that the page needs before it shows anything, so they are reasonable "possible problem" findings, and the small pages stay quiet. Still only three distinct pages, so the thresholds are not tuned on a wide sample.

What the first trial (old numbers) showed:

- **The profile was mislabeled, and has been retuned.** The first numbers (400 ms, 50 KB/s) are Chrome's "Slow 3G" preset, at which most real pages never finish loading, so the pass measured "unusable" rather than "slow". `slow_4g` is now 150 ms and 200 KB/s, like Lighthouse's "Slow 4G". The fixtures were enlarged to match (`/heavy` 2.2 MB, `/slow-spinner` 3.5 MB, `/slow-banner` 400 KB), and the figures in the Verified section above are from the older numbers.
- **A page that could not load within the limit was reported as skipped.** For a user that is the worst slow-load result, so it is now a finding ("was still loading after 15.0s"), see "Pages that never finish loading" below.
- **Blocked third-party requests make pages look lighter.** httpbin's real page pulls assets from other origins, which the scan blocks, so its throttled load is cheaper than a real visitor's.
- **No false alarms** in the cases that did run, but only two pages were measured, so the thresholds (3x, 8 s, 0.1) are not tested on real data yet.

## Wider trial on public demo sites (threshold check)

Companion Deep scan, GET only, up to 3 pages per site, `--throttle slow_4g --offline --faults all`.

| Site | Pages | Slow 4G result | Offline result |
| --- | --- | --- | --- |
| quotes.toscrape.com | 3 | all PASS | all PASS |
| books.toscrape.com | 3 | all PASS | all PASS |
| demo.playwright.dev/todomvc | 1 | PASS | PASS |
| example.com | 1 | PASS | PASS |
| the-internet.herokuapp.com | 3 | all slow-load FAIL: 8.3-8.8 s against 2.6-2.9 s normally, slowest asset is a ~460 KB `jquery-ui.js` | all PASS |

Reading: the four small or light sites produced no findings, and the only FAILs were the three pages of one site, all just over the 3x ratio and the 8 s floor, with a real heavy script named as the cause. That is the intended behaviour, so **no threshold was changed**. The sample is still small (five sites, nine pages), so the floor and the ratio are supported by the data, not proven by it. The offline pass passes everywhere here because these are static pages; it says little about them, but it raised no false alarm. No fault findings appeared on these sites because they make no XHR/Fetch GET calls.

## Limits

- Timing is relative to the machine that runs the scan, which is why the rules compare against the baseline and need an absolute floor as well.
- CPU throttling slows the scan's own probes too, so probes run after the throttle is lifted.
- Only the page's own requests are shaped; third-party calls are blocked by the approved-origin model, so their slowness is not tested.
- Cached assets make a second load look fast, so the throttled load disables the cache for that page.
