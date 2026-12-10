# Regression suite: plan

Status: built and merged into `main`; see the "Status" section at the end for what is done, partial and unverified.

## Goal

A tester records journeys and authorizes them as test cases. For regression they press one **Run suite** button. Every authorized test case replays in a real browser, one Playwright run, and an automation report is produced with the failures, their screenshots and the evidence to debug them.

## What exists today

| Piece | Where | Notes |
| --- | --- | --- |
| Single replay | `POST /v1/replays` in [companion.ts](../server/scan/companion.ts), [replay.ts](../server/scan/replay.ts) | Builds a Playwright spec from one recording, runs it in a temp folder, returns pass/fail and step titles. One replay at a time (`409` otherwise), 90 s timeout. |
| Spec generator | `buildPlaywrightSpec` in [exportService.ts](../src/services/exportService.ts) | Handles popups, frames, `waitForURL`, optional `AUTH_STATE_PATH`. |
| Authorized test cases | [src/testcase](../src/testcase), Review tab | Reviewed steps and assertions. `buildTestCasePlaywright` writes the spec. |
| Companion safety | pairing token, origin policy | Local origins are allowed; others need `BHRAMASTRA_ALLOWED_ORIGIN`. The companion never runs caller-supplied code. |
| Browser diagnostics | [diagnostics.ts](../src/agent/diagnostics.ts) (branch `feature/sso-browser-reviewer`) | Console, exceptions and failed requests from CDP. The replay side needs the Playwright equivalent. |

## Gaps this plan closes

1. Only one item runs per request; there is no suite and no batch.
2. `sessionRuns` keeps the last 25 recordings, so a suite can lose its recordings.
3. Results are pass/fail and step titles only: no screenshot, trace, timing or report.
4. No auth strategy for recordings that start behind a login (passwords are never recorded).
5. No way to point a suite at another environment.
6. Assertions are only as good as what was recorded.

## Defaults (change before Phase 1 if you disagree)

| Decision | Default |
| --- | --- |
| What a suite contains | Authorized test cases only. Raw recordings can be added as "unreviewed". |
| Environment | One base URL per suite, overridable at run time. |
| Login | One shared login state for the whole suite. |
| Browser | Headless; a "Show browser" toggle for headed. |
| Isolation | One browser, one fresh context per test. |

## Architecture

```text
Panel (Regression)            Companion (Node)                    Playwright
------------------            ----------------                    ----------
Run suite  ---------------->  POST /v1/suites
                              write specs + config + setup  --->  one `playwright test`
live progress <--- NDJSON ---  reporter events              <---  setup -> tests (contexts)
report / thumbnails <--------  GET /v1/runs/:id/...        <---  artifacts on disk
```

The companion still builds every spec itself from validated data. The panel never sends code.

### Data model (Dexie, one migration)

- `suites`: `id, name, baseUrl, items[] (testCaseId, order, mode: isolated | serial), authProfile?, createdAt`.
- `testCases` gain `recording` (the session, actions and checkpoints snapshot), written when the test case is authorized, so it no longer depends on the 25-run cap.
- `regressionRuns`: `id, suiteId, startedAt, durationMs, baseUrl, summary, results[]` where each result has `status` (`passed | failed | flaky | skipped`), `attempts`, `durationMs`, `failedStep`, `error`, `artifacts`, and `coverage`.

### Companion API

- `POST /v1/suites` starts a run, returns `{ runId }`; only one run at a time.
- `GET /v1/runs/:id/events` streams NDJSON: `test-start`, `test-end`, `run-end`.
- `POST /v1/runs/:id/stop`.
- `GET /v1/runs/:id/report.{html,json,xml}` and `.../bundle.zip`.
- `GET /v1/runs/:id/artifacts/<test>/<file>`; every route needs the pairing token.
- `POST /v1/auth/login-once` opens a headed window and saves a login state.

## Spec generation: waits and assertions

### Waits (no fixed sleeps)

