# Never lose a click: design

Size: L · Status: implemented (user approved all recommended decisions). Differences from the design: `findClickable` no longer takes a `cursor:pointer` element, because the new path finds the outermost one; an element with no name and no sign is blank at any size.

## Problem
Today a click on a custom control is recorded only if the page visibly reacts. Custom controls are `div`s without button or link semantics: toggles, clickable rows and cards, icons, clicks that only send analytics. When the page does not react, the step is silently dropped from the tester's flow.

**Why clicks are dropped today** (`src/entrypoints/content.ts` around line 730, `clickTarget.ts`, `inferredClick.ts`):
1. `findClickable` looks for a `cursor:pointer` element in the **first 4 targets only**, and takes the innermost one. Because `cursor` is inherited, that is usually an inner span, not the control itself. Inline `[onclick]` is seen; handlers added by React, Vue or Angular are not.
2. Otherwise `watchPlainClick` runs. It returns silently inside a field, editor or `label`.
3. `looksLikeControl` refuses the element when:
   - text is selected anywhere on the page;
   - it has no `aria-label` and no text (**icon-only elements**);
   - its name is longer than 80 characters (**rows and cards**);
   - it covers more than 60% of the viewport.
4. The click needs a reaction within **600 ms**: a change at most 3 ancestors up (only some attributes count), a new URL, a new request, or a snapshot diff.
   - **The request and snapshot signals are switched off while an earlier step's outcome is still settling** (`busy`). That lasts up to 5 s, or 30 s while a request runs, so fast flows lose clicks.
   - Clicking again settles the earlier click early, before it has had its 600 ms.
5. If there is a reaction but no locator, `MISSED_CLICK_GAP` is reported **once per recording**, so every later missed click is silent.
6. `e.isTrusted` is never checked, so clicks fired by page scripts can be recorded.

## Goals and non-goals
- Goal: every trusted click on a custom control, a row, a card or an icon becomes a step **at click time**, marked `likely` or `unsure`.
- Goal: no steps from clicks on blank areas, text selection (drag, triple-click), scrollbars, drags, or the second click of a double-click.
- Goal: unsure steps are visible, can be removed in bulk, and cannot break a replay until someone confirms them.
- Non-goal: "click outside to dismiss" on a blank area. It keeps today's watcher and gap. Canvas drag and PDF are not covered either.

## Constraints and assumptions
- Everything runs in the content script; the worker is not involved. The new setting is read from `chrome.storage.local`, so a worker restart is harmless.
- Local and team modes behave the same. Old recordings have no new field, so they are treated as fully confident.
- Assumed: the setting for unsure clicks is **on by default**, because you want zero configuration.

## Approach
A new pure module, `src/content/plainClick.ts`:
- **`isNoiseClick({trusted, detail, moved, selection, target, x, y})`** says to skip a click when:
  - it is not trusted;
  - `detail` is 0 (keyboard activation; the existing key step covers it) or 3 or more (a triple-click selects text);
  - the pointer moved more than 8 px after pressing (reuses the `pointerDrag` state);
  - a selected range overlaps the target;
  - the point is outside the target's client box (a scrollbar).
- **`pickPlainTarget(targets, view, handled)`** returns `{ target, confidence, signals } | { blank: true }`. It walks up to 10 ancestors and stops at `body`. Signals:
  - `pointer`: the element at the top of the chain with `cursor:pointer` (its parent is not pointer), at most 60% of the viewport;
  - `hint`: `jsaction`, `x-on:click`, `@click`, `hx-get/post`, `data-toggle`, `data-bs-toggle`, `data-click*`, `aria-haspopup`, `aria-expanded`, `aria-controls`, or a class matching `btn|button|clickable|toggle|chip|card|tile|menu-item`;
  - `row`: `tr`, `[role=row]`, or an `li` in a list, listbox or menu;
  - `focusable`: `tabindex="-1"`;
  - `icon`: `svg`, `img` or `i` up to 64 px. The step goes to the nearest ancestor with an `aria-label` or `title`, at most 3 levels up, else the icon itself.
  - `handled`: the proxy for `onclick`. A content script cannot see listeners, so a **bubble-phase `window` listener** checks whether the click came back with `defaultPrevented`, or never arrived at all (the page stopped it).
