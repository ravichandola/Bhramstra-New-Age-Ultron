# Exploratory scan implementation plan

**Status** Proposed

Add a Scan tab to Bhramastra’s existing Chrome side panel. **Quick** inspects the active page in Chrome. **Deep** opens a controlled target in a separate Playwright browser and inspects several pages. Both modes apply the same domain rules and produce the same report format.

## User flow

1. Open **Scan**. Bhramastra suggests the active tab’s URL.
2. Choose **Generic**, **E-commerce**, or **Banking**.
3. Choose Quick or Deep. Quick inspects the current page and can probe up to four approved links. Deep accepts an editable target URL and a limit of five or 15 pages, including the starting page.
4. Click **Start Exploratory Scan**. The panel shows the current check and the number of pages attempted. **Cancel** stops the run and keeps completed results.
5. Review **Working Summary**, **Issues Detected**, and any skipped or restricted checks. Download or copy the report as JSON or Markdown.

## Proposed architecture

```mermaid
flowchart LR
  Panel["Scan tab"] --> Worker["Extension worker"]
  Worker --> Quick["Quick audit in the active Chrome tab"]
  Worker --> Deep["Local companion with Playwright"]
  Quick --> Rules["Shared domain checks"]
  Deep --> Rules
  Rules --> Report["Scan report"]
  Report --> Panel
  Panel --> Export["JSON and Markdown"]
```

The recorder already provides the side panel, Chrome message routing, page access, locator helpers, local storage, and downloads. Give scans their own service, run state, and reports. Recording environments and page names label manual sessions. A scan should bind to an actual URL and a domain profile. [Current architecture](./architecture.md) · [Recorder data flow](./data-layer-and-collector.md)

| File or directory | Change |
| --- | --- |
| [App.tsx](../src/entrypoints/sidepanel/App.tsx), [TabBar.tsx](../src/features/header/TabBar.tsx), and [session.ts](../src/types/session.ts) | Add the Scan view and its tab ID. |
| `src/features/scan/`, `src/store/useScanStore.ts`, and `src/services/scanService.ts` | Add the Scan form, progress, result view, and panel client. |
| `src/scan/contracts.ts` | Define versioned scan requests, run state, results, and messages. Keep the types usable by Node and the extension. |
| `src/scan/checks/` and `src/scan/profiles/` | Implement reusable checks, domain settings, and evidence redaction. |
| [Background entrypoint](../src/entrypoints/background.ts), [content entrypoint](../src/entrypoints/content.ts), and `src/scan/quick.ts` | Start and cancel Quick runs, bind the active tab, and collect a page snapshot. |
| [db.ts](../src/storage/db.ts) and `src/storage/scanStore.ts` | Add a `scanRuns` table through a Dexie upgrade. Keep scan retention independent of the recording reset. |
| `src/scan/report.ts` | Build the report and serializers. Reuse the panel’s existing [download helper](../src/services/exportService.ts) and [preview component](../src/features/export/ExportPreview.tsx). |
| `server/scan/` and `server/tsconfig.json` | Add the Node CLI and local companion. Declare Playwright as a direct runner dependency and keep Node modules out of the extension bundle. |

## Quick audit

```mermaid
sequenceDiagram
  actor Tester
  participant Panel as Scan tab
  participant Worker as Extension worker
  participant Page as Active page content script
  participant DB as Local scan storage

  Tester->>Panel: Start Quick scan
  Panel->>Worker: Start request
  Worker->>DB: Create run with a deadline
  Worker-->>Panel: Return run ID
  Worker->>Page: Request top-frame snapshot
  Page-->>Worker: Return page observations
  Worker->>Worker: Run domain checks and optional link probes
  Worker->>DB: Save result
  Panel->>Worker: Read run snapshot
  Worker-->>Panel: Return results and coverage
```

