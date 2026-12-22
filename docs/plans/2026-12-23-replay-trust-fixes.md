# Replay trust fixes (audit 2026-12-23): design

Size: L · Author: Claude, for Ravi · Status: proposed (revised after architect review)

## Problem

The [2026-12-23 recorder audit](../audits/2026-12-23-recorder-replay-audit.md) found ways a tester can see
**Green** when the run did not do, or did not check, what the tester expects:

1. **Cancel replay** does nothing for a short replay: the actions still run and the panel shows Green.
2. **Export → Replay** (and the Playwright download beside it) ignores Review edits (reordered or deleted
   steps), while a suite run honours them.
3. A **text checkpoint** picks a locator made from the text it checks (`text="Order saved"`), so a wrong
   value reads as "element(s) not found".
4. A replay with **no checkpoint** is Green whatever the app did, and nothing says so.
5. A **missing element** takes 61 s and reports only "Test timeout of 60000ms exceeded".
6. Two download buttons share `data-testid="export-download-btn"` when a bug report is shown.

Retracted: the audit's "cross-origin iframe click" finding was a Playwright input artefact. In headed
Chromium with site isolation, Playwright's click lands on the `<iframe>` element in the parent even without
the extension. When the click reaches the frame, the recorder records `Click on "Frame save" button
(in iframe: localhost)` with a cross-origin frame path. Only the audit test and report change for it.

## Goals and non-goals

- Goal: pressing **Cancel replay** at any point stops the run and shows "Cancelled", never Green.
- Goal: when the session has a test case, Export **Replay** and the **Playwright (.spec.ts)** download
  run the same steps, order and checks as a suite run of that case.
- Goal: a new Text equals / Text contains checkpoint uses a unique locator that does not depend on the
  element's text when one exists. A wrong value then reports expected versus received.
