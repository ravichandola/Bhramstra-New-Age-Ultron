# 05 Step-level journey driver (C3)

Size: XL, split into slices that each merge. Release: P2. Branch: `feature/platform-journey-driver`. Needs spike SP7.

## What exists

- `server/scan/replay.ts` turns a recording into one Playwright spec and runs it whole.
- `src/services/exportService.ts` turns steps into Playwright **code strings**; there is no data form of a step.
- `server/scan/suite/auth.ts` (`AuthStore`, `LoginOnceManager`) holds saved logins for companion suites.

## Goal

Open a browser as an identity, **run a recording up to step n**, stop, and hand over the page. First consumer: **re-run
a failed regression test to its failing step** (with the page left open for inspection). Later consumers: AI Tester,
security probes.

## Non-goals

Replacing the whole-spec regression run (it stays until the driver has matched it on the e2e suite), a visual
step-through UI beyond a "Re-run to failing step" action.

## Design (platform document §7)

```ts
// server/scan/journey/driver.ts
interface JourneyDriver {
  open(opts: { authProfile?: string; initScripts?: string[]; capture?: boolean }): Promise<BrowserSession>;
  runTo(session: BrowserSession, recording: RecordingSession, stepIndex: number, signal: AbortSignal): Promise<StepState>;
  snapshot(session: BrowserSession): Promise<PageState>;    // URL, cookies, storage, DOM snapshot
  page(session: BrowserSession): Page;                       // hand over the Playwright page
  close(session: BrowserSession): Promise<void>;
}
```

Decisions:

1. **Action plan first (the risky refactor):** split step-to-code logic into a pure `buildActionPlan(step)` returning
   `{ locator, action, value, waits }` (in a new `src/shared/actionPlan/`), used by **both** the code export and the
   driver, so a replay and an exported test behave the same. Before changing anything, add a **snapshot test of the
   exported code for every step kind**; the refactor must keep every snapshot byte-identical.
2. **Driver** in `server/scan/journey/` executes plans with Playwright, applies the same waits and healing as the
   current replay, and reports a **healed step** in `StepState` so a caller can refuse to trust it.
3. **Identity:** `open({ authProfile })` loads a storage state from `AuthStore` (one per profile, `PROFILE_RE` names);
   without a profile the page is anonymous.
4. **Cancel mid-step** through the `AbortSignal`; a failing step returns its error, a snapshot and a screenshot
   reference, not an exception.
5. **Re-run to failing step:** a companion route `POST /v1/journey/run-to` and an action on a failed regression test in
   the extension; shows the page (headed) when the person asked, else returns the snapshot and screenshot.
6. Capture (plan 03) can be switched on in `open` for the driver's own Chromium via a CDP session, not the
   extension's broker (the companion drives its own browser).

## Slices

1. Snapshot tests of exported code for every step kind (no code change).
2. Extract the action plan; snapshots unchanged; unit tests for the plan.
3. Driver core: `open`, `runTo`, `close`, with five fixture journeys (`e2e/fixtures/`) and tests that `runTo` stops
   after the right step.
4. Snapshot, `page()` hand-over, healed-step reporting, cancel, failing step result.
5. Companion route and extension action "Re-run to failing step" on a failed test.
6. Compare with the whole-spec replay on the regression e2e suite; document differences; do **not** switch regression
   runs to the driver in this plan.
7. Docs: `docs/recorder-capture-and-replay.md`, `docs/regression-suite.md`.

## Done when

A failed regression test can be re-run to its failing step and the page inspected; code export output is unchanged for
every step kind; the five fixture journeys pass step-by-step.
