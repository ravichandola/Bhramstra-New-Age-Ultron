# Long recordings without hard walls: design

Size: L · Author: Claude, for the user · Status: implemented. Save it as `docs/plans/2026-12-18-long-recordings.md`.

## Problem
A tester who records a long journey runs into limits that are spread across the code. Most of them fail silently or with a misleading message. The limit that actually stops long tests is time, not step count: every test gets 60 s, whatever its length, so a run fails long before it reaches the 500-step cap.

## Limit inventory (all read in code)
| Limit | Where | What happens when hit | Safety bound? |
| --- | --- | --- | --- |
| 60 s per test | `server/scan/suite/playwrightConfig.ts:8`, `src/regression/ciExport.ts:37`, `server/scan/replay.ts:107` | The test fails with a timeout. A spec only gets more time when steps set `timeoutSec`/`pauseSec` (`src/services/exportService.ts:1061`). **This is the real wall.** | No |
| Replay process killed after 90 s | `replay.ts:27,115` | Process killed: "Replay produced no report" | Partly |
| Panel waits 100 s for a replay | `src/scan/extensionWorker.ts:787` | One blocking POST from the MV3 worker | No |
| 500 steps per test | `server/scan/suite/validate.ts:9,83` | Misleading error "has invalid steps". Checked after blocks are inlined; nothing in the panel checks it first. | Yes |
| 2,000 actions + checkpoints | `validate.ts:10,93`, `replay.ts:28,38` | Suite: "too many recorded steps". Replay: "Invalid replay request payload" | Yes |
| 2 MB replay body | `server/scan/companion.ts:83,247-250` | 400 "Invalid JSON request body" (a 2,000-item recording is about 3 MB, so this hits first) | Yes |
| 24 MB suite body | `server/scan/suite/routes.ts:13` | 413 | Yes, keep |
| 200 suite items, 20,000 characters per string | `validate.ts:8,11,31` | Clear error | Yes, keep |
| 10,000 typed characters | `src/content/editable.ts:16`, `src/entrypoints/content.ts:420` | Text cut, gap note | No |
| Pending queue in `chrome.storage.local` | `src/shared/pendingQueue.ts:27`, `background.ts:85`, `wxt.config.ts:16` | Every append rewrites the whole array. With no `unlimitedStorage` the quota is 10 MB, and a failed write is swallowed by `.catch(() => {})`: **steps are lost silently** | No |
| 256 KB inline recording | `src/backend/testCaseSync.ts:8`, SQL `20261211090000:209` | Moves to Storage (bucket limit 50 MB, line 100) | Fine |
| 500 steps per reusable block | `20261215110000_reusable_blocks.sql:17` (check constraint) | Sync fails | Keep (no auto blocks) |
| 60 min per suite run, 20,000 characters per table check, 5,000 table rows | `runner.ts:42`, SQL `20261224090000:35` | Clear | Keep |

## Goals and non-goals
- Goal: a test case of up to 2,000 steps runs in the suite, in a replay and as an export, with a time budget that grows with its length.
- Goal: a multi-hour recording made with the panel closed loses no step, and if one is ever lost the tester is told.
- Goal: the tester sees a warning at 80% of a limit, with **Split here**.
- Non-goals: removing the 2,000-item, 24 MB and 200-item bounds; chaining test cases in one browser context.

## Constraints and assumptions
The MV3 worker can stop at any time, so the queue and in-flight replay job ids live in storage. Local and team mode both have to work. Old companions and old stored records must still load.

Assumptions made without asking:
- Recording carries on while the panel is closed. I found no code that stops it.
- Team upload already shortens typed values to a preview (`redactForUpload.ts:91`), so long values never leave the computer.

**No measurements were taken** (read-only). Each generated step has bounded waits (3 to 15 s healing, a 5 s suggestion poll), so from the code a 60 s test fits only about 40 to 200 steps. Slice 1 measures this.