- Use Playwright auto-waiting and web-first assertions.
- Record time: after each action, note the API calls that fired and the loaders or spinners that disappeared. Replay turns these into `Promise.all([page.waitForResponse(...), click])` and `expect(loader).toBeHidden()`.
- Keep the existing popup and navigation waits. Add `page.on('dialog')`, iframe handling and file upload.
- One retry per test. Pass on retry means `flaky`, never plain `passed`.

### Where assertions come from

| Source | Strength |
| --- | --- |
| Checkpoints the tester added (visible, hidden, enabled, text, URL, count) | Strong |
| Outcomes captured while recording (dialogs, alerts, headings, URL or title change), reviewed at authorization | Medium: "observed" is not "correct" |
| AI Tester `seen` notes | Suggestion only |

Added for regression:

1. Always-on safety assertions in every test: no uncaught page error, no 5xx from the app's own requests, no console error, expected URL after each navigation.
2. A coverage meter in the report: steps with a real assertion versus steps that only ran.
3. A warning when authorizing a test case that has few assertions.

Visual baselines (`toHaveScreenshot`) are out of scope for the first version because of flakiness.

## Auth and one browser

- A Playwright **setup project** logs in once and writes `~/.bhramastra/auth/<origin>.json` (mode 0600, never inside the extension storage or any report).
- Every test loads that state into its own context: isolated, cheap and logged in.
- `serial` mode keeps one context and a fixed order for journeys that depend on each other.
- Before a run the companion probes an authenticated URL; an invalid state triggers the setup login again.
- Microsoft, GitHub and Google with two-step verification off: the setup project follows each provider's fixed sign-in steps.
- Two-step verification on: **Log in once** opens a headed window, the person signs in (code included), and the state is saved until it expires.
- Credentials are sent from the extension for the run only and are not written to disk by the companion.

## Failure evidence and screenshots

- Config: `screenshot: 'only-on-failure'` (full page), `trace: 'retain-on-failure'`, `video` off by default.
- The first failed attempt's evidence is kept even when the retry passes.
- Each failure also saves `context.json`: failed step, error, URL, ARIA snapshot, nearby console errors and failed requests.
- Popups: a screenshot of every open page.
- Storage: `~/.bhramastra/runs/<runId>/<test>/`. The panel reads it through the artifacts route with the pairing token.
- HTML report: one file, screenshots downscaled (width 1280, JPEG, about 300 KB each), at most 20 embedded, the rest linked. Traces are never embedded.
- Bundle zip: report plus full screenshots and traces, for sharing with a developer.
- JUnit and JSON carry paths only.
- Privacy: `mask` on password and recorded sensitive fields; the trace carries network bodies and storage, so it stays local with a warning; `auth.json` is never bundled; keep the last 10 runs or 7 days; "Delete everything" removes runs and artifacts.

## Report

- HTML (reuse [brandHtml.ts](../src/exporters/brandHtml.ts)): totals, pass, fail, flaky, duration, coverage meter, each failure with screenshot, step, error and evidence, and what changed since the previous run.
- JSON and JUnit XML for CI and trackers.

## Panel

A **Regression** section (now in the Repository tab, under Automation suite; see [sidepanel-ui.md](sidepanel-ui.md)): suite list, **Run suite (N)**, per-row status (queued, running, passed, failed, flaky), Stop, Re-run failed, Show browser toggle, base URL field, Log in once, and a clear message when the companion is not running (reuse auto-launch).

## Phases

Each phase is its own commit with tests, on one feature branch.

