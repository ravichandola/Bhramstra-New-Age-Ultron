# Canvas and pointer-surface gestures: design

Size: L · Author: Claude, for the user · Status: proposed (save as `docs/plans/2026-12-18-canvas-gestures.md`)

## Problem
Today a pointer gesture on a `<canvas>` is recorded wrongly. I worked this out by reading `src/entrypoints/content.ts:861-912` and `src/content/clickTarget.ts:67`; I did not run it. In `pointerup`, `followedPointer` returns false for a plain canvas because it has no drag handle, no grab cursor and does not move itself. So no drag is recorded. The browser's `click` then fires on the canvas, and `findClickable` returns the canvas, so the step becomes **one click at the release point** (`position` comes from `pointIn` at line 793). A canvas with a `grab` cursor (maps) passes `followedPointer`. `elementsFromPoint` then leaves out the canvas and its ancestors, so the step is either a made-up "Drag canvas to <some overlay>" or, again, a click at the release point. Wheel events are not recorded at all: there is no `wheel` listener, and the scroll tracker only feeds `scrollReveal`. Zooming a map or chart is lost.

## Goals and non-goals
- Goal: a drag, stroke or long press on a canvas, SVG chart or pointer surface becomes one step. It replays as a trusted mouse press, a path and a release, and still works at another window size.
- Goal: wheel and pinch-zoom (Ctrl+wheel) on a surface becomes one step.
- Goal: a drawn signature never leaves the computer.
- Non-goal: checking canvas pixels. Multi-touch, right-button and middle-button drags are recorded as a gap. Touch emulation is out of scope; pen and touch input replay as a mouse.

## Constraints and assumptions
- The gesture is put together inside the content script and sent as one message, so a worker restart does not affect it.
- Old recordings and old companions must keep working.
- Validators fail closed.
- No new permissions.
- Assumption: points are relative to the surface's box, because most canvas apps scale with their element. The "pixels" anchor is there for apps that do not.

## Approach
1. **Finding the surface.** New module `src/content/gestureSurface.ts`. `gestureSurfaceFor(targets)` returns the first match in this order: `canvas`; the outer `svg` (no `ownerSVGElement`, at least 24x24 px); `[role=application|slider]`; an element with computed `touch-action: none` that does not match `DRAG_HANDLE`. A canvas or SVG beats drag handles, so a kanban board drawn on a canvas counts as a gesture. A DOM drag handle beats `touch-action`. The same module has `looksPersonal(el)`: the label, id, class or nearby text matches `/signature|sign here|unterschrift|signatur|firma|initials/i`.
2. **Capture** in `content.ts`, inside the existing pointer listeners.
   - On `pointerdown` (primary pointer, left button) on a surface: save the rect, the modifiers and the time.
   - On `pointermove`: buffer `[clientX, clientY, t]`, at most one point every 8 ms. Above 4,000 raw points, drop every second point.
   - On `pointerup`, once the pointer moved more than 8 px or was held at least 500 ms: `simplifyPath` and emit one `click` action with `gesture`, plus `position` set to the end point. Set `suppressClickUntil` so the native click is not recorded as well.
   - Nothing is recorded on `pointercancel`, on `pagehide`, or when a move arrives with `buttons === 0`. A second pointer reports a gap once.
   - A surface gesture always wins over the drag branch.
   - Wheel events on a surface are merged into one step while they keep coming less than 400 ms apart. Deltas are summed and capped at ±10,000.
3. **Label.** `formatGestureStep` in `stepFormatter.ts`, built on the pure `describeGesture`. Examples: `Draw on "Signature" canvas`, `Drag on "Sales chart" from 12%, 40% to 80%, 60%`, `Press and hold on "Map"`, `Zoom in on "Map"`.
4. **Replay.** In `exportService.ts`, a new branch placed before the `position` branch emits `replayGesture(loc, {...})` or `replayWheel(loc, {...})`. Each helper is written into the spec once.
   - `replayGesture`: scroll into view; wait until the box is the same on two reads 100 ms apart (2 s at most) and two animation frames have passed; press the modifiers; `mouse.move(start)`; `mouse.down()`; wait `min(holdMs, 2000)` if it was at least 200 ms; for each segment, `mouse.move(p, { steps: clamp(dist/10, 1, 30) })` at the recorded pace, squeezed into 3 s at most; `mouse.up()`; release the modifiers in a `finally` block.
   - A point outside the window fails with: "Gesture point is outside the window; make the window larger".
   - `replayWheel`: move to the point, then `mouse.wheel` in chunks of 100 px, with modifiers.
   - The observed outcome is checked through the existing waits.