## Approach
1. **One limits module, `src/regression/limits.ts`** (pure): `MAX_RUN_STEPS`, `MAX_RECORDING_ITEMS = 2000`, `MAX_TYPED`, `runBudgetMs(steps)` = 60 s + 2 s per included step + the steps' own `timeoutSec`/`pauseSec`, capped at 30 min, and `limitStatus(counts) → {limit, used, max, level: 'ok'|'near'|'over'}[]`. The two validators, the replay check, the recorder and the UI all import it.
2. **Time budget, adaptive.** `buildPlaywrightSpec` always emits `test.setTimeout(runBudgetMs(...))` when it is over 60 s. That one change covers export, suite, CI zip and replay. `runReplay` sets the process timeout to the budget plus 30 s.
3. **Long replays become jobs.** When the budget is over 90 s, `POST /v1/replays` returns `{jobId}` (same retained-jobs pattern as scans). The worker polls `GET /v1/replays/:id` every 2 s and keeps the job id in `chrome.storage.session`, so a restarted worker carries on polling. Short replays stay as they are.
4. **Steps per test raised from 500 to 2,000**, equal to the item cap, but only if the slice 1 benchmark shows build plus run time growing linearly and companion memory staying under 500 MB at 2,000 steps. If not, keep the largest size that passed. The replay body cap goes from 2 MB to 24 MB, the same as suites (the byte cap is the real memory bound). A too-large body returns 413 with a clear message, and every refusal names the limit and the count.
5. **Capability `long-recordings`** in `/v1/health` (`companion.ts:233`). Without it the panel limits itself to 500 steps, 20,000 characters and 90 s, and says "Update the companion to run long test cases", following the `refuseTableChecks` pattern.
6. **Queue in chunks.** `createPendingQueue` stores chunks of up to 100 events under `<key>:<n>`, plus a small meta value `{v: 2, head, tail}` under the old key, so the panel's `onChanged` listener still fires. An append rewrites only the last chunk. `take` also drains an old array once, so an update in the middle of a recording keeps its events. A failed write is no longer swallowed: it counts up `lostEvents` in `chrome.storage.session` (a separate quota), sets the action badge to `!`, and the next drain adds the gap "N steps could not be saved". With `unlimitedStorage` (a decision for you) the 10 MB quota goes away.
7. **Typed text up to 100,000 characters.** The validator checks `inputValue` against its own maximum of 100,000. Replay types the value with one `fill`. Longer text is still cut and gets a gap note.
8. **UI.** `RecordingLimitBanner.tsx` in the Overview while recording, using the shared `Button` and token colours. At 80% of the item cap, or of the step cap the companion allows, it says "Long recording: 1,600 of 2,000 steps" with **Split here**. Split here stops this recording, which stays in history, and starts a new one at the current route on the same tab, titled "… (part 2)", with the precondition "Continues after <part 1>; starts in a fresh browser, signed in only". In Review, `validateTestCase` (`src/testcase/validate.ts`) adds an automation-readiness issue when the case would be over the limit after blocks are inlined, so the Admin Console shows it too.

## Alternatives considered
| Option | Why not |
| --- | --- |
| Raise every validator limit | They bound untrusted input to the companion. The byte cap stays the memory bound. |
| Split into reusable blocks automatically | The step cap is counted after blocks are inlined, so it does not help. It also fills the shared library and the 500-step block constraint. |
| Store long typed text as a file or env variable | A new kind of stored file, sync and export packaging for a rare case. An env variable breaks local replay. |
| Move the queue to IndexedDB in the worker | The merge logic (double-click, outcomes) lives in the panel, so this is a large refactor. Chunks fix the cost and the quota failure for much less. |
| Raise the blocking replay timeout only | A long fetch keeps the worker waiting and can be cut off when the worker stops. |

## Data and interfaces
- Queue: the old key holds the meta value, and old arrays are still read.
- Companion: the capability, the replay job routes, `inputValue` up to 100,000.
- `ReplayResult` gains `jobId?`.
- **Supabase: not affected.** `validate_case_for_submit` has no step cap, recordings over 256 KB already go to Storage, and `ci-suites` and the Edge bundle do not change. No migration.

## Failure modes
- Worker restarts during a recording: the chunks are in storage. During a replay job: polling resumes from session storage. If the companion has restarted, the job is gone and the panel says "Replay was interrupted".
- Storage full: steps are counted and reported, never silent.
- Old companion: refused with the update message.
- Malformed queue meta: read as empty, with a gap.
- Rolling the extension back during a recording loses the events still in chunks (rare; listed under risks).

## Security and privacy
No new data leaves the computer. `unlimitedStorage`, if approved, is a manifest change. All validators stay; only the step cap (with benchmark evidence), the replay body cap and the typed-text cap rise, still bounded.

