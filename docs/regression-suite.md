# Regression suite

A suite is a chosen list of authorized test cases. **Run suite** replays them in one Playwright run through the [companion](./companion.md) and writes a report with failures, screenshots and evidence. Panel behaviour is described in the [side panel guide](./sidepanel-ui.md#test-repository).

```mermaid
sequenceDiagram
  participant Panel
  participant Companion
  participant PW as Playwright
  Panel->>Companion: POST /v1/suites (suite data)
  Companion->>Companion: build specs, config, login setup
  Companion->>PW: one "playwright test"
  PW-->>Companion: reporter events
  loop until done
    Panel->>Companion: poll run status
  end
  Panel->>Companion: report and screenshots
```

The panel sends data, never code; the companion writes every spec.

## What runs

- Authorized test cases with a stored recording. The recording is copied into the case when it is authorized, so it survives the 25-recording history.
- A case with a newer draft revision runs its approved snapshot.
- Blocks, shared elements and data rows are applied before the specs are built ([Test maintenance](./test-maintenance.md)).
- One base address per suite, changeable for a run. Every test gets a fresh browser context. One retry: a pass on retry is **flaky**, not passed.
- Every test also fails on an uncaught page error, a 5xx from the app or a console error, and checks the address after navigation.

## Signing in

| Way | How it works |
| --- | --- |
| Username and password | Typed for the run, kept in memory only. A setup step signs in once and saves the state. |
| Sign in myself | A window opens in your installed browser; you sign in, including codes. |
| Saved login | Reused until it expires; checked before the run. |

Login state is stored in `~/.bhramastra/auth/` (mode 0600), never in extension storage, reports or the CI export.

## Evidence and reports

- On failure: a masked screenshot (password and one-time-code fields hidden), a trace, and `context.json` with the step, error and address. The first failed attempt is kept even if the retry passes.
- Reports: HTML, JSON, JUnit and a zip bundle. Traces can contain real data and are never embedded in the HTML.
- The last 10 runs or 7 days are kept on the computer. In a workspace, results and screenshots are also shared ([Supabase backend](./supabase-backend.md)).

## CI

**Download as a CI project** gives a zip with one spec per test, a Playwright config, a GitHub workflow that runs on demand and nightly, and a README. `BASE_URL` and `AUTH_STATE_PATH` override the address and login. No credentials are inside. A CI job can also fetch the approved suites with a token from the Admin Console.

See [Nightly regression with a CI project](./infrastructure/nightly-cloud-regression.md) for sharding and report merging.

## Companion API

All routes need the pairing token.

| Route | Purpose |
| --- | --- |
| `POST /v1/replays` | Replay one recording. A replay from the panel (it sends `X-Bhramastra-Replay-Async: 1`) always answers `202 {jobId}`, named after `X-Bhramastra-Replay-Id` when sent; any other caller gets the result in the same request. 409 if the id was already cancelled |
| `GET /v1/replays/:id`, `DELETE /v1/replays/:id` | Poll or cancel a replay job (GET answers 404 once the companion has restarted). `DELETE` of an id not yet known answers 200 and keeps that replay from starting. A job nobody polls for 60 s is stopped |
| `POST /v1/suites` | Start a run; one at a time |
| `GET /v1/runs/:id` and its report and artifact routes | Status, reports, screenshots |
| `POST /v1/runs/:id/stop` | Stop |

Exact request shapes are in `server/scan/suite/routes.ts` and `validate.ts`.

## Limits

- **Length.** A test case can have up to 2,000 steps after reusable blocks are inlined, and a recording up to 2,000 actions plus checkpoints. A suite has up to 200 test cases; one suite request is up to 24 MB, and so is a replay request. Each refusal names the limit and the count. A test gets 60 s, plus 2 s per step past 20, plus its steps' own waits, up to 30 min; a suite run still ends after 60 min. Details and the benchmark: [Recorder capture and replay](./recorder-capture-and-replay.md#long-recordings).
- The recorder does not yet capture which API calls and loaders follow an action. The spec generator can wait on them, but recordings do not supply them, so specs rely on Playwright's auto-waiting and a bounded network-idle wait. Use a per-step wait for slow steps.
- Tests run one after another by default. A run can select 2–8 workers for parallel execution; each test has an isolated browser context. Parallel tests must not depend on shared mutable data or execution order.
- Real Google, Microsoft and GitHub sign-in have not been verified in automated runs.
- Cases authorized before recordings were stored show "record again".