1. Resolve the active HTTP(S) tab. Bind the run to its tab ID, origin, and top document. Handle a closed tab, navigation, or lost permissions with a clear coverage reason and a partial result when available.
2. Add a message such as `BHRAMASTRA_SCAN_SNAPSHOT`. Address the current document by ID or use `frameId: 0`, and verify scope before accepting the response. If the script is missing on a supported tab, inject the existing content bundle into the top frame and retry once. The recorder registers across frames, so explicitly scoping the request matters. [Content entrypoint](../src/entrypoints/content.ts) · [Chrome tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-sendMessage)
3. Collect a bounded set of link, image, form, and control observations. Mark an image as broken when a relevant source fails or finishes with no natural width. Give pending or lazy images a skipped reason when the scan window ends. Report iframe and shadow DOM coverage limits.
4. If the user enables link probes on a configured target, check up to four approved same-origin public routes. Use anonymous `HEAD` requests with a deadline and manual redirect handling. A successful probe confirms HTTP reachability. Rendered route behavior is checked in Deep. Exclude credential-bearing URLs, downloads, and unknown or state-changing routes. [Chrome extension network requests](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests)
5. Make the default audit read-only. Add an optional control check only for a declared, disposable fixture route with an expected UI result, such as a dialog opening. Run it within the five-second Quick budget, and skip it if the same tab is currently bound to a recording.

## Deep crawl

Build the CLI first against a local fixture. Once the CLI works, expose its job interface through a companion that listens on a configured loopback address.