## Testing
Unit:
- `limits.test.ts`: budget formula and cap; `limitStatus` at 79%, 80% and 100%.
- `validate.test.ts`: the limits at exactly 2,000 and 2,001, each with its clear message; `inputValue` at 100,000.
- `pendingQueue.test.ts`: chunks roll over; take drains the old array plus the chunks in order; with a slow fake, concurrent appends lose nothing; a failed write counts as lost.
- `exportCapture.test.ts`: the `setTimeout` line.
- `companionSuites.test.ts`: the replay job lifecycle and 413.
- `RecordingLimitBanner` test: Split here calls stop and then start with the route.

Database: one PGlite test that a 2,000-step case submits, which locks in that the SQL has no step cap.

E2E: extend `e2e/regression-suite.spec.ts` with a 300-step fixture that now passes.

Benchmark: `scripts/bench-long-replay.ts` with `fixtureServer` at 100, 500, 1,000 and 2,000 steps, measuring time and RSS.

## Rollout and rollback
The companion and the extension ship together. The capability keeps old and new working in either order. Rollback means reverting; nothing needs migrating.

## Files
- `src/regression/limits.ts` (new): shared limits and budget.
- `server/scan/suite/validate.ts`, `server/scan/replay.ts`, `server/scan/companion.ts`: limits, budget, jobs, capability, 413.
- `src/services/exportService.ts`: emit the time budget.
- `src/scan/extensionWorker.ts`: job polling and capability check.
- `src/shared/pendingQueue.ts`, `src/entrypoints/background.ts`, `src/services/liveSessionService.ts`: queue chunks, lost-step count, badge.
- `src/content/editable.ts`, `src/content/gaps.ts`: 100,000-character cap.
- `src/testcase/validate.ts`: readiness issue.
- `src/features/overview/RecordingLimitBanner.tsx` (new) and `OverviewTab.tsx`: banner and Split here.
- `wxt.config.ts`: `unlimitedStorage`, if approved.
- `scripts/bench-long-replay.ts`: benchmark.
- Docs: `recorder-capture-and-replay.md`, `regression-suite.md`, `companion.md`.

## Suggested slices
1. Limits module, clear messages (500 kept for now) and the benchmark. `Test runs: say which limit a long test case hits`
2. Time budget in spec and replay. `Test runs: long test cases get time to finish`
3. Capability, step cap raised per the benchmark, replay body cap, 413. `Test runs: run test cases up to 2,000 steps`
4. Replay jobs with polling. `Replay: long recordings replay without timing out`
5. Queue chunks and lost-step count, plus `unlimitedStorage` if approved. `Recorder: long recordings with the panel closed keep every step`
6. 100,000-character typed text. `Recorder: keep typed text up to 100,000 characters`
7. Banner, Split here and the Review readiness issue. `Recorder: warn before a recording gets too long, and split it`
8. Docs. `Docs: limits on long recordings`

## Risks
- The benchmark may show that 2,000 steps is too heavy; the cap then stays lower.
- Whether Chrome stops a worker that is waiting on a fetch is not confirmed here; slice 4 removes the long waits either way.
- Part 2 after Split here does not keep in-app state (for example a full cart).

## Decisions for the user
1. **Add `unlimitedStorage`?** I recommend yes. It is a manifest change, but I believe Chrome shows no install warning for it (please confirm before release), and it removes the 10 MB quota.
2. **Split here starts a new recording (part 2 starts in a fresh browser, signed in only).** I recommend yes. Chaining test cases in one browser session is a separate, larger feature.
3. **Raise steps per test to 2,000 only if the benchmark passes.** I recommend yes.
4. **Typed-text cap of 100,000 characters.** I recommend yes.

## As built
- The user approved all four decisions. `unlimitedStorage` was added to the manifest.
- The benchmark passed (4, 18, 35 and 68 s for 100, 500, 1,000 and 2,000 steps; companion process under 75 MB), so steps per test are 2,000.
- The 2 s per step is added only past the first 20 steps. The 60 s base covers those, and every shorter test keeps its exported spec unchanged.
- The queue meta value also carries a counter `n`, so it changes on every append and `chrome.storage.onChanged` always fires.
- A long replay can be cancelled with `DELETE /v1/replays/:id`.
- If the worker stops during a long replay the panel asks it to resume (`BHRAMASTRA_SCAN_REPLAY_RESUME`), which reads the job id from session storage.
