# Exploratory Scan

Exploratory Scan is Bhramastra’s on-demand QA audit for web applications. From the Chrome side panel, a tester can inspect the page already open in Chrome or launch a bounded crawl of an approved test target in a separate Playwright browser. Both modes produce a report with findings, evidence, and reasons for skipped or restricted checks.

## Why it exists

Manual exploratory testing is valuable for following user journeys, noticing unexpected behavior, and deciding what to investigate next. Many preliminary checks are repeatable. For example, a tester can verify that images load, inputs have labels, a catalog route renders, and a help dialog opens. Performing those checks on every build takes time and makes it harder to compare what was checked across runs.

Scan automates that first pass. It gives testers a way to spot common regressions early, gives developers a page or element to investigate, and gives release reviewers a record of what the run covered. Bhramastra’s recorder still captures the actions and checkpoints of a tester-led session. Scan evaluates the configured rules directly and saves a separate report.

| Use case | What the team gets |
| --- | --- |
| Smoke test a changed page during development | A quick review of visible images, form labels, and applicable domain checks while staying in the active tab. |
| Verify related routes after a deployment | A repeatable, bounded check of approved pages, document responses, and first-party runtime errors in a fresh browser context. |
| Triage a regression | A finding with the route, rule, severity, affected element or endpoint, and the evidence the scan can safely include. |
| Record release evidence | An export showing which checks passed, where failures occurred, and which checks were skipped or restricted. |
| Check a fix | A repeat run using the same seed, domain profile, target profile, and budget so comparable findings can be reviewed. |

## Choose a mode

| | Quick audit | Deep scan |
| --- | --- | --- |
| Use it when | You want immediate feedback on the page open in Chrome. | You want to inspect related routes and capture navigation or runtime behavior. |
| Browser | The active HTTP(S) tab in Chrome, with its current page and session state. | A fresh browser context through the companion, or a background tab in Chrome when there is no companion. |
| Inputs | Domain profile, optional configured target, and a scope preset. | Seed URL, domain profile, configured target or approved read-only seed, and a page limit. |
| Reach | One top-level page. With **Page + up to 4 link checks** it adds up to four anonymous link probes, against the matching target or, when none matches, a read-only profile for the open tab's own origin (login, checkout, account and similar paths are never probed). | Five or 15 page attempts from the side panel, including the seed, within route, depth, and time limits. |
| Observations | DOM state, image loading, labels, and applicable domain markers. Link probes report HTTP reachability. | Rendered pages, document status, redirects, first-party XHR and fetch failures, console error events, and uncaught exceptions during the observation window. |
| UI actions | One eligible fixture check, if explicitly selected. | Declared fixture checks run serially for a matching target. The read-only seed profile disables these actions. |
| Setup | Loaded Chrome extension with access to the active site. | None. The [companion](./install.md) adds a fresh isolated browser. |
| Timing | Five-second default run budget. | A 55-second default runner budget. The browser suite checks the 15-page reference fixture against a 60-second target. |

The time budgets guide scheduling and timeouts. An operation already in flight or browser cleanup can affect the time at which the final status appears. Timings on the reference fixture apply to that fixture.

```mermaid
flowchart LR
  Tester["Tester"] --> Panel["Scan tab in the Chrome side panel"]
  Panel <-->|"Start, status and cancel"| Worker["Extension worker"]
  Worker <-->|"Top-frame snapshot"| Quick["Quick in the active Chrome tab"]
  Worker -.->|"no companion"| Browser["Deep in a Chrome background tab"]
  Worker <-->|"Loopback job API"| Companion["Local companion"]
  Companion <-->|"Job execution and progress"| Deep["Deep in a fresh Playwright context"]
  Quick -.-> Rules["Shared domain checks"]
  Deep -.-> Rules
  Worker <-->|"Persist and restore results"| Store["Sanitized run snapshots in IndexedDB"]
  Panel --> Report["Working Summary, Issues and Coverage"]
  Report --> Files["JSON, Markdown and HTML exports"]
```

## Run your first scan

### Set up the reference fixture