1. Validate the seed and configured routes. Start a fresh Chromium context per run. Use test account state only when the target requires it. Keep that state local to the runner and out of scan messages and reports. [Playwright authentication](https://playwright.dev/docs/auth)
2. Visit approved routes in breadth-first order. Deduplicate by normalized origin and route, keeping only profile-approved query keys that change page identity. Use a separate display URL without sensitive path or query values. Bound queue size, depth, page attempts, redirects, and per-page time.
3. Wait for `domcontentloaded` and a bounded app-readiness signal. Use the HTTP response and configured page markers to distinguish a real page from a soft 404. Classify expected sign-in redirects as restricted. A verified redirect loop on an approved route can be reported as an issue.
4. Register telemetry listeners before navigating. Collect uncaught page errors, error-level console events, HTTP status failures on observed first-party XHR or fetch calls, and transport failures. Use the response event for HTTP status errors and the request-failed event for transport errors. [Playwright Page API](https://playwright.dev/docs/api/class-page)
5. Run fixture interactions one at a time. Only exercise an exact, approved control that is visible, enabled, uniquely identified, and still on the expected page. Wait for the declared effect, such as a route change or a visible dialog. Label a control `DEAD_BUTTON` only when the interaction completes and its expected effect fails to appear.
6. Set a 60-second target for the 15-page reference fixture. On deadline or cancellation, stop remaining work, close the context, and return completed observations with a coverage reason.

### Companion job lifecycle

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Running
  Queued --> Cancelled
  Running --> Completed: All planned work finishes
  Running --> Partial: Deadline or coverage limit
  Running --> Cancelled: User cancels
  Running --> Interrupted: Worker or companion stops
  Running --> Failed: Execution error prevents a useful result
```

| API | Purpose |
| --- | --- |
| `GET /v1/health` | Return readiness and the supported protocol version. |
| `POST /v1/scans` | Validate input, accept the job, and return a run ID. Deduplicate repeated starts by request ID. |
| `GET /v1/scans/:id` | Return the latest snapshot, progress, and available results. |
| `POST /v1/scans/:id/cancel` | Stop the job and preserve completed checks. Repeated cancellation is safe. |

Use a local pairing token, validate the host and paired extension origin, and enforce target and budget limits in the runner. Keep the token in trusted extension contexts. Send short requests from the worker and poll while the panel is open. Save the run ID and last sanitized snapshot in Dexie so users can reopen the panel and resume viewing it. Increase the snapshot sequence on each write and ignore late updates after the run becomes terminal. A remote deployment needs authenticated access, isolated jobs, and a controlled network boundary. [Chrome worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)

## Domain rules

A **domain profile** selects reusable checks and blocked actions. A **target profile** supplies approved origins and routes, page markers, known selectors, fixture inputs, and expected outcomes. Use a registry of checks for image load, form labels, price text, route health, and expected UI state. Add a profile to use existing checks in another domain. Add an evaluator when a domain needs a new kind of check.

| Domain | Checks and fixture actions | Restricted operations |
| --- | --- | --- |
| Generic | Broken images and links, form labels, and declared tabs, accordions, or dialogs. | Form submission, sign-out, account changes, and unknown controls. |
| E-commerce | Category and product pages, product images, invalid prices such as `NaN`, known search outcomes, and approved filters. Check cart behavior with a simulated or disposable fixture cart. | Payment submission, order placement, and account or address deletion. |
| Banking | Public product pages, policy links, input labels and validation attributes, expected authorization behavior, and unexpected API errors. | Fund transfer, bill payment, beneficiary changes, mandate approval, credential or PIN submission, and sign-out. |

Before a fixture interaction, resolve the control’s actual form association, effective input or button type, role, label, action attributes, and destination where present. A form-associated button without an explicit type can submit. Give restrictions priority over allow rules. Use staging fixtures with server-side write restrictions and limit browser access to approved destinations, including redirects and background requests. Browser interception is an additional control with redirect and service worker limits. [Playwright network routing](https://playwright.dev/docs/network) · [Playwright service workers](https://playwright.dev/docs/service-workers)

## Report format

| Record | Contents |
| --- | --- |
| **Run** | ID, schema version, mode, sanitized target, profile version, progress, start and finish times, status, and terminal reason. |
| **Page result** | Sanitized page URL, source page, depth, status, duration, and completed checks. |
| **Check outcome** | Rule, status, severity for issues, affected element or endpoint, and sanitized evidence. |
| **Summary** | Pages attempted and inspected, reachable links, passed and failed checks, and skipped or restricted counts. |

Use `PASS`, `FAIL`, `SKIPPED`, and `RESTRICTED` for checks. A run can complete with failed checks. Use the failed run state when execution fails before it can provide a useful result. Count inspected pages and HTTP link probes separately.

| Issue category | Example |
| --- | --- |
| `HTTP_ERROR` | A required route returns 500 or times out. |
| `CONSOLE_ERROR` | An uncaught JavaScript exception interrupts a page. |
| `BROKEN_IMAGE` | A required product image fails to load. |
| `DEAD_BUTTON` | A declared control runs, but the expected dialog stays closed. |
| `DOMAIN_RULE_VIOLATION` | A product price shows an invalid value or a required input has no label. |

Include High, Medium, or Low severity and enough evidence to locate each issue. A valid zero price, an expected empty search, and an expected authorization restriction each have their own outcomes. Redact sensitive data before persistence, progress messages, or export. Keep query values, credentials, cookies, headers, bodies, raw console output, and sensitive identifiers out of reports. Generate JSON and Markdown from the same report. If HTML is added later, use a static template and escape page-controlled content.

## Delivery and verification

| Phase | Deliverable | Acceptance |
| --- | --- | --- |
| 1. Quick MVP | Scan tab, active-tab snapshot, local results, and initial domain checks. | Detect a broken image and distinguish it from a loaded or lazy image. Report wrong-tab and navigation limits. Verify a declared fixture control after the passive scan works. |
| 2. Deep CLI | Bounded crawl, telemetry, redirects, and controlled fixture actions. | Detect 404, 500, soft 404, an auth loop, page errors, and API transport failures. Show expected login redirects as restricted. Confirm that restricted controls caused zero writes in the fixture. |
| 3. Integration | Local companion, progress, cancellation, reopen recovery, Quick link probes, and exports. | Restore the run after reopening the panel. Preserve partial results at the deadline. Confirm equivalent JSON and Markdown results. Measure the five-second Quick and 60-second Deep targets on reference fixtures. |

Add unit tests for scope, rule outcomes, redaction, and the Dexie upgrade. Add an extension test for binding to the correct tab and showing the first result. Use a deterministic fixture for broken routes, delayed images, expected redirects, form labels, and responsive and unresponsive controls. Run the existing recording flow as a regression check. [Current browser test](../e2e/happy-path.spec.ts) · [Testing guide](./testing-and-deployment.md)

Start with one complete path. On an active fixture page, detect one broken image, save the finding, and display it in the Scan tab. This verifies the integration before adding more domain rules or the runner.
