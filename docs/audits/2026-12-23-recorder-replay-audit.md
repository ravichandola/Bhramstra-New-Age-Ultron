# Recorder, review and replay audit (2026-12-23)

Audit of the test-case creation and automation journey through the real Chrome extension UI.
Product code was not changed. Evidence lives in [artifacts/2026-12-23/](artifacts/2026-12-23/).
The audit itself changed no product code. The fixes came afterwards, on branch `fix/replay-trust`; [section H](#h-after-the-fixes)
has the rerun.

## A. Verdict

**Usable with limitations, not ready for unattended trust.**

- The basic journey works: record, pause/resume, add checkpoints, save, reopen, press **Replay in browser**,
  authorize, add to a suite and run it. Duplicate-row Edit buttons kept the right row through reorder, a wrapper,
  a similar button, delayed rendering and a changed counter (3/3).
- Three problems undermine trust in a **Green** result:
  1. **Cancel replay does not cancel** a short replay. The order is still submitted and the panel shows Green (4/4).
  2. **Review edits (reorder, delete) are ignored by the Export tab's Replay and its Playwright download.**
     Suite runs honour them. The same case can pass in one place and fail in the other (4/4).
  3. **A replay with no checkpoint is Green even when the business operation is refused.** Nothing in the UI says
     that Green means only "the actions ran".
- *Retracted:* the first version of this report listed a cross-origin iframe click as recorded on the `<iframe>`
  element. That was a harness artefact; see finding 2.

## B. Environment and boundaries

| Item | Value |
| --- | --- |
| Commit | `049322ae` on `main`, worktree clean except the untracked audit files |
| Extension | `dist/` built from that commit (manifest dated 2026-12-23 00:12), loaded unpacked |
| Browser | Playwright Chromium 161.0.8219.4, headed, persistent context with the extension |
| Companion | In-process `startScanCompanionServer` from the working tree, protocol 1, headless replay, disposable pairing token |
| Application | [`scripts/audits/recorder-fixture.ts`](../../scripts/audits/recorder-fixture.ts), a disposable local page (`127.0.0.1` with a `localhost` iframe as the other origin) |
| Spec | [`e2e/recorder-audit.spec.ts`](../../e2e/recorder-audit.spec.ts). Every start, stop, checkpoint, replay, authorize and suite action uses real panel controls |

Ground truth comes from the fixture's own event log (`/event?action=…`), not from the recorder or its selectors.
The suite test also reads IndexedDB to record what was stored. It injects nothing.

**Out of scope or blocked:** team submission, approval and shared execution (no staging accounts). A real
installed companion through the native host (the in-process server was used). Manual human-speed timing.
Everything in section G.

**Kinds of evidence**

- **UI:** real panel controls driven by Playwright in a headed browser with the real extension (`ui*/`).
- **Browser checks:** existing repository e2e specs ([`existing-recorder-rerun.json`](artifacts/2026-12-23/existing-recorder-rerun.json), [`supporting-results.json`](artifacts/2026-12-23/supporting-results.json)).
- **Unit:** `pnpm verify` ([`verify.log`](artifacts/2026-12-23/verify.log)): typecheck and unit tests passed.
- **Code:** root causes in section E were read from source and are labelled as such.

## C. Coverage matrix

Status counts first-attempt results only. No recorded test was repaired before replay.

| Case | Expected target / outcome | Recorded step / locator | Fragility warning | Replay | Actual outcome (event log) | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Label input, button by role, pause/resume, text + enabled checkpoints, saved and reopened | `customer=Audit Co`, `submit=saved`, Save draft (while paused) not recorded | `label=`, `role=button[name=]`; paused click absent | none | Green 3/3 | matched 3/3 | Pass | `ui-session1/…lifecycle…json`, `-run1..3.png` |
| Duplicate Edit per row, reorder first/last, wrapper, similar button, delay, `Cart (1)` → changed | `edit=beta` only, cart opened | row-scoped role locator | none | Green 3/3 | `edit=beta` only, 3/3 | Pass | `…duplicate-row…json`, `-mutation1..3.png` |
| Placeholder, textarea, checkbox, radio, native select, `data-cy`, icon-in-button, clickable card, contenteditable, `<dialog>`, custom listbox; IDs regenerated | 13 business events | mixed (`label=`, `role=`, test attribute) | none | Green 1/1 | 13/13 matched | Pass | `…form-controls…json` |
| Same-origin iframe button | `frame=clicked` | `(in iframe: Same origin)` with frame path | none | Green | fired | Pass | `…frame-shadow…json` |
| Cross-origin iframe button | second `frame=clicked` | with site isolation off: `Click on "Frame save" button (in iframe: localhost)`, cross-origin frame path | none | not replayed in the audit spec yet | recorded correctly 2/2 (Playwright click and mouse) | Pass (recording); replay Not tested | finding 2 |
| Open and closed shadow DOM, hover menu, date, file upload, `confirm()` | events fired | role/label | none | Green | all fired | Pass | same |
| Wrong expected text (`Order LOST`) | fail on the checkpoint step | | | Failed, step 2, expected/received shown | correct attribution | Pass | `…wrong-checkpoint…json` |
| Target removed before replay | fail, no other button clicked | | | Failed after **61 s**, "Test timeout of 60000ms exceeded" | nothing clicked | Pass (detection), poor message | `…missing-recorded-target…json` |
| Business refused, no checkpoint | should not read as verified | | | **Green** | `submit=refused` | Fail (communication) | `…action-only…json`, `-business-refused.png` |
| Business refused, text checkpoint `Order saved` | fail on the checkpoint, show actual text | checkpoint locator `text="Order saved"` (picked over `#outcome`) | none | Failed, but says **"element(s) not found"** | `submit=refused` | Pass (detection), misattributed | `…live-checkpoint-versus-failed…json` |
| Cancel a short replay before its action | no submission, cancelled result | | | **Green** | `submit=saved` (4/4) | **Fail** | `ui/…cancel…json`, `…cancel…-final.png` |
| Review: reorder, edit, delete a step, then Export Replay | 2 steps, new order | stored test case has 2 steps in new order | | Green, **3 steps in original order** | `draft, submit, cart` (deleted Cart ran) | **Fail** | `ui/…review-edit…json` |
| Locator alternative chosen in All steps | saved for export | 4 alternatives, uniqueness shown | DOM position fallback flagged fragile | saved | | Pass | same |
| Export Playwright spec, download, run with `playwright test` | `submit=saved` | | | 1 passed | matched | Pass | `ui-session1/downloaded-recording.spec.ts` |
| Authorize → suite → run | 1 passed | | | 1 passed, 0 failed, 0 flaky | `customer`, `submit=saved` | Pass | `ui-session1/lifecycle-suite.png` |
| HTML report download | report distinguishes run from recording | | | | | Not tested: the audit test failed on two `export-download-btn` elements (a test bug, not a product failure) | `audit-final-runner/…succe…/error-context.md` |
| Duplicate scoping, aria-labelledby, open shadow duplicates, nested same-origin frames, cross-origin payment frame **typing**, stable over generated id | | | | existing e2e | | Pass 6/6 | `existing-recorder-rerun.json` |
| confirm/Cancel, drag and drop, Cmd/Ctrl shortcut, board drag, srcdoc/about:blank frames, Back/Forward/Reload, sign-in provider round trip, canvas stroke | | | | existing e2e | | Pass 8/8 | same |
| Browser restart recovery, closed last tab then Resume | | | | existing e2e | | Pass 2/2 | same |
| Export replay engine, healing disclosed, table and PDF checks, suite pass/fail/flaky, Stop, password redaction | | | | existing e2e | | Pass 27/27, 2 skipped (third-party demo sites) | `supporting-results.json` |
| Pagination, virtualized lists, autocomplete with server suggestions, portal menus, viewport change for point actions, download as a step, SPA pushState without reload | | | | | | Not tested | |
| Missing or restarted companion during a panel replay | | | | | | Not tested (only the auto-launch spec exists) | |
| Team submission, approval, shared execution | | | | | | Blocked: no staging accounts | |

## D. Metrics

| Metric | Result |
| --- | --- |
| Panel replays of the main journey, first attempt, Green and business outcome matched | 3/3 |
| Duplicate-row resilience runs that edited the correct row | 3/3 |
| Wrong-target actions marked Green | 1 case: Review-deleted step 4/4 (the cross-origin case was retracted) |
| Deliberate failures detected (wrong value, missing target, refused with checkpoint) | 3/3 |
| ... of those attributed with the actual value shown | 1/3 (wrong value). Missing target shows only a test timeout; refused order shows "element(s) not found" |
| Action-only replays that flagged a refused business operation | 0/1 |
| Cancel requests that stopped the replay | 0/4 (1 earlier session + 3 independent repeats) |
| Review edits honoured by Export Replay | 0/4 |
| Missing or duplicate steps in the main journey | 0 missing, 0 duplicate; the paused click was correctly omitted |
| Manual locator corrections needed for the passing journeys | 0 |
| Time from Start to saved case with 2 checkpoints (automated input) | 4.7 s. Human time not measured |
| Time until the missing-target failure is shown | 61 s |
| Existing recorder e2e (rerun today) | 16/16 passed |
| Supporting e2e (earlier session) | 27 passed, 2 skipped, 0 failed |

## E. Findings, by severity

### 1. Critical: Cancel replay does not stop a short replay, and the result is Green

- **Steps.** Record one click on Submit order. Make the button enabled only after 4 s. On Export, press
  Replay in browser, then Cancel replay at once.
- **Expected.** The replay stops, nothing is submitted, and the panel says it was cancelled.
- **Actual.** The order is submitted (`submit=saved`) and the panel shows `Green · 5.3s`. Reproduced 4/4.
- **Impact.** A tester who cancels to stop a destructive run is told it passed, and the action still happened.
- **Cause (code).** The companion runs a replay as a pollable job only when the panel sends the async header **and**
  `replayBudgetMs(replay) > BASE_BUDGET_MS` ([server/scan/companion.ts:320](../../server/scan/companion.ts#L320)).
  A short replay answers in the same request, so there is no `job.id`. `cancelReplay` sets `job.cancelled`
  but sends nothing ([src/services/replayService.ts:54](../../src/services/replayService.ts#L54)), and
  `replaySession` never checks the flag after the first response, so it returns the Green result.
- **Evidence.** [ui/audit-cancel-short-replay-before-its-business-action.json](artifacts/2026-12-23/ui/audit-cancel-short-replay-before-its-business-action.json),
  [screenshot](artifacts/2026-12-23/ui/audit-cancel-short-replay-before-its-business-action-final.png),
  [rerun-independent/](artifacts/2026-12-23/rerun-independent/).

### 2. Retracted: cross-origin iframe click (test harness artefact, not a product bug)

- **First reported.** The step was `Click on "Other origin" element` (`[title="Other origin"]`, top frame) and
  the replay was Green without the inner button firing.
- **Why it is retracted.** Without the extension, in plain headed Chromium, Playwright's
  `frameLocator(...).click()` on a cross-origin (out-of-process) iframe never reached the inner button:
  no `frame=clicked` event. In headless it did. The top document received the click on the `<iframe>`
  element, and the recorder recorded what it got. With site isolation off
  (`--disable-site-isolation-trials --disable-features=IsolateOrigins,site-per-process`), the frame stays
  cross-origin for scripts and the click reaches it. The recorder then records
  `Click on "Frame save" button (in iframe: localhost)` with a cross-origin frame path, for both
  `locator.click()` and `page.mouse.click()` (2/2). No `frame=clicked` happened while recording in the
  failing runs either, so the Green replay matched what was recorded.
- **Follow-up.** The audit spec's frame test must launch with site isolation off to exercise this path.

### 3. High: Review edits are ignored by Export Replay and the Playwright download

- **Steps.** Record Save draft, Submit order and Cart. On Review, edit step 2, move it up and delete step 3.
  Reload the panel: Review shows 2 steps in the new order. Press Replay in browser on Export.
- **Expected.** Two steps, Submit first, as on Review. This is also what a suite run does.
- **Actual.** Three steps in the recorded order, including the deleted Cart click (`draft, submit, cart`). Green. 4/4.
- **Cause (code).** [ExportTab.tsx:113](../../src/features/export/ExportTab.tsx#L113) passes the recorded actions
  (after cleanup) to Replay and to every download. The suite builds its spec from the test case's steps
  ([src/regression/spec.ts:24](../../src/regression/spec.ts#L24)). No document says which one each button uses.
- **Impact.** A tester checks a fix with Replay, sees Green, and the suite runs a different test. Or a deleted
  step that changes data still runs.

### 4. High: a checkpoint locator is built from the text it checks, so a wrong value reads as a missing element

- **Steps.** Add a Text equals checkpoint on `#outcome` (`Order saved`). Make the business refuse (`Order refused`). Replay.
- **Expected.** "Expected 'Order saved', received 'Order refused'" on the checkpoint step.
- **Actual.** The checkpoint uses `text="Order saved"`, picked over the unique `#outcome` candidate. The report says
  `Error: element(s) not found`.
- **Impact.** The tester looks for a broken locator instead of a business failure, which is the wrong next step.
- **Evidence.** [ui-session1/…live-checkpoint-versus-failed…json](artifacts/2026-12-23/ui-session1/audit-successful-live-checkpoint-versus-failed-replay-and-HTML-report.json)
  (`recording.checkpoints[0].locator`, `refused-with-check.text`).

### 5. Medium: Green without a checkpoint is not labelled

- **Actual.** A replay with only actions is `Green` while the app refused the order. The panel does say "No failed
  checkpoint or replay to report", but nothing says that no outcome was checked.
- **Suggestion.** Show "Actions ran, no outcome checked" (or amber) when a replay has no checkpoint.

### 6. Medium: a missing target takes 61 s and reports only a test timeout

- **Actual.** "Test timeout of 60000ms exceeded" on step 1. It does not say that the element was not found, or
  which locator was tried.
- **Impact.** The tester waits a minute and still has to guess.

### 7. Low (testability): two buttons share `data-testid="export-download-btn"` on Export

This broke the audit's HTML report test. It is not a user-facing bug.

### 8. High (found while fixing): an upload step replays Green without uploading anything

- **Steps.** Record choosing a file in an `<input type="file">`, then press **Replay in browser**.
- **Expected.** The replay uploads a file, or fails and says that it needs one.
- **Actual.** The generated step reads its file from `process.env.UPLOAD_1`. The companion never sets that variable, so
  the step calls `setInputFiles([])` and passes. The fixture's upload field stayed empty while the replay was Green
  (`uploadReplayed: false` in the after-fix frame case).
- **Impact.** A false pass on any journey that uploads a file.
- **Fixed** on `fix/upload-replay`. Without `UPLOAD_n`, the step uploads a stand-in with the recorded name, and the
  replay says so. With no recorded name, it fails and names the input. The audit spec now asserts the upload.

## F. Highest-value fixes for the test engineer

1. Make Cancel work for every replay: run every panel replay as a job, or check `job.cancelled` after the first
   answer and abort the request so the companion stops. Show "Cancelled", never Green.
2. Fix the audit spec's cross-origin frame test so it runs with site isolation off (harness only).
3. Run the same steps everywhere: build Export Replay and downloads from the reviewed test case once one exists,
   or label the button "Replay the raw recording".
4. Never use the asserted text as a checkpoint's locator. Prefer ID, role or test attribute, so a failure shows
   expected versus actual.
5. Say what Green means: mark replays with no checkpoint, and give the missing-element error a shorter per-step
   timeout that names the locator.

## G. Unverified areas and blockers

- Team submission, approval and shared execution: **blocked**, no staging accounts or backend for the audit.
- Companion missing or restarted during a panel replay, and the native-host launch path: **not tested** (in-process companion).
- HTML report content and download: tested only after the fixes (section H). The first run could not reach it because of the duplicate test id.
- Pagination, virtualized lists, server autocomplete, portal menus, viewport change for point actions, SPA
  pushState navigation and download steps: **not tested** in the UI.
- Cross-origin iframe click with a real human mouse in a site-isolated browser: **not tested**. Replay of the correctly recorded step: **not tested** in the audit spec.
- Human recording time and time-to-diagnose with a real tester: **not measured**.

## H. After the fixes

The fixes were rerun on 2026-12-23 against a rebuilt `dist/`, with the same spec
(`e2e/recorder-audit.spec.ts`) and fixture. All 10 cases passed. Evidence is in `artifacts/2026-12-23/ui-after-fix/`.

| Finding | Before | After |
| --- | --- | --- |
| 1. Cancel | The order was still submitted and the result was Green (4/4) | "Replay cancelled" in about 1.3 s, no submit afterwards, never Green (3/3 repeats plus the full run) |
| 3. Review edits | Export Replay ran the raw recording | Export Replay ran the 2 reviewed steps in the reviewed order and was Green; events were `submit`, then `draft` |
| 4. Text checkpoint | A wrong value read as "element(s) not found" | The failure says `Order refused` and shows expected versus actual |
| 5. Green with no check | Not labelled | Each Green replay with no outcome check shows "Actions ran; nothing checked the outcome." |
| 6. Missing target | 61 s, test timeout only | 15.9 s, `Timeout 15000ms exceeded`, with the role locator that was tried |
| 7. Duplicate test id | The HTML report test could not run | The bug report download uses `bug-export-*`; the HTML report test passes |

**Why Cancel failed: the cause.** Cancel had two gaps. First, the panel ignored Cancel until a short replay
answered. Second, the companion never learned that the panel had given up. Chrome keeps the localhost connection
open when an extension service worker aborts a fetch, so the companion's "request closed" event came only after the
run had finished. Now every panel replay runs as a companion job, however short, and Cancel deletes that job by its
id. Stopping a job ends the whole Playwright process group, workers included.

**Release note.** Replay and suite steps now wait at most 15 s for an element (30 s for navigation). A recording
that relied on longer waits now fails, with a message naming the locator that was tried.

## Answer

**Can a tester record a representative flow, trust that replay acts on the intended controls, and diagnose failures
from the report?** Partly. Recording is fast and accurate for same-document controls, open and closed shadow DOM,
same-origin frames and duplicate rows, and those replays act on the right element. Replay **cannot** yet be trusted
blindly. A cancelled run still acts and reports Green. Export Replay ignores Review edits. A run with no checkpoint is Green whatever the app did. Diagnosis is good for
a wrong value on a stable element. It is misleading when the checkpoint locator depends on the text, and slow for a missing element.

**What still requires manual work:** adding a checkpoint to every journey, because Green otherwise proves nothing.
Re-running through a suite after Review edits.
Telling "element not found" apart from "wrong value" by reading the Playwright call log.

## Artifact index

The artifacts are local evidence (screenshots, run logs) and are not committed. Rerun the spec with
`AUDIT_OUT=<folder> pnpm exec playwright test e2e/recorder-audit.spec.ts --workers=1` (after `pnpm build`) to
produce a fresh set; without `AUDIT_OUT` it writes to `test-results/recorder-audit/`.

- `ui-session1/`: the earlier session's UI evidence (all 10 audit cases).
- `ui/`: the same files, with the cancel, cross-origin frame and Review-edit cases overwritten by the independent rerun (third repeat).
- `rerun-independent/`: Playwright error contexts for the independent 3× rerun.
- `audit-final-results.json`: the earlier full audit run (7 passed, 3 failed).
- `existing-recorder-rerun.json`: 16 existing recorder e2e specs, rerun today.
- `supporting-results.json`, `verify.log`: supporting e2e and unit/type checks.
- `ui-after-fix/`, `after-fix-runner/`: the full rerun after the fixes (10/10), with its Playwright output.
