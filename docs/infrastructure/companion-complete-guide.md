# The Bhramastra Companion

The companion is a Node.js service that runs on the tester's computer. The Chrome extension records steps and lets the tester review them. The companion turns those steps into Playwright tests, runs them in a browser and returns results. It can also run Deep scans. Team sharing is handled separately by Supabase.

For example, a tester records checkout, approves the case and adds it to a suite. When the tester chooses **Run suite**, the extension prepares the case and sends it to the companion. The companion opens a browser through Playwright, follows the steps and returns the report and any failure evidence.

## What it does today

| Feature | How it works |
| --- | --- |
| Replay | Replays one recording. Review capture gaps and fragile locators first. |
| Regression suites | Runs approved cases in one Playwright invocation. Each test gets a fresh browser context. Runs use one worker by default, with 2–8 workers available for independent tests. |
| Sign-in | Supports credentials supplied for a run, interactive sign-in and saved session profiles. An expired session needs to be refreshed. |
| Deep scan | Visits a limited set of pages and assesses browser behavior. Optional passes check how pages behave under API failures, a slow network and offline conditions. |
| Reports | Provides suite results and failure evidence such as screenshots, traces and step context. Evidence may contain app data. |
| Admin Console runs | The Console creates a request. The same user's open side panel claims it and sends the work to the local companion. |
| Installation and updates | The native host starts or reuses the companion and can replace an older process once it is idle. |

Recording, review and Quick scans run in the extension. Deep scans can also use an in-browser fallback, with different runtime constraints and coverage. For unattended execution on another machine, see [nightly cloud regression](./nightly-cloud-regression.md) and [scheduled pipeline architecture](./scheduled-regression-pipelines.md).

## Architecture

```mermaid
flowchart LR
  P["Chrome side panel"] <--> W["Extension background worker"]
  W <-->|"Chrome native messaging"| H["Native host"]
  H -->|"Start, reuse or refresh"| C["Companion service on this computer"]
  W <-->|"Local HTTP with pairing token"| C
  C --> PW["Playwright"]
  PW --> B["Chrome, Edge or Chromium"]
  C --> F["Local state, sign-in and reports"]
  P <--> S["Optional Supabase workspace"]
  A["Admin Console"] <--> S
```

The **native host** is a small program registered with Chrome. Chrome starts it, and it manages the companion process. The **companion** provides a local HTTP API and coordinates execution. **Playwright** controls the browser. The packaged companion uses installed Chrome or Edge. Source setup can use Playwright Chromium. See [installer, packaging and source setup](../companion.md).

### Connecting to the companion

1. The extension checks the saved companion address.
2. When it needs to connect or refresh, Chrome contacts the registered native host. If registration is missing, the extension shows installation guidance.
3. The host starts the service if needed. It compares the running build with the file on disk. It reuses a current service, replaces an older idle one or leaves an older busy service running.
4. The extension receives the local address and pairing token and uses them to pair with the service.

### Running a suite

```mermaid
sequenceDiagram
  actor Tester
  participant Panel as Side panel
  participant Companion
  participant PW as Playwright
  participant App as Test application
  Tester->>Panel: Run an approved suite
  Panel->>Panel: Prepare approved steps, blocks and data rows
  Panel->>Companion: Send test data and run settings
  Companion->>Companion: Validate request and generate specs
  Companion->>PW: Start Playwright
  PW->>App: Run tests in separate browser contexts
  PW-->>Companion: Send result events and evidence
  Companion-->>Panel: Return progress and report
```

The companion receives structured test data and builds executable specs locally. The suite runner defaults to a 60-second timeout for each test, one retry and a one-hour run deadline. A single replay has a 90-second process deadline. These values are time limits. A test that passes on retry is marked flaky. See [suite execution and reporting](../regression-suite.md).

### Running a Deep scan

The companion checks the starting URL and scope, opens a browser context and visits pages within the allowed page and time limits. Optional resilience passes compare normal visits with simulated API failures, slower loads or offline behavior. Coverage notes show what the scan could check. A scan finding is a lead for investigation. See [exploratory scan](../exploratory-scan-implementation.md) and [resilience checks](../scan-resilience.md).

### Data and access

