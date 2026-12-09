# Failure simulation (resilience testing) for Deep scan

Status: implemented (engine, API field, UI checkbox, CLI flag, tests). Extra fault kinds and the in-browser runtime are not.

## Goal

Find pages that break when a first-party API fails. Deep scan loads a page, remembers which API calls it made, then reloads the page once per call with that call failing, and compares the result with the baseline visit.

The scan is read-only and stays that way: failures are simulated inside the browser, so a faulted request never reaches the site.

## Decisions

| Question | Decision |
| --- | --- |
| On by default? | No. Opt-in (`ScanRequest.resilience`), because it adds page loads and deliberately breaks pages. Absent or an empty `faults` list means off. |
| Time budget | A Deep scan gets +30 s (`RESILIENCE_EXTRA_DEADLINE_MS`) only when it is on. The pass also stops at the load cap or deadline and says so under Coverage. |
| Expectations per site | Heuristics only for now. Target profiles may declare "this API failing must show `[data-testid=...]`" later. |
| Runtimes | Both. The companion answers faults with `context.route`; the in-browser scan uses CDP `Fetch` (XHR/Fetch, request stage) and answers every matching GET itself, so a faulted request never reaches the server. `resilience_unavailable` is reported only if the debugger transport is missing. |

## How it works

```
Crawl (BFS)  ->  per page: baseline probe, first-party GET API calls, baseline exceptions
     |
Failure pass (serial, after interaction checks, within budget)
  per page, per endpoint (max 3), per fault kind:
     fresh page + page.route(fault) -> load -> probe -> compare with baseline
     |
Findings (FAULT_HANDLING) and coverage notes
```

Verified against real Playwright and Chromium before building:

- A page-level `route` can answer a request (`fulfill` or `abort`) and call `route.fallback()` for everything else.
- Faulted requests never reach the server. Non-faulted requests continue into the scan's own policy handler in `crawlNetwork.ts`, which stays the only code that talks to the site. The policy handler is unchanged.
- The HTTP cache does not bypass the fault.

## Fault kinds

| Kind | Effect |
| --- | --- |
| `http_500` | Answered in the browser with HTTP 500 and a small JSON body. |
| `network_error` | The request is aborted. |
| `empty_body` | The request is answered with HTTP 200 and an empty JSON body. |

Both need no real response. `empty_body` was added later: the API answers HTTP 200 with nothing, which breaks code that parses JSON without checking (`Unexpected end of JSON input`). A timeout kind was considered and left out: real apps wait 10-30 s and the scan cannot, and a request that hangs and then fails looks the same to the page as `network_error`. Malformed JSON and slow responses are not built.

## Which requests

First-party `xhr` and `fetch` GET requests that returned 2xx during the baseline visit, deduplicated by redacted path (so `/api/items/1` and `/api/items/2` are one endpoint). At most 3 per page and 18 page loads per run. Documents, auth gates and denied routes are never faulted. Write endpoints are already blocked by the GET/HEAD policy, so failure paths behind a POST (checkout, for example) are out of scope.

## Judging the result

The question "was that handled well?" has no certain answer, so the rules are conservative:

| Observation, compared with the baseline | Result |
| --- | --- |
| A new uncaught exception or unhandled rejection | FAIL `fault-exception`, profile severity |
| 90% or more of the visible text gone and no error message appeared | FAIL `fault-content-loss`, high |
| 50% or more gone and no error message appeared | FAIL `fault-content-loss`, profile severity |
| An error message appeared (alert, live region, error-sounding short text) | PASS `fault-handled` |
| Content kept and nothing thrown (the failing call did not matter) | PASS `fault-handled` |

The content comparison needs at least 200 characters of baseline text; smaller pages are only checked for exceptions. The probe (`src/scan/resilienceProbe.ts`) returns counts only (text length, interactive elements, error UI, busy indicators). Page text never leaves the browser, and evidence names only the redacted API path, for example `When GET /api/products returns HTTP 500: possible problem, uncaught TypeError at /assets/app.js:12:5`.

## Code

- `src/scan/checks/faultEvaluator.ts`: pure judging rules.
- `src/scan/resilienceProbe.ts`: in-page counts.
- `server/scan/faultInjection.ts`: fresh page, `page.route` layer, load, compare. Run as phase 3 of `server/scan/crawler.ts`.
- Contracts: `FaultKind`, `ScanResilience`, `FAULT_HANDLING`, `FaultInjection`, `resilience_skipped`, `resilience_unavailable`.

## Known limits

- Heuristics can misjudge. A page may legitimately show less when an API fails, and a visible error word in normal content can be counted. The conservative thresholds and the "content kept and nothing thrown passes" rule are there to limit false positives; real sites will show how well that works.
- Baseline and faulted loads can differ for reasons unrelated to the fault (animation, rotating content).
- Pages that never call a first-party API are skipped, and the run says so.

## Next

1. Extra kinds (timeout, empty body, malformed JSON, slow) and retry-storm detection.
2. Optional: the in-browser runtime through the `Fetch` domain, after a spike on whether `chrome.debugger` supports it.