Build and load Bhramastra in Chrome, then start the reference app from the repository root. [Extension installation](./testing-and-deployment.md#build-outputs-and-installation)

```bash
pnpm scan:fixture
```

Open `http://127.0.0.1:4174/` in Chrome. The fixture deliberately includes broken and delayed images, forms with different label states, and controlled examples of redirects and UI interactions. Those cases make it possible to verify both findings and coverage behavior.

### Run a Quick audit

1. Open Bhramastra and select **Scan → Quick audit**.
2. Check **Active tab target**. Switch to the intended tab and use **Refresh** if needed.
3. Choose **Generic**. For the first pass, leave **Quick scope** on **Current page only**.
4. Click **Start Exploratory Scan**. Review **Issues Detected** for the fixture’s broken image and form-label finding. Check **Coverage & Restrictions** for pending or placeholder images.
5. To try the other checks, select **QA Fixture · Generic** and **Page + up to 4 link checks**. When the fixture checkbox appears, you can opt in to its help-dialog check.
6. Open **Export → Scan Report**, choose a file format, then click **Export** to download the file and open a copyable preview.

### Run a Deep scan from Chrome

Deep scan works as installed: with no companion it runs inside Chrome. To run it in a separate browser, [install the companion](./install.md) (the panel connects by itself), or start one by hand from this repository:

```bash
pnpm exec playwright install chromium
pnpm scan:companion
```

For a companion started by hand:

1. Open **Scan → Deep scan → Settings**.
2. Enter the loopback URL and pairing token printed by the companion. The default URL is `http://127.0.0.1:4179`. Click **Save & check companion** and confirm the panel says **Companion ready**.
3. Set **Target seed URL** to `http://127.0.0.1:4174/`, or use **Use active tab** to fill it from Chrome.
4. Select **Generic**, **QA Fixture · Generic**, and **5 pages** for the first run. Use **15 pages** to reach more of the fixture’s diagnostic routes.
5. Start the scan. The progress card shows attempted pages and the current stage. Use **Cancel** if you want to stop further work and review the results available so far.

The generated token lasts for the current companion process. Pair again after a restart when using a generated token. For a recurring local setup, set `BHRAMASTRA_COMPANION_TOKEN` to a private token and `BHRAMASTRA_EXTENSION_ORIGIN` to the intended `chrome-extension://<id>` origin. If the companion port is occupied, set `BHRAMASTRA_COMPANION_PORT` and use the URL it prints. Keep the token in the companion configuration and the extension settings.

### Run the same Deep fixture from the CLI

With Chromium installed and the fixture running, use the CLI to export both report formats.

```bash
pnpm scan:cli --url http://127.0.0.1:4174/ \
  --domain generic --target local-fixture-generic --max-pages 5 \
  --out-json reports/scan.json --out-md reports/scan.md
```

The CLI prints JSON and writes files when output paths are supplied. Use `--no-interactions` for a passive run on the configured fixture. A run can report failed checks and still exit successfully. A run whose execution status is `failed` exits with code 1. For automated triage, examine the JSON run status, coverage, and failed check counts.

## How Quick works

```mermaid
sequenceDiagram
  actor Tester
  participant Panel as Scan tab
  participant Worker as Extension worker
  participant Page as Active tab content script
  participant Store as IndexedDB

  Tester->>Panel: Start Quick audit
  Panel->>Worker: Start request for the active tab
  Worker->>Store: Create run with a deadline
  Worker-->>Panel: Return run ID and initial snapshot
  Worker->>Page: Request bounded top-frame observations
  Page-->>Worker: Return scoped page snapshot
  Worker->>Worker: Verify scope and evaluate domain rules
  opt Tester enabled the declared fixture control
    Worker->>Page: Run the one declared fixture action
  end
  opt Tester selected approved link probes
    Worker->>Worker: Probe approved links with HEAD
  end
  Worker->>Store: Save sanitized results and coverage
  Panel->>Worker: Poll run snapshot
  Worker-->>Panel: Return saved progress or terminal report
```

1. **Bind the page.** The worker resolves the active HTTP(S) tab and captures its tab ID, origin, and top document when Chrome supplies a document ID. It addresses the top frame, verifies the returned scope, and can inject the existing content script once if the receiver is missing. A navigation, closed tab, or missing permission can produce a coverage reason or stop the audit.
2. **Inspect a bounded snapshot.** The snapshot contains observations about links, images, form controls, interactive elements, and configured markers. A relevant image that fails to load is a finding. A pending lazy image or a placeholder has a separate coverage outcome. The DOM audit reports the document HTTP status as unavailable.
3. **Apply optional checks.** The worker probes up to four approved same-origin links with anonymous `HEAD` requests. It stops at redirects and auth gates and records those probes as restricted. A route that rejects `HEAD` is skipped. If the tester opts in to an eligible fixture action, the scanner checks one declared control and its expected UI effect. It skips that action when the tab is bound to an active or paused recording.
4. **Save progress and results.** The worker saves the DOM result and then any completed link probes. The panel reads the latest run snapshot. A canceled or partial run can still contain findings.

[Quick runner](../src/scan/quick.ts) · [Content script](../src/entrypoints/content.ts) · [DOM snapshot collector](../src/scan/domSnapshotCollector.ts)

## How Deep works

```mermaid
flowchart TD
  Start["Submit seed URL, profile and page limit"] --> Scope{"Seed matches the runner policy?"}
  Scope -->|No| Reject["Show the target rejection"]
  Scope -->|Yes| Browser["Create isolated Chromium context"]
  Browser --> Seed["Add the seed at depth 0"]
  Seed --> Visit["Visit next approved route and observe telemetry"]
  Visit --> Evaluate["Evaluate rendered state, response and domain rules"]
  Evaluate --> Record["Save observations and add eligible links to the queue"]
  Record --> More{"More approved routes within budget?"}
  More -->|Yes| Visit
  More -->|No| Fixture{"Fixture actions configured and time available?"}
  Fixture -->|Yes| Action["Verify declared UI effects serially"]
  Fixture -->|No| Report["Finalize report and coverage"]
  Action --> Report
```

1. **Validate the request.** The companion checks the submitted URL and target policy before starting Chromium. The seed must be allowed by the selected target or the companion’s approved read-only configuration. The seed is the first page attempt.
2. **Discover and bound the crawl.** The crawler inspects the seed first and adds eligible discovered links to a breadth-first queue. It deduplicates routes using normalized URLs and profile-approved query keys for page identity. The report uses a separate sanitized display URL. The crawl bounds page attempts, queue size, depth, per-page work, and redirects. The side panel uses depth 3 by default.
3. **Observe navigation and runtime behavior.** Deep subscribes to relevant Playwright events before navigating. It waits for `domcontentloaded` and a bounded app-readiness signal if configured. The document response and known page markers help distinguish HTTP errors from a soft 404. Expected login gates are reported as restricted. Deep records HTTP failures for observed first-party XHR and fetch responses separately from transport failures. Console and exception findings record the event category and a recognized error class where available.
4. **Verify approved UI effects.** On a configured fixture, the runner can open a dialog or accordion, toggle a filter, or verify an expected test search state. It checks that a control is visible, enabled, uniquely identified, and still on the expected route. A declared interaction that runs without producing its expected effect can yield `DEAD_BUTTON`.
5. **Finalize the run.** The runner returns completed observations, marks the terminal status, and closes the browser context. Limits or cancellation can leave part of the target uninspected.

### Network and session boundaries

Deep routes approved `GET` and `HEAD` requests through its policy checks. Document navigations use approved route patterns. Subresources and background HTTP requests are constrained by origin, method, and denied routes. Redirect destinations are evaluated before following them. Browser traffic outside that routing path is sent to a local proxy that rejects those requests. Service workers and WebSockets are blocked in the Deep context.

The fresh context has its own cookies and storage. A test environment that requires authentication can use a local Playwright storage state file with the CLI’s `--storage-state` option. Keep this file out of the repository and reports. Use disposable, write-restricted fixtures for interaction checks. The runner’s browser policy complements the test environment’s server-side write restrictions.

[Deep crawler](../server/scan/crawler.ts) · [Network policy](../server/scan/crawlNetwork.ts) · [CLI](../server/scan/cli.ts)

## Domain profiles and target profiles

A **domain profile** determines the reusable rules and restricted operations. A **target profile** describes the application under test, including allowed origins and routes, readiness and not-found markers, selectors, and the fixture actions and outcomes the runner can verify. Choosing E-commerce or Banking alone supplies the domain rules. Site-specific checks require a matching target profile with the necessary selectors and expectations.

| Domain | What the built-in fixture demonstrates | Examples of restricted operations |
| --- | --- | --- |
| **Generic** | Image and link health, form labels, route errors, and known dialog or tab behavior. | Form submission, sign-out, account changes, and unknown controls. |
| **E-commerce** | Category and product pages, required product image and price elements, valid zero prices, known and empty search results, filters, and a simulated cart. | Checkout or payment actions, order placement, and account or address deletion. |
| **Banking** | Public and policy pages, field labels, an expected login gate, first-party API failures, and a configured rate disclosure accordion. | Transfers, bill payment, beneficiary changes, mandate approval, credential or PIN submission, and sign-out. |

The repository includes target profiles for the local reference fixture. For a different application, use passive Quick inspection or configure Deep for an explicitly approved test origin. The companion operator can list approved test origins in `BHRAMASTRA_ALLOWED_ORIGIN`. Choose **Seed origin (read-only, no fixture actions)** for eligible routes without a matching target profile. Extending a fixture profile requires reviewed routes, selectors, and expected outcomes. The approved origin constrains where the scanner can operate. The target profile’s route and control rules constrain what it can test there.

[Domain profiles](../src/scan/profiles/domains.ts) · [Target profiles](../src/scan/profiles/targets.ts)

## Browser diagnostics (Deep)

Alongside the DOM and HTTP checks, Deep reads what Chrome itself knows about each page over the Chrome DevTools Protocol. Four groups can be switched off under **Scan → Deep scan → Browser diagnostics**, or with `--skip-diagnostics` on the CLI. A group that is off adds no findings and no coverage notes, and its data is not collected.

| Group (CLI name) | Findings it adds | Category |
| --- | --- | --- |
| Performance budgets (`performance`) | DOM size, event listener count, unused JavaScript and CSS, and Cumulative Layout Shift with the element that shifted most | `PERFORMANCE_BUDGET` |
| Browser-reported issues (`browser-issues`) | CSP violations, mixed content, cookie and CORS problems, deprecations | `BROWSER_ISSUE` |
| Network and security headers (`network`) | Missing CSP, `X-Content-Type-Options`, clickjacking protection, and HSTS on HTTPS; heavy, uncompressed, uncached or slow responses (streams such as server-sent events, WebSockets and media are left out of the slow-request check) | `SECURITY_HEADER`, `NETWORK_BUDGET` |
| Accessibility (`accessibility`) | Unnamed buttons and links, images without alt text, empty or skipped headings, duplicate landmarks | `A11Y_VIOLATION` |

Console errors and uncaught exceptions (including unhandled promise rejections) are always on. They report the script location as `at /path/app.js:12:5` and never the page's message text.

```bash
pnpm scan:cli --url http://127.0.0.1:4174/ --skip-diagnostics performance,a11y
```

Thresholds live on each domain profile's `perfBudget`. Each group lists at most 10 findings per page and notes any overflow under **Coverage & Restrictions**. The same finding on several pages appears once in **Issues Detected**, with the affected pages listed. Per-page results still show every occurrence.

Deep runs in two runtimes, both over the same collectors and evaluators. The Playwright companion supports every group. The in-browser (zero-setup) runtime uses `chrome.debugger` and supports every group except unused JavaScript, because Chrome does not expose the Profiler domain to extensions; it reports that under Coverage rather than passing it. The in-browser runtime reuses one background tab for all pages, so its collectors are reset before each navigation. Chrome's own "navigation entry marked skippable" notice is ignored there, because the crawler's tab navigation causes it, not the site.

[CDP evaluators](../src/scan/checks/cdpEvaluators.ts) · [CDP collectors](../src/scan/cdp/) · [Telemetry attach](../server/scan/cdpTelemetry.ts)

## Failure simulation (Deep, opt-in)

Switch on **Simulate API failures (experimental)** in the Deep scan form, or pass `--faults http_500,network_error,empty_body` (or `--faults all`) to the CLI. It is off by default because it reloads pages on purpose with something broken, and it gives the scan about 30 extra seconds.

After the normal crawl, Deep reloads each page once per first-party GET API call it saw, with that one call failing (HTTP 500, a network error, then an empty 200 response), and compares the page with its normal visit:

| What happened when the API failed | Result |
| --- | --- |
| A new uncaught error or unhandled rejection | Issue: uncaught error when an API fails |
| Most of the visible content disappeared and no error message appeared | Issue: content lost when an API fails (High if 90% or more is gone) |
| An error message appeared, or the page was unaffected | Passed |

Failures are simulated inside the browser, so nothing faulted reaches the site and Deep stays read-only. Findings name the API path, for example `When GET /api/products returns HTTP 500: possible problem, uncaught TypeError at /assets/app.js:12:5`; page text is never reported. Treat every FAIL as a possible problem worth checking by hand, not a confirmed bug: the rules are heuristics and cannot tell whether the failing call matters to real users. At most 3 APIs per page and 18 page loads per run are tried, and the report says when the budget cut the pass short. If the page never calls an API while it is set to fail, the report says so under Coverage instead of passing it. Reports from before this rule counted those as passes, so a newer report can show fewer passed checks for the same site.

It works in both runtimes: the in-browser scan injects the faults through CDP `Fetch`, answering each matching request itself so nothing faulted reaches the server. Failures behind a POST (checkout, for example) cannot be tested, because Deep never sends writes. See the [rules](./scan-resilience.md#api-failures) for the rules and their limits.

## Slow-connection test (Deep, opt-in)

Switch on **Test on a slow connection (experimental)** in the Deep scan form, or pass `--throttle slow_4g` (or `--throttle all`) to the CLI. It is off by default because it adds page loads that take seconds, and it gives the scan about 30 extra seconds.

After the crawl (and the failure simulation, if on), Deep loads up to 5 pages twice: once normally and once on a slow 4G connection (150 ms latency, 200 KB/s, like Lighthouse's Slow 4G) with a CPU four times slower. Both loads are measured the same way and compared, so a slow scan machine does not create findings by itself:

| What happened on the slow connection | Result |
| --- | --- |
| The page took more than 3 times its normal load time and more than 8 seconds, or was still loading after 15 seconds | Issue: load time on a slow connection (names the slowest request, or the one it was waiting on) |
| Most of the content was missing, or a loading indicator was still showing, once loading settled | Issue: content missing on a slow connection (High if 90% or more is gone) |
| Layout shift rose by at least 0.1 over the normal load | Issue: layout shift on a slow connection (names the element that moved) |
| None of the above | Passed |

Findings say "possible problem": timing depends on the machine that ran the scan, so check the page by hand before filing a bug. Only the site's own requests are slowed; third-party calls are blocked by the approved-origin rules and are not tested. A page that is still loading after 15 seconds on the slow connection (and loaded quickly normally) is reported as a slow page, naming the request it was waiting on. It is only reported as skipped under Coverage when the scan ran out of time before that limit, or the page could not be inspected.

It runs in both the in-browser scan and the local companion. In the browser the page's real network is slowed with Chrome's debugger and the HTTP cache is off for both loads; load time there is measured until the tab reports it has finished loading, so it is only compared with the same scan's own normal load. See the [rules](./scan-resilience.md#slow-network-and-cpu) for how each runtime slows the network and why.

## Connection-loss test (Deep, opt-in)

Switch on **Test losing the connection (experimental)** in the Deep scan form, or pass `--offline` to the CLI. It is off by default and gives the scan about 30 extra seconds.

After the crawl, Deep loads up to 5 pages, cuts the connection a moment after each has loaded, and watches it for 3 seconds:

| What happened when the connection was lost | Result |
| --- | --- |
| A new uncaught error appeared | Issue: uncaught error when the connection is lost (names where it came from) |
| Most of the visible content disappeared and no error or offline message appeared | Issue: content lost when the connection is lost (High if 90% or more is gone) |
| An offline or error message appeared, or the page was unaffected | Passed |

Findings say "possible problem". A page that does nothing until the user acts simply passes, so most static pages show "stayed usable"; the test is useful for pages that poll, retry or listen for the browser going offline. It runs in both the in-browser scan and the local companion. See the [rules](./scan-resilience.md#connection-loss).

## Read and act on the report

The three report sections answer different questions about the same run.

```mermaid
flowchart LR
  Run["Scan results"] --> Summary["Working Summary<br/>How much did we check?"]
  Run --> Issues["Issues Detected<br/>What failed and where?"]
  Run --> Coverage["Coverage and Restrictions<br/>What limited the inspection?"]
```

### Working Summary

Use this section to understand the run before reading individual findings. It combines page counts, check counts, and a badge for execution completeness.

| Panel metric | How to read it |
| --- | --- |
| **Inspected pages · Attempted** | `Attempted` is how many page visits the runner started. `Inspected` counts results recorded as DOM snapshots or rendered pages. A visit that ends at an expected login gate can count as attempted while remaining restricted. In Quick, the active page is the one page attempt. |
| **Reachable links · Probed** | Quick counts a link as reachable when the anonymous `HEAD` probe returns HTTP 2xx. `Probed` counts link attempts. Deep counts inspected pages reached by discovery with HTTP 2xx or 3xx. Read the page’s outcomes to see how it behaved. |
| **Checks passed · Failed** | These are rule outcomes, such as an image-load or form-label check. A single page can produce many outcomes. The totals count reported check entries, and each entry can have its own occurrence count. |
| **Pass rate** | `PASS ÷ (PASS + FAIL) × 100`, rounded to a whole percent. Skipped and restricted checks are excluded from the calculation. The panel shows a dash when there are no evaluated checks. |
| **Skipped · Restricted** | These are counts of check outcomes. Read **Coverage & Restrictions** for the reasons and for broader limits such as an iframe or a deadline. |
| **Complete · Partial · Failed** | The badge describes execution. **Complete** means the run finished within its configured scope, even if a check failed. **Partial** covers a run still in progress or one limited by deadline, navigation, cancellation, or interruption. **Failed** indicates the run itself failed. |

| Check outcome | Meaning |
| --- | --- |
| `PASS` | The inspected behavior matched the rule. |
| `FAIL` | The observed behavior violated the rule and appears under **Issues Detected**. |
| `SKIPPED` | The check could not be evaluated within the available scope, state, or time. |
| `RESTRICTED` | An authorization boundary or policy limited the check. |

### Page Results

Expand a page or link probe to see its URL, inspection state, HTTP status when known, duration, and counts for all four check outcomes. The expanded view lists the checks recorded for that attempt, with their target and expected or observed behavior. For a redirected Deep visit, the report can show both the requested URL and the URL reached. A stopped or restricted attempt remains visible with its available observations and coverage reasons.

### Issues Detected

This section lists the failed check entries, with High severity first, followed by Medium and Low. Each issue identifies the affected page and the target, such as an image selector, endpoint, route, or control. **Expected** describes the rule, and **Observed** records what the scan saw where that evidence is available. A badge such as **×2** means the same finding was observed twice and grouped into one issue entry.

| Issue category | Example |
| --- | --- |
| `HTTP_ERROR` | A route returns 500, a first-party request fails, or Deep detects a redirect loop. |
| `CONSOLE_ERROR` | The browser reports an error-level console event or an uncaught page exception. |
| `BROKEN_IMAGE` | A relevant image fails to load or arrives with zero natural width. |
| `DEAD_BUTTON` | A declared action runs, but its expected UI result never appears within the observation window. |
| `DOMAIN_RULE_VIOLATION` | A form input lacks an accessible label or a configured product price is invalid. |

For a broken image, use the issue’s page and selector to locate the element. The scan can report an image load failure with zero natural width. The developer can then inspect the corresponding image response to diagnose the cause. If the panel shows **No issues detected in evaluated checks**, review the summary and coverage to see how much evidence the run collected.

### Coverage & Restrictions

This section shows the affected page, check or reason, target, and what happened when that context was recorded. For example, an embedded-frame entry tells you how many frames the page contains and explains that the scan checked the main page while the separate documents inside those frames were outside its coverage. The same coverage reason on two pages is shown with each page’s details. Run-level events, such as the overall deadline, are marked separately. A coverage entry can describe a check, an element, a request, or a run-level event, so the totals here can differ from the summary’s skipped and restricted check counts.

| Coverage reason | Meaning | How to use it |
| --- | --- | --- |
| `lazy_image_pending` | The image was still pending when observation ended. | Check it after it comes into view or has had time to load. If it later finishes with a load failure, the image check can report a finding. |
| `auth_redirect` | A known sign-in gate or expected access restriction limited inspection. | If authenticated behavior is in scope, verify it separately with an approved test session. |
| `probe_head_fallback_disabled` | The server rejected the Quick `HEAD` probe. | Inspect the rendered route with Deep or manually if the page itself needs verification. |
| `blocked_request` | The Deep target policy blocked a request or redirect outside its allowed scope. | Review whether that destination is an approved dependency before changing the test target configuration. |
| `iframe_not_covered` or `shadow_dom_not_covered` | The scan observed content boundaries whose internals were outside the inspection. | Test those components separately if they matter to the user flow. |
| `deadline_exceeded` | A time limit curtailed part of the run. | Use the completed results and rerun a narrower scope for the work that remains. |

### Example from one Deep run

Suppose Deep attempted five pages and inspected four. The fifth reached an expected sign-in gate. The report contains 18 passes, two failed check entries, one skipped check, and one restricted check.

| Section | What it shows | What the tester learns |
| --- | --- | --- |
| **Working Summary** | **4 inspected out of 5 attempted**, with **90% pass rate** from 18 passes across 20 evaluated checks. | Four pages yielded inspectable results. Calculate the rate using the 18 passes and two failures. |
| **Issues Detected** | A High `HTTP_ERROR` on a first-party API that returned 500 and a `BROKEN_IMAGE` on an inspected page. | These are two observed failures to reproduce using the affected pages, targets, and evidence. |
| **Coverage & Restrictions** | `auth_redirect` for the fifth page and `lazy_image_pending` for an image still loading on an inspected page. | Authenticated behavior and the pending image’s eventual state still need coverage if they are in scope. |

### Share the results

The **HTML** export is written to be read in a review meeting: a verdict (Action required, Needs attention, Minor issues only, or No issues found; a partial run is never called clean), key numbers, an overall risk level (High, Medium, Low or none found) with the findings that set it and a confidence note, a severity and area overview with a heatmap, priority issues with why they matter and a suggested next step, and a list of what was not tested. The full evidence tables follow as an appendix. It is one self-contained file with Bhramastra branding and prints cleanly to PDF. The **Test script & steps** export has a matching HTML report with the steps, checkpoints, test data and a copyable Playwright script.

Use **Copy** on any item under **Issues Detected** or **Coverage & Restrictions** to copy that item’s page, check, and evidence as plain text. Open **Export → Scan Report**, choose a format, and click **Export** to download the latest report. JSON contains structured run, page, check, issue, and coverage records. Markdown and HTML include the per-page outcomes and contextual coverage details for sharing.

[Report model and serializers](../src/scan/report.ts) · [Scan report view](../src/features/scan/ScanReportView.tsx)

## Progress, cancellation, and recovery

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Running
  Queued --> Cancelled
  Queued --> Failed
  Running --> Completed: Work finishes within scope
  Running --> Partial: Deadline or navigation limits coverage
  Running --> Cancelled: Cancellation reaches the runner
  Running --> Interrupted: Worker or companion loses the job
  Running --> Failed: Execution prevents a useful result
```

The panel polls while the Scan view is open. Selecting **Cancel** requests cancellation and keeps the panel polling while the run is settling. The completed results already available remain useful. In Deep, an in-flight operation can take time to settle. The panel uses the companion’s response to confirm the cancellation.

The extension’s Dexie database saves sanitized snapshots with a run ID and increasing sequence number. Reopening the panel loads the latest available run and can resume viewing a Deep job that is still active on the same companion. The companion keeps jobs in memory. If it restarts and loses a job, the extension can show the locally saved results as **Interrupted**. Late snapshots cannot overwrite a terminal record. Clearing a manual recording leaves scan records in their separate table.

[Panel state](../src/store/useScanStore.ts) · [Scan storage](../src/storage/scanStore.ts) · [Dexie schema](../src/storage/db.ts)

## Coverage and privacy boundaries

- Both modes inspect the top document. The report can flag iframe and shadow DOM coverage limits. Lazy content and delayed activity can fall outside the observation window.
- Deep inspects routes discovered from the seed within the available scope. Routes that are unlinked, gated, outside the profile, or beyond the budget may remain unvisited.
- Third-party runtime behavior and workflows requiring restricted actions are outside the supported observations. Use the coverage record when comparing runs or deciding which manual checks to perform.
- Report URLs omit query strings, embedded credentials, and fragments. Known sensitive identifiers are redacted. Raw console and exception messages, cookies, request headers and bodies, test storage state, and the companion token are kept out of exported reports. Stored reports still identify the tested application and can include sanitized selectors and route information.
- Scan results describe observed QA behavior within the chosen scope. Treat them as evidence for triage and regression review alongside the team’s existing manual, end-to-end, accessibility, and security checks.

[Redaction](../src/scan/redact.ts) · [Shared scan contracts](../src/scan/contracts.ts)

## Companion API and maintenance

The side panel sends scan messages to the extension worker. The worker runs Quick locally and uses the paired loopback API for Deep. The companion validates the host, token, extension origin, and target request. It accepts one active Deep job and deduplicates repeated starts by caller and request ID.

| API | Purpose |
| --- | --- |
| `POST /v1/pair` | Authenticate the token and pair the requesting Chrome extension origin. |
| `GET /v1/health` | Return readiness, protocol version, and allowed-origin information. |
| `POST /v1/scans` | Validate and start a Deep job, then return the run ID and initial snapshot. |
| `GET /v1/scans/:id` | Get the latest job snapshot, progress, and available results. |
| `POST /v1/scans/:id/cancel` | Request cancellation and return the current terminal snapshot when available. A repeated cancel leaves the terminal result intact. |

| Component | Source |
| --- | --- |
| Configuration, progress, summary, and exports | [Scan UI](../src/features/scan) · [Panel service](../src/services/scanService.ts) |
| Extension orchestration and top-frame inspection | [Extension worker](../src/scan/extensionWorker.ts) · [Quick runner](../src/scan/quick.ts) |
| Shared checks, contracts, profiles, and reporting | [Scan modules](../src/scan) |
| Chromium runner, job API, CLI, and reference fixture | [Server scan modules](../server/scan) |
| IndexedDB persistence and schema upgrades | [Scan store](../src/storage/scanStore.ts) · [Database schema](../src/storage/db.ts) |

## Verify and troubleshoot

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm build:server
pnpm test:e2e --workers=1
```

Install Playwright Chromium before running the browser suite. The tests cover Quick tab binding, DOM findings, link probes and exports, Deep route policy and telemetry, redaction, companion pairing, cancellation and restart recovery, and the 15-page fixture budget. The recording browser test exercises the existing manual workflow alongside the Scan suite.

| If you see | Check |
| --- | --- |
| Unsupported active tab | Open a regular HTTP(S) page, check the extension’s site access, and refresh the active target in Scan. |
| Quick link checks are unavailable | Select a configured target that permits the active page’s origin. |
| Companion unavailable or pairing rejected | For an installed companion, run the install command again. For one started by hand, enter its URL and token and check the extension origin if it is pinned. |
| Deep target rejected | Confirm that both the origin and seed route are approved for the selected profile. |
| Fewer pages inspected than requested | Read the attempted count, terminal reason, and coverage entries. The budget is an upper limit, and the crawl may exhaust eligible links earlier. |
| Expected control check is absent | Confirm the target profile declares the control on that route and that the run had time to reach the interaction stage. |

[Scan browser tests](../e2e/scan.spec.ts) · [Recording browser test](../e2e/happy-path.spec.ts) · [Testing and deployment](./testing-and-deployment.md)