| # | Work | Done when |
| --- | --- | --- |
| 1 | Suite model, recording snapshot on authorize, Dexie migration | A suite survives more than 25 new recordings; old data migrates. |
| 2 | Spec generator: wait hints, safety assertions, dialogs, coverage data | A fixture app with a slow API and a spinner replays without sleeps. |
| 3 | Companion: `POST /v1/suites`, setup project, streaming reporter, stop | Three specs run in one browser launch; stop ends the run. |
| 4 | Panel: Regression UI, live status, Re-run failed | Status updates live in the e2e test. |
| 5 | Auth: login-once, state probe and refresh | A suite behind a login runs with one login. |
| 6 | Evidence and report: screenshots, trace, context, HTML, JSON, JUnit, bundle, retention | A failing fixture test shows its screenshot in the HTML report. |
| 7 | CI export (Playwright project zip) and optional parallel workers | The zip passes `npx playwright test` unmodified. |

## Testing

- Unit: spec generator output, wait hints, result mapping, report builders, retention.
- Companion: request validation, origin policy, single-run lock, token checks.
- E2E on the fixture server: pass, fail, flaky and login-required suites.

## Risks

- Old recordings can have stale selectors. Fragile steps are flagged and listed in the report.
- Public staging needs `BHRAMASTRA_ALLOWED_ORIGIN`; the UI must say so.
- The companion runs on one machine. Shared runs go through the CI export.
- Test data pollution (an earlier test creates records) is not solved by Playwright. Plan to reuse [src/testdata](../src/testdata) later.
- A screenshot shows state, not cause. It is always shown with the step, the error and the evidence.

## Status

Built on `feature/regression-suite` and merged into `main`. Each phase is its own commit with tests. In a team workspace, suites and runs are also shared ([backend plan](./supabase-backend-plan.md)).

| Phase | State | Notes |
| --- | --- | --- |
| 1 Suite model, recording snapshot on authorize | Done | Dexie v6 (suites, regressionRuns), backfill, 25-run history cap no longer loses authorized recordings. Test cases authorized before this feature have no recording and show "record again". |
| 2 Spec generator | Partial | Waits are consumed (response and loader hints), safety assertions, dialogs, coverage data and URL checks done. **Recording the wait hints (API calls and loaders) in the recorder is not implemented**; until then specs rely on Playwright auto-waiting and a bounded network-idle settle. |
| 3 Companion `POST /v1/suites` | Done | One Playwright run with a setup project, streaming reporter, event log and replay, stop (SIGINT then SIGKILL), single-run lock, token on every route, origin policy, request validation. The companion builds every spec itself. |
| 4 Panel | Partial | Live status, Stop, Re-run failed, base URL, Show browser, include and order. The panel **polls** the run instead of streaming NDJSON. `serial` mode is in the model but every test runs isolated. |
| 5 Auth | Done, partly unverified | Log in once, state probe, refresh with credentials typed per run (memory only), files `0600` in `~/.bhramastra/auth/`, no credential in specs, logs, reports or storage (checked in e2e). Real GitHub, Microsoft and Google flows and a headed login window are untested; the login-once manager was tested with a fake launcher. |
| 6 Evidence and report | Done | Masked JPEG screenshots (password and one-time-code fields masked, pixel-checked), trace retain-on-failure, first failed attempt kept, `context.json`, retention (10 runs / 7 days), HTML via `brandHtml.ts`, JSON, JUnit, bundle zip, token-protected artifact route with path-traversal protection, delete everything covers the new tables and companion artifacts. Screenshots are JPEG only (no full-size PNG) and are taken by the spec so masks apply. |
| 7 CI export | Done (parallel workers not started) | "Download as a CI project" builds a zip: one spec per authorized test, `package.json`, `playwright.config.ts`, GitHub workflow, README. `BASE_URL` and `AUTH_STATE_PATH` overrides; no login state or credentials inside. Verified in e2e that it passes plain `playwright test` and writes JUnit. Parallel workers in the companion are not implemented (CI project uses 2 workers on CI). |

Not verified: real Chrome with the built extension (no extension-level e2e of the panel, only component tests), native-messaging auto-launch, headed runs, real SSO providers.
Known flake, not caused by this work: `src/features/__tests__/panelUi.test.tsx` ("action-page-2" not found) fails in about 1 of 5 full runs and passes alone.