- The companion listens on `127.0.0.1` and uses a pairing token and extension origin checks. Chrome registration limits which extension IDs can contact the native host.
- Local development addresses are allowed. Public origins must be allowed explicitly. The target must also be reachable from the test machine, including any VPN or sign-in requirement.
- Saved sessions and evidence are stored under `~/.bhramastra/`. Auth state is saved with restrictive file permissions. Run credentials pass to the child process through its environment.
- Failure screenshots mask password and one-time-code fields. Traces, screenshots and recorded values can still contain sensitive information. Review evidence and exported test data before sharing.
- The installer checks package checksums. The package is currently unsigned. See [installer security and platform coverage](../companion.md#security).

## Common questions

| Question | Answer |
| --- | --- |
| Can the companion run without the extension? | A developer can start it from source and call its paired local API. The usual tester workflow starts from the extension. |
| Can it use a private test environment? | Yes, when the test machine can reach the app and the environment passes the origin and sign-in checks. |
| Does a new browser context isolate everything? | It separates browser cookies and storage. Tests can still share backend data, accounts and APIs. |
| Will more workers always be faster? | More workers help independent tests until the machine or app reaches its capacity. Contention can make tests slower or flaky. |
| Can a Console run continue after the tester's computer shuts down? | A local run depends on that computer. The Console's current run request flow also depends on the side panel for updates and sharing. |
| Is replay identical to the recording? | Replay depends on captured actions, locator quality, app state and test data. Review unsupported controls and warnings before trusting the result. |
| Can I run thousands of tests nightly? | Export a Playwright project to CI today. The proposed scheduled pipeline design lets the Console start unattended server runs directly. |

## Performance improvement plan

Start by measuring two things separately. **Runner performance** is the time it takes to start, execute and report. **App performance** is how quickly the tested site responds. A slow test can come from either.

Use repeatable suites of about 5, 25 and 100 tests with seeded data. Include authenticated and unauthenticated runs and both fast and slow pages. Record the machine, browser version, network and test build. Separate cold start from warm reuse. Run at least five repetitions to see typical duration. Collect more samples before drawing conclusions about p95 or other slow outliers.

| Measure | What to look for |
| --- | --- |
| Request to first test | Companion startup, spec generation, browser startup and sign-in. |
| Run time and tests per minute | Median and slow runs, broken down by test, wait and navigation. |
| Retries and flaky outcomes | Whether higher throughput makes results less reliable. |
| CPU, peak memory and disk | Whether the machine has room for more browser workers. |
| Scan duration and page coverage | Whether a change saves time while checking the same pages. |
| Stop time and interrupted runs | How quickly the process responds and cleans up. |

1. **Add phase timings.** Measure startup, sign-in, spec generation, execution, report writing and scan phases. Keep passwords, tokens and page content out of telemetry.
2. **Use existing workers carefully.** Compare 1, 2 and 4 workers on independent tests, then try 8 only if the machine and app have capacity. Keep dependent tests sequential.
3. **Improve slow waits.** Inspect traces first. Replace unnecessary waits with conditions that show the application is ready. Confirm the same steps still pass.
4. **Profile sign-in and evidence.** Measure how much time session validation, trace creation and uploads take. Save evidence needed for diagnosis and keep session expiry checks.
5. **Reduce repeated scan work.** Measure unnecessary navigation and settle time. Compare coverage before and after any change.
6. **Consider adaptive workers and browser reuse after profiling.** A worker suggestion can use measured capacity. Browser reuse needs tests for clean contexts, memory growth, cancellation and version updates.

A faster result is useful only when test correctness, coverage and failure diagnosis hold up. No performance benchmark was run for this guide.

## Possible additions

| Feature | What it would help with |
| --- | --- |
| Companion diagnostics | Show version, pairing, browser, busy state and actions to resolve common errors. |
| Run timeline | Show how long startup, sign-in, tests and evidence took. |
| Recovery and cleanup | Explain an interrupted run and offer a deliberate rerun when safe. |
| Parallel test data | Flag dependencies and provide ways to give workers unique data and accounts. |
| Evidence settings | Control trace and screenshot retention and show local disk usage. |
| Nightly schedules and server runners | Run approved suites without the tester's computer. See the [pipeline design](./scheduled-regression-pipelines.md). |
| Browser matrix | Run the same suite across supported browser targets. |
| Locator repair review | Suggest locator changes and let the tester inspect them before saving. |
| CI and notification integrations | Publish run status to approved destinations. |

## Troubleshooting

| Problem | First check |
| --- | --- |
| Companion is missing | Check the installation, host registration and browser extension ID. |
| Pairing fails | Check the current pairing token, loopback address and compatible versions. |
| Origin is refused | Check the exact target origin, environment allowlist and network access. |
| Suite is busy | Wait for the current execution or stop it. Workers parallelize tests within a suite. |
| Sign-in fails | Check session expiry and changes to the application's sign-in flow. Automated coverage of real external identity providers is limited. |
| Replay is slow or flaky | Open the failure trace and look for unstable locators, app readiness or shared data. |
| Deep scan is incomplete | Check coverage, requested scope, login, and page and time limits. |

## Code and further reading

| Area | Source |
| --- | --- |
| HTTP server, pairing, scan and replay | [Companion server](../../server/scan/companion.ts) |
| Process and lifecycle | [Native host](../../server/scan/nativeHostCore.ts), [companion process](../../server/scan/companionProcess.ts) |
| Extension connection and dispatch | [Extension worker](../../src/scan/extensionWorker.ts) |
| Test execution | [Suite routes](../../server/scan/suite/routes.ts), [run manager](../../server/scan/suite/runManager.ts), [Playwright runner](../../server/scan/suite/runner.ts) |
| Installation | [Install guide](../install.md), [installer architecture](../companion.md), [installer code](../../server/install) |
| Current Console behavior | [Local runs from the Admin Console](../web-runs-design.md) |
| Recording and diagnosis | [Recorder and replay](../recorder-capture-and-replay.md), [failure scenarios](../automation-failure-scenarios.md) |