- **Target and confidence:**
  - Target, in order: the pointer element, else the nearest element with a hint or row signal, else the innermost element with its own name (text up to 80 characters, `aria-label`, `title` or `alt`).
  - Confidence: any signal means `likely`. A named element with no signal is `unsure`.
  - Blank: no name, no signal and more than 25% of the viewport. That goes to the old watcher and gap.
- **Wiring in `content.ts`:** where `findClickable` returns null, call `isNoiseClick`, then `pickPlainTarget`, then `emitAction` straight away with `inferred`, after `recordHoverReveal` and `flushPendingInput`. A click with `detail === 2` on the same target uses `formatDoubleClickStep`, as the semantic path does. Steps are recorded immediately, which removes the 600 ms window, the `busy` rule and the early settle. `createInferredClicks` and `looksLikeControl` stay for blank clicks only.
- **Confidence after the fact:** `effectiveConfidence(action)` treats an `unsure` step as `likely` once a non-empty `outcome` arrives (outcomes already come for every step). No new message is needed.
- **Locators** (`src/locators/engine.ts`): today a container or row scope is added only when there is a role and name. Changes:
  - when there is none, add `[scope, text]` ("Text inside a named container") and `[row key, text]`;
  - add stable attribute candidates `[aria-label=…]`, `[title=…]` and `[alt=…]`, checked with `safe()` and `generatedValue()`;
  - the `cssPath` fallback stays marked fragile.
- **Review:**
  - Steps panel: a "Likely" or "Unsure" chip that names the signals, a "Needs review (N)" filter, and "Delete N unsure clicks" with a confirm.
  - Review tab: unsure steps are generated with `unsureClick: true` and `optional: true`, so replay skips them if the element is gone. Each gets a badge with **Keep** (clears both flags) and the list gets **Leave out all N** (sets `included:false`, which can be undone).
  - Admin Console: a read-only "Unsure click" badge.
- **Setting:** "Record clicks with no visible effect" in the panel's Record settings. It is stored in `bhramastra:recorderPrefs`, and the content script reads it and listens on `storage.onChanged`. Off means unsure clicks are skipped. Likely clicks are always recorded.

## Alternatives considered
| Option | Why not |
| --- | --- |
| Keep the reaction wait and only lift the size and name limits | Still misses analytics-only clicks, keeps the `busy` and early-settle losses, and labels arrive late |
| Patch `addEventListener` in the page (MAIN world) to find handlers | Frameworks put their listeners on the root, so it learns little. It must run before page scripts, adds more code in the page, and can break pages |
| Record every click with no filter | Clicks on blank areas and text selection fill the recording, and replays get flaky |

## Data and interfaces
- `ActionItem.inferred?: { confidence: 'likely' | 'unsure'; signals: ClickSignal[] }`
  - `ClickSignal = 'pointer' | 'hint' | 'row' | 'focusable' | 'icon' | 'handled'`
  - The same field is added to `LiveCapturedActionPayload`, and the mapping in `liveSessionService.ts` copies it (next to `position`).
- `TestCaseStep.unsureClick?: true`
- No field means fully confident, so old records load unchanged.
- **No database migration:** steps live inside JSON columns.
- `server/scan/suite/validate.ts` ignores unknown fields, so it needs no change. Its limits (500 steps per test, 2,000 items per recording) are closer to being hit; see Risks.
- `supabase/functions/_shared/expandBlocks.js` copies steps as they are. **Do not edit the files it is built from** (`exportService.ts`, `blocks/*`, `branches.ts`, `regression/redact.ts`). Otherwise the bundle must be rebuilt. The `optional` logic therefore goes in `generate.ts`.

## Failure modes
- Worker restart: steps already go through the stored queue, and the setting lives in storage.
- Page script fires `el.click()`: not trusted, so ignored on the new path.
- Huge or deep DOM: the walk stops at 10 levels.
- Unsure step whose element is gone on replay: optional, so it is skipped, not failed.
- Same gesture reported twice: there is one click event per gesture, the semantic path wins, pressed options are released through `pressed.clicked`, and clicks right after a drag stay blocked by `suppressClickUntil`.

