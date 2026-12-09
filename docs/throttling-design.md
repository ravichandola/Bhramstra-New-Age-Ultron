# Slow network and CPU pass for Deep scan

Status: design; steps 1 to 6 are done for the companion (the pass, e2e for every rule, form checkbox, store, CLI flag and docs). The in-browser runtime does not run the pass yet; it reports `throttling_unavailable`. The pass itself is not implemented yet.

## Goal

Find pages that work on a fast office connection but break or crawl for real users. Deep scan reloads each page once under a slow network and a slower CPU, then compares that visit with the normal one.

It follows the shape of [failure simulation](./fault-injection-design.md): an opt-in extra pass that runs after the normal crawl, inside the browser, so the scan stays read-only.

## Decisions

| Question | Decision |
| --- | --- |
| On by default? | No. Opt-in (`ScanRequest.throttling`), because it adds one page load per page and the slow loads take seconds. |
| Time budget | +30 s (`THROTTLE_EXTRA_DEADLINE_MS`) only when on, added the same way as `RESILIENCE_EXTRA_DEADLINE_MS`. The pass stops at the page cap or the deadline and says so under Coverage. |
| Profiles | One built-in profile to start: `slow_4g` (latency 400 ms, 50 KB/s down and up, CPU 4x slower). Numbers live in one constant so they can be tuned or extended later. |
| Page cap | At most 5 pages per run, taken in crawl order, so the cost stays bounded. |
| Wording | Findings say "possible problem". Timing depends on the machine running the scan, so a finding is a hint to check by hand, not proof. |
| Runtimes | Both. The `chrome.debugger` check passed, so the in-browser runtime can run it too; `throttling_unavailable` stays only as a fallback if a command is refused on some Chrome version. |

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

The pass loads each page twice, a normal load and a throttled one, both fresh and measured the same way (navigation start until the network is quiet, capped), rather than comparing against the timing of the crawl visit. A throttled load that cannot start within 15 s is reported as `throttling_skipped`, not as a slow page.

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
7. In-browser runtime: run the pass through `chrome.debugger` (verified in step 1) instead of reporting `throttling_unavailable`.
8. Real-site trial on the same demo sites, reported honestly with the noise we see.

## Limits

- Timing is relative to the machine that runs the scan, which is why the rules compare against the baseline and need an absolute floor as well.
- CPU throttling slows the scan's own probes too, so probes run after the throttle is lifted.
- Only the page's own requests are shaped; third-party calls are blocked by the approved-origin model, so their slowness is not tested.
- Cached assets make a second load look fast, so the throttled load disables the cache for that page.