5. **Asserting the result.** Checkpoints are not changed. The outcome observer already records DOM changes after the step, such as a tooltip, a "Signature captured" message, a coordinate readout or the next button becoming enabled. The tester adds `visible` or `text_contains` checks on that nearby DOM text. The doc says so.
6. **Review.** Side panel: a new `GestureReview` in `ActionRow`, next to `LocatorReview`, saved the same way (a Dexie transaction over `db.actions` and `db.sessionRuns`, then the store). It shows:
   - an SVG preview drawn with `var(--accent)`
   - the number of points and the duration
   - start and end as editable percentages, through `moveGestureEnds`
   - the anchor setting (scale or pixels)
   - a "Personal (signature)" switch

   Deleting works as it does today (exclude or delete the step). Admin Console: `StepInspector` shows a read-only `describeGesture` line, re-exported through `shared-kernel/testCases.ts`. This follows the current rule: "The words do not change what is clicked… record the step again".

## Alternatives considered
| Option | Why not |
| --- | --- |
| A new `ActionKind 'gesture'` | Every switch on `kind` would need to change (`ACTION_KINDS` in validate.ts, steps, coverage, reports, Console). Old builds would reject whole test cases. `click` plus a field follows the `dropTarget` pattern, and older code falls back to today's click at the release point. |
| Storing every pointer event in absolute pixels | Unbounded size, breaks on resize, and stores the signature at full detail. |
| Sending synthetic `PointerEvent`s in the page | `isTrusted` is false, and pointer-capture libraries ignore them. `page.mouse` gives trusted input. |
| Adding a path to `dropTarget` | It mixes up DOM drop zones with drawing. The `dragAndDrop` helper works differently. |

## Data and interfaces
In `src/gestures/types.ts`:
```ts
type GesturePoint = [x: number, y: number, t: number]; // 0..1 of the box, 3 decimals; ms since press
type GestureModifier = 'Alt' | 'Shift' | 'ControlOrMeta' | 'Control' | 'Meta';
type PointerGesture =
  | { type: 'path'; path: GesturePoint[]; box: { width: number; height: number }; holdMs: number;
      durationMs: number; modifiers?: GestureModifier[]; anchor?: 'scale' | 'pixels'; personal?: boolean; redacted?: true }
  | { type: 'wheel'; at: [number, number]; deltaX: number; deltaY: number; box: {...}; modifiers?: GestureModifier[] };
```
- `ActionItem.gesture?: PointerGesture`. `position` is kept as the end point so older code still replays something sensible.
- The path is simplified with Ramer-Douglas-Peucker at a tolerance of 0.004, then evenly resampled down to **at most 64 points**, which is about 1.2 KB. `t` is monotonic and capped at 60,000 ms.
- Modifiers use the same mapping as the shortcut steps.
- The payload is passed through `background.ts` `LiveCapturedPayload` and `liveSessionService.ts` (lines 49-50 and 293-294).
- `src/gestures/validate.ts` has `validateGesture` (DOM-free). It is used by `server/scan/suite/validate.ts` `validAction` (`a.gesture === undefined || validateGesture(a.gesture)`) and by the exporter, which falls back to `clickAt` when the gesture is malformed. Only whitelisted numbers and strings reach the generated spec.
- **Companion capability** `pointer-gestures` in `src/gestures/capability.ts`, following `src/tables/capability.ts`. `extensionWorker.ts` refuses an older companion with "Update the companion to replay canvas gestures".
- `expandBlocks.js` copies actions with `...rest`, so it needs no change.
- **No migration.** Actions are jsonb inside `recording`. SQL checks only the step assertion kinds (`validate_case_for_submit`) and the 256 KB inline limit; larger recordings already go to the bucket.

## Failure modes
| Situation | What happens |
| --- | --- |
| The worker restarts | No effect; the gesture is a single message. |
| Signed out, or offline | Stored locally, as now. |
| Companion missing or out of date | The capability message is shown, not a wrong replay. |
| A path with 100k points, or NaN in it | Capped or rejected. |
| The surface changes size before replay | Fractions scale with it. |
| The page scrolls during the gesture | Points are measured against the rect at press time. |
| Pointer released outside the window | Ends at the next move with `buttons === 0`. |
| Two people edit the same test | Unchanged: it is the steps that get edited, not the recording. |

## Security and privacy
- Gestures are stored locally like typed values.
- In `redactRecordingForUpload`, a gesture marked `personal` is replaced by a fixed stroke from (0.2, 0.5) to (0.8, 0.5) with 8 points, without timing, and gets `redacted: true`. `position` is reset to match.
- A local export uses the real path, because it is the user's own data.
- Reports and the markdown export show only the label.
- The privacy policy gets one line about this.