## Security and privacy
- No new permissions, and nothing new leaves the computer.
- The signals are fixed words.
- Text locators of rows and cards can hold a person's name. The existing `safe()` and `DATA_IN_TEXT` checks apply. Add a line to the recorder doc's sharing note.

## Testing
- Unit:
  - `plainClick.test.ts`: a table of about 25 HTML cases, each with its expected decision, target and signals.
  - Engine tests for scoped text and attribute candidates.
  - `content.capture.test.ts`: the plain path end to end. `isTrusted` comes from a small helper that tests mock.
  - `deleteActions` in `MockSessionService` renumbers the steps once.
  - `generate.ts`: unsure steps get `unsureClick` and `optional`.
  - `effectiveConfidence`.
  - ActionsTab and ReviewTab: the filter, the bulk actions and Keep.
- Database: not affected.
- E2E: new `e2e/recorder-every-click-live.spec.ts`. A scripted session of about 20 gestures, 8 of them meaningful (div toggle, analytics-only pointer div, row, card, icon, plain text, double-click, `stopPropagation` handler), plus noise (blank area, drag-select, triple-click, scrollbar, drag). It asserts exactly 8 steps with the expected confidences. This is the **noise budget**. It needs `pnpm build` at the Verify stage.

## Rollout and rollback
Ship the slices in order; there is no migration. To roll back, revert the `content.ts` wiring: the stored `inferred` fields are then simply ignored.

**Files:**
- New: `/Users/ravichandola/Bhramastra/src/content/plainClick.ts` (decisions) and `src/testcase/clickReview.ts` (`effectiveConfidence`), each with tests.
- Changed:
  - `src/entrypoints/content.ts`: wiring and the bubble-phase proxy;
  - `src/entrypoints/background.ts` and `src/types/session.ts`: types;
  - `src/services/liveSessionService.ts`: mapping;
  - `src/services/mockSessionService.ts`, `sessionService.ts` and `src/store/useSessionStore.ts`: `deleteActions`;
  - `src/locators/engine.ts`: candidates;
  - `src/testcase/types.ts` and `generate.ts`: the flag and `optional`;
  - `src/features/actions/ActionsTab.tsx` and `ActionRow.tsx`: chip, filter, bulk delete;
  - `src/features/review/ReviewTab.tsx`: badge and bulk;
  - the Record settings component and a prefs helper: the setting;
  - `web/src/features/test-cases/StepList.tsx` and the console's step type in `web/src/domain`: badge;
  - `docs/recorder-capture-and-replay.md` and `docs/sidepanel-ui.md`.

## Suggested slices
1. About 150 lines: `plainClick.ts` and its table tests. "Recorder: decide which plain clicks are steps"
2. About 140 lines: types, payload mapping, `content.ts` wiring, the bubble-phase proxy, capture tests. "Recorder: record clicks on custom controls, marked by confidence"
3. About 120 lines: locator candidates and tests. "Locators: name custom controls by their text inside a named area"
4. About 150 lines: Steps panel chip, filter, `deleteActions` and tests. "Steps: show and clear clicks the recorder was unsure about"
5. About 130 lines: `generate.ts`, `clickReview.ts`, Review tab Keep and Leave out all, tests. "Review: confirm or leave out unsure clicks"
6. About 80 lines: the setting, prefs read by the content script, tests. "Recorder: a switch for clicks with no visible effect"
7. About 150 lines: console badge, E2E spec, docs. "Console: mark unsure clicks; docs and a live test"

## Risks
- **More steps:** recordings get closer to the validator limits of 500 and 2,000. The panel count and bulk delete keep this manageable.
- **Flaky replays:** unsure steps are optional until someone confirms them, and the E2E noise budget fails on regressions.
- **Class-name hints can be wrong:** they only ever produce `likely`, never a skipped click.

## Decisions for the user
1. Should "Record clicks with no visible effect" be on by default? **Recommend on.** It matches "never lose a click", and unsure steps are optional and removable in bulk.
2. Should unsure steps replay as optional until confirmed? **Recommend yes.** The other choice is that they fail the run.
3. Should the Admin Console get bulk removal too? **Recommend no for now:** a read-only badge, with review done in the side panel.