- Goal: a Green replay with no checks says "Actions ran; nothing checked the outcome".
- Goal: a missing element fails within about 15 s and names the locator, as suite runs already do.
- Goal: every download button has its own test id.
- Non-goal: changing suite runs or stored data. (The companion's replay contract did change; see the amendment in Approach 1.)
- Non-goal: re-selecting locators of checkpoints already recorded. The tester can change them with
  Locator alternative, and that choice is respected.
- Non-goal: the session-report formats on Export (HTML, Markdown, JSON, CSV). They keep describing the
  recording as captured, and a line says so.

## Constraints and assumptions

- MV3: the worker can stop at any time. The only new in-memory state is the AbortController of a replay
  request that is in flight in that same worker. The companion is told to stop by `DELETE`, not by the request
  closing (see the amendment in Approach 1).
- An older companion still works, but there Cancel stops only what the request close stops.
- Assumption: the test case to follow is the one Review shows for this session (`id === session.id`).
  Blocks and shared elements are applied with the same `createPreparer` the Review tab and suite runs use.
  Data rows are not applied (one replay, recorded values), matching the Review tab's export.
- Fact: stopping a recording always drafts a test case (`src/store/useSessionStore.ts:529`). That draft
  holds checks guessed from what was seen while recording (alert or heading text, URL, row count;
  `src/testcase/generate.ts:52-60`). Suites run only the **approved** revision (`resolveApprovedTestCase`).
- Decision: an **approved** case replays its approved revision, checks included, exactly like a suite.
  A **draft** replays its steps in their order with the reviewer's edits, but only the checks a person
  stands behind: recorded checkpoints (`validation` `passed`/`failed`) and checks the reviewer edited
  (`edited: true`). Guessed checks are left out until someone reviews them, so an unreviewed recording does
  not turn red at random.
- Export cleanup (steps the tester accepted for removal) still applies before planning. Suites and
  Review's export do not apply it, so "same as a suite" holds when nothing was cleaned up.

## Approach

### 1. Cancel

> **Amendment during implementation.** The browser test showed the order still submitted after Cancel.
> Chrome keeps the localhost connection open when an extension service worker aborts a fetch, so the
> companion's `res.on('close')` fired only after the run had finished. The design changed:
> - Every panel replay (header `X-Bhramastra-Replay-Async: 1`) is a companion job, however short.
> - The job is named after the panel's `requestId` (header `X-Bhramastra-Replay-Id`), so Cancel can
>   `DELETE /v1/replays/<requestId>` before the 202 arrives. A `DELETE` that comes before its replay request
>   is remembered (the last 100 ids), and that request is then refused with 409.
> - The Playwright runner starts in its own process group. A stop sends SIGTERM to the group, and SIGKILL
>   when the runner exits or after 5 s. Windows uses `taskkill /T /F`. Closing the companion stops its replays.
> - The panel polls every 1 s, and gives up after about 10 s with no answer.
>
> The diagram below is the first design.

```mermaid
sequenceDiagram
  Panel->>Worker: SCAN_REPLAY {payload, requestId}
  Worker->>Companion: POST /v1/replays (signal)
  Panel->>Worker: SCAN_REPLAY_CANCEL {requestId, jobId?}
  Worker-->>Companion: abort fetch (short) / DELETE /v1/replays/:id (long)
  Companion->>Companion: request closed -> abort -> kill Playwright
  Worker-->>Panel: cancelled
  Panel->>Panel: "Replay cancelled" (never the result)
```

- `replayService.replaySession` makes a `requestId`, sends it with the replay, and checks `job.cancelled`
  **after every answer**, including the first, synchronous one. When cancelled it throws
  `Replay cancelled. Steps that already ran may have changed data.` If a job id arrives after cancel, it
  sends the DELETE.
- `extensionWorker.handleReplay` registers an AbortController under `requestId` **before its first await**,
  and deletes it in `finally`.
- `fetchCompanionJson` gains a `cancelSignal` that aborts the request **only until the response headers
  arrive**. A 202 that is already on its way still delivers its job id, and the worker then DELETEs that job.
  An abort reports `cancelled`, not "timed out", so it never starts the native-host retry.
- The signal is checked right before each POST and again after `ensureCompanionViaNativeHost`, which takes
  seconds. `handleReplayCancel` aborts by `requestId` and DELETEs by `jobId` when given.
- Limit, stated in the UI text: SIGTERM reaches the Playwright runner, whose workers then close the browser.
  A click that becomes possible in that short window can still land. Pressing Replay again at once can get
  "another replay is running" until the old process has exited.
- `ReplayButton` shows the cancelled state as a neutral note, not the red error style.

### 2. Export follows the reviewed test case

- Refactor first (no behaviour change): move Review's `useSource` (it calls `withCopied` from `src/testcase/transfer.ts`)
  (`src/features/review/ReviewTab.tsx:548-567`) into `src/features/review/useTestCaseSource.ts`, so Export
  picks its source exactly as Review's export does. That includes the case's own recording when it has
  blocks or steps copied from another case.
- New pure helpers in `src/testcase/export.ts`:
  - `reviewedChecksOnly(tc)`: for a draft, clears `assertion` on steps whose check was guessed
    (`validation` `observed`/`inferred` and not `edited`). An approved case is returned as is.
  - `replayPlan(testCase | undefined, source, prepare)`: with a test case, prepares it (blocks, elements,
    no data rows), applies `reviewedChecksOnly`, and returns `planTestCase(...)`'s `outActions` / `outChecks`,
    with `source: 'test-case'` and the step count. Without one, or when no step can run, it returns the
    recording unchanged with `source: 'recording'`.
- Fix in `planTestCase` (suites have it too): when a reviewer edits a recorded checkpoint step's target, the
  check gets `s.target` (`src/testcase/export.ts:155`) but its action keeps `action.selector` (`:153`), so
  they no longer pair and the check runs at the end. The action takes the same target.
- `ExportTab.FunctionalReportExport` reads the session's test case from `useTestCaseStore` and uses the
  helper for **Replay** and **Playwright (.spec.ts)**. For the Playwright download that means
  `buildTestCasePlaywright`, the same function Review's authorized export and suite runs use. Test data
  parameterisation still applies to the actions before planning.
- One line above the Replay button says which is replayed: "Replays the test case from Review (N steps)."
  or "Replays the recording as captured. Review the steps to change what runs."

### 3. Text checkpoint locator

- New pure helper `preferContentIndependent(plan, elementText)` in `src/locators/engine.ts`. It returns
  the plan with `selectedId` / `selector` moved to the first unique, non-fragile candidate whose steps do
  not contain the element's own text (a `text` step, or a `role` name equal to that text). It changes
  nothing when no such candidate exists, so we never fall back to a DOM-position path silently.
- Content-dependent means: any `text` step (alone, inside a row, or inside a named container), or a `role`
  name that matches the element's normalised text in either direction (one starts with the other). The picked
  `sampleText` is cut at 80 characters and may be redacted, so the check does not need an exact match.
- `CheckpointComposer.handleSubmit` applies it for `text_equals` and `text_contains`, and sends the new
  `selector` **and** the new plan together (the composer keeps a locator only when they agree,
  `CheckpointComposer.tsx:107`). Later edits through Locator alternative are untouched.

### 4. Green with nothing checked

- `ReplayButton` gets `checkCount` (the checks in what is replayed). On a Green result with
  `checkCount === 0` it shows a warning line under the title: "Actions ran; nothing checked the outcome.
  Add a checkpoint so a refused or wrong result fails." The title stays `Green` for compatibility.

### 5. Missing element

- `runReplay`'s generated config gets `actionTimeout: 15000, navigationTimeout: 30000`, the values suite
  runs use ([server/scan/suite/playwrightConfig.ts](../../server/scan/suite/playwrightConfig.ts)), from one
  new constant in `src/regression/limits.ts`. `buildPlaywrightSpec` gets a `runTimeouts` option, so a step
  with a longer wait restores those values afterwards instead of `0` (no limit). The error then reads
  `locator.click: Timeout 15000ms exceeded … waiting for getByRole('button', { name: 'Submit order' })`.
  `runReplay` passes `runTimeouts` to `buildPlaywrightSpec`. Release note: a replay that was Green only
  because an element took 15-60 s now fails, as it already does in suites. The fix is a longer wait on that step.

### 6. Test ids

- `ReportDownload` gets `testIdPrefix` (default `export`) for its button, format and status ids. Only the bug
  report changes (`bug-export-*`). The scan and functional cards are never open together, and Scan tests
  rely on today's ids.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Run every panel replay as a companion job, so it can always be DELETEd | First rejected: it needs a new companion and adds polling. **Chosen after all** (see the amendment in Approach 1), because a request the browser abandons is not a reliable signal. Polling is now 1 s. |
| Keep Export as "raw recording" and only label it | Leaves two different "Replay" truths. The tester still has to know which one the suite uses. |
| Re-pick checkpoint locators at spec build time | Cannot tell an engine default from a tester's explicit Locator alternative choice, so it would override people. |
| Turn a no-check replay amber instead of Green | Changes the result's meaning and every existing assertion on "Green". A visible warning line gives the same information. |

## Data and interfaces

- `ScanWorkerMessage`: `BHRAMASTRA_SCAN_REPLAY` gains optional `requestId: string`.
  `BHRAMASTRA_SCAN_REPLAY_CANCEL` becomes `{ jobId?: string; requestId?: string }`, at least one present.
  The validator in [src/scan/messages.ts](../../src/scan/messages.ts) accepts both. An old panel's message
  without them still works.
- `ReplayResult` unchanged. Companion: a panel replay always answers `202 {jobId}`, the job takes the id in `X-Bhramastra-Replay-Id`, and `DELETE` of an unknown id answers 200 and keeps that replay from starting.
- `ReportDownload` props: `testIdPrefix?: string`.
- `SpecOptions.runTimeouts?: { action: number; navigation: number }`.
- No stored data changes. No migration.

## Failure modes

- Cancel while the worker restarts: the fetch dies with the worker, the companion aborts on close, and
  the panel's polling gives "Lost contact" as today, or the cancel flag gives "cancelled".
- Cancel after the run finished but before the panel showed it: the panel still shows "cancelled".
  Steps that ran are stated as possibly applied.
- Test case whose recording was deleted, or whose steps reference no recorded action: `planTestCase`
  skips them, as suites do. With zero runnable steps the helper falls back to the recording and says so.
- Block that is not ready: `readyBlocks` filters it, as in Review's export.

## Security and privacy

Nothing new leaves the computer. `requestId` is a random UUID made by the panel, validated by the
message validator (string, at most 64 chars). The companion is unchanged.

## Testing

- Unit:
  - `replayService`: cancel during a synchronous answer gives "cancelled". Cancel before the job id
    sends DELETE once the id arrives.
  - `extensionWorker`: `requestId` abort cancels the in-flight POST. Cancel by job id still DELETEs.
  - `messages` validator: accepts the new fields.
  - `fetchCompanionJson`: honours a caller signal.
  - `replayPlan`: follows reorder and delete, applies blocks and copied steps, leaves out guessed checks in a
    draft, keeps them for an approved case, falls back without a test case.
  - `planTestCase`: an edited checkpoint target stays paired with its step.
  - `preferContentIndependent`: switches text to id, keeps the selection when no alternative exists,
    ignores fragile candidates.
  - `CheckpointComposer`: uses it for text kinds only.
  - `ReplayButton`: shows the no-check warning and the cancelled note.
  - `runReplay` config: includes the timeouts. `waitLonger` restores `runTimeouts`.
  - `ReportDownload`: uses the prefix.
- E2E: `e2e/recorder-audit.spec.ts` (kept in the repo as an audit spec). Cancel expects "cancelled" and no
  submission. Review edits expect 2 steps in the new order. The refused order with a checkpoint expects
  "Order refused" in the error. Missing target expects a failure under 30 s naming the locator. The HTML
  report test uses the new ids. The frame test launches with site isolation off and is marked as a
  harness workaround.
- Manual: record Submit, enable it only after 4 s, Replay, Cancel → "Replay cancelled", no order.

## Rollout and rollback

One PR, no migration, no feature switch. Revert the PR to undo. An older companion keeps working. With it,
Cancel stops only what the request close stops, so the companion should be updated with the extension.
Release note: replay and suite steps wait at most 15 s for an element (30 s for navigation), so a recording that
relied on longer waits now fails with the locator named.

## Open questions

1. Should Export **Replay** follow the Review test case (recommended), or keep replaying the raw
   recording with only a label? Recommended: follow it, because that is what the suite runs.