## Testing
- **Unit, node environment:**
  - `path.test.ts`: start and end are kept, at most 64 points, rounding and clamping, a zero-size box, 10k points run fast.
  - `validate.test.ts`: rejects bad types, NaN, more than 64 points, unknown modifiers.
  - `describe.test.ts`: drag, draw, hold, zoom in and zoom out.
  - `edit.test.ts`: waypoints are interpolated between the moved ends.
  - `capability.test.ts`.
  - Server `validate` test.
  - `redactForUpload` test.
- **jsdom** (`content.capture.test.ts`, with `getBoundingClientRect` mocked):
  - A canvas drag gives one action with a gesture and no extra click.
  - A tap stays a click.
  - `pointercancel` records nothing.
  - A drag on a drag-library handle still gives a `dropTarget` step.
  - Wheel events are merged (fake timers).
  - A second pointer reports a gap.
- **Export:** `exportInteractions.test.ts`. The helper appears once, the gesture branch is used before `position`, a malformed gesture falls back to a click, and modifiers are handled.
- **Panel:** `GestureReview.test.tsx`. **Console:** a `StepInspector` test for the summary line.
- **Database tests:** not needed.
- **E2E**, a new test in `e2e/recorder-capture-live.spec.ts`, with a fixture canvas that writes the end points of the last stroke and the pan centre into a `<p>`:
  - record with `page.mouse`, then check the gesture shape and the personal flag on the signature pad;
  - build the spec, replay it at another viewport size, and check the DOM text.
  - jsdom has no layout or pointer capture, which is why live Chromium is needed.

## Rollout and rollback
One PR, no migration. The companion is shipped together with the extension, and the capability gate covers users who do not update. To roll back, revert: the `gesture` field is then ignored, and those steps replay as today's click at the release point.

## Files
- `src/gestures/{types,path,validate,describe,edit,capability}.ts` and their tests: the pure model.
- `src/content/gestureSurface.ts` and its test: finds the surface and detects a signature.
- `src/entrypoints/content.ts`: capture and wheel merging.
- `src/content/stepFormatter.ts`: `formatGestureStep`.
- `src/types/session.ts`: `gesture` on `ActionItem`.
- `src/entrypoints/background.ts` and `src/services/liveSessionService.ts`: pass the payload through.
- `src/services/exportService.ts`: the `replayGesture` and `replayWheel` helpers and the new branch.
- `server/scan/suite/validate.ts`, `server/scan/companion.ts` and `src/scan/extensionWorker.ts`: validation and the capability.
- `src/backend/redactForUpload.ts`: the signature stroke.
- `src/features/actions/GestureReview.tsx` and `ActionRow.tsx`: review in the side panel.
- `web/src/shared-kernel/testCases.ts` and `web/src/features/test-cases/StepInspector.tsx`: the read-only summary.
- `e2e/recorder-capture-live.spec.ts`: live capture and replay.
- `docs/recorder-capture-and-replay.md`, `docs/automation-failure-scenarios.md` and `docs/privacy-policy.md`.

## Suggested slices
1. The gesture model (types, path, validate, describe) with tests. Commit: `Recorder: a bounded model for canvas gestures`.
2. Surface finder and capture of path gestures, plus payload pass-through, with jsdom tests. Commit: `Recorder: record drags and drawing on a canvas as one step`.
3. Signature redaction on upload, with tests. Commit: `Sharing: signatures drawn on a canvas stay on this computer`.
4. Replay in the export, with tests. Commit: `Export: replay canvas gestures with real mouse moves`.
5. Companion validation and capability gate, with tests. Commit: `Companion: run and validate canvas gesture steps`.
6. `GestureReview` and `edit.ts`, with tests. Commit: `Actions: review and adjust a canvas gesture`.
7. Console summary, with a test. Commit: `Test cases: show what a canvas gesture does`.
8. Wheel capture and `replayWheel`, with tests. Commit: `Recorder: record zoom and scroll on maps and charts`.
9. The live E2E and docs. Commit: `Docs: canvas gestures and how to check their result`.

## Risks
- `touch-action: none` may also match DOM drag libraries. Mitigation: `DRAG_HANDLE` takes precedence over it, and the e2e test runs the existing kanban spec.
- Maps with inertia react to release speed, so a squeezed replay may land somewhere else. Mitigation: the last segment keeps its real timing (up to 300 ms).
- Signatures are detected from words only, so some will be missed. Mitigation: the switch in the panel.

## Decisions for the user
1. **Signature on team upload:** replace it with a neutral stroke (recommended, the test still replays), remove the step, or upload the real path.
2. **Editing coordinates:** in the side panel only, with a read-only summary in the Console (recommended). Editing in the Console would need a new way to write recordings, with revisions.
3. **Wheel and zoom in this feature:** yes, as slice 8 (recommended), or later.
4. **Surfaces beyond canvas and SVG:** include `touch-action: none` and `role=application|slider` (recommended), or only canvas and SVG.
