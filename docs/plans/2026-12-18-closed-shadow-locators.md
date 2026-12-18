# Closed shadow roots: locators and replay

Size: L · Status: implemented (slices 1-5)

The tester approved all recommended decisions in the Decisions section.

## Problem
Today the recorder already looks inside closed roots with `chrome.dom.openOrClosedShadowRoot` (`src/content/clickTarget.ts` `insideClosedRoots`, and `listenInClosedRoot` in `src/entrypoints/content.ts`). It does this only to name the step. The locator it stores points at the host, with `position` and `unsupported` set. Replay then clicks a point on the host (`clickAt`) or clicks and inserts text (`typeAt`). If the layout or size changes, the step hits the wrong spot.

## Goals and non-goals
- Goal: a click or input inside a closed root (nested up to 5 deep) gets a real candidate, scoped to the host and selected by role and name, such as `page.locator('pay-widget').getByRole('button', { name: "Pay now", exact: true })`. It replays after a layout change in the exported spec, the companion replay and suite runs.
- Goal: old point-based steps replay exactly as they do today.
- Non-goals: closed roots built by declarative shadow DOM (`<template shadowrootmode="closed">`), table checks and the AI tester inside closed roots, and controls injected by other extensions.

## Constraints and assumptions
- The MV3 worker is not involved: capture happens in the content script, with no new stored state.
- Local mode, team mode and offline use are unaffected. No database change.
- `LocatorPlan` stays at `version: 1` and gets one new optional field.
- Playwright does not support closed-mode roots (its docs say so). Its CSS and role engines pierce open roots only.
- `chrome.dom.openOrClosedShadowRoot` needs no permission and works in isolated-world content scripts on Chrome 88 and later. The content script already runs in all frames.
- Assumed without asking: forcing roots open is acceptable inside a Playwright test browser.

## Approach
1. **Recording, read-only.** `captureLocator(el, documentId, { shadowRootOf })` takes a resolver. The content script passes `chrome.dom.openOrClosedShadowRoot`, falling back to `el.shadowRoot`. It is called only for elements where `canHostShadow(el)` is true: custom elements and the built-ins the spec allows. `elements()` and `matchSteps()` use the resolver, so match counts include every closed root, the same view the forced-open replay will have. `shadowScope` already walks closed roots through `getRootNode().host` and needs no change.
2. In `engine.ts`, the line that sets `unsupported` for any closed root is replaced. The plan gets `closedShadow: true`, and `unsupported` is left to the usual cases.
3. **Content script.** `recordClosedClick` and `flushPendingInput` capture the locator on the inner element. If `isSolid(plan)` holds (the selected candidate matches once and is not fragile), they send an ordinary click or input step with no `position`. Otherwise they keep today's path: host locator, point and `unsupported`. Today's behaviour is the floor.
4. **Replay.** `buildPlaywrightSpec` emits `openShadowLines()` once when any action or checkpoint locator has `closedShadow`. This covers export, companion `server/scan/replay.ts` and suite `runner.ts` through `buildRegressionSpec`. The emitted block:
   ```ts
   // Some steps are inside closed components. Playwright reaches only open ones, so this test opens them before any page script runs.
   test.beforeEach(async ({ context }) => { await context.addInitScript(() => { const attach = Element.prototype.attachShadow; Element.prototype.attachShadow = function (init) { return attach.call(this, { ...init, mode: 'open' }); }; }); });
   ```
   It works at context level, so it covers every frame and popup and runs before page scripts. It is constant text, so no caller data reaches it.
5. **Companion capability.** `closed-shadow` is added next to `table-checks` (`server/scan/companion.ts`). `src/locators/closedShadowCapability.ts` provides `hasClosedShadowStep(payload)`, and `src/scan/extensionWorker.ts` gates on it the same way table checks do. An old companion would silently drop the init script and fail, so instead the panel says "Update the companion to replay steps inside closed components".

## Alternatives considered
| Option | Why not |
| --- | --- |
| A MAIN-world `document_start` wrapper that forces `attachShadow` open while recording (like `net.content.ts`) | It changes the app the tester is testing. It must be always on, because roots attached before **Record** stay closed, and that touches every page. It cannot be detected on bot-guarded hosts and must be skipped there. Declarative roots are missed anyway. `chrome.dom` already works with none of these costs. |
| Replay through CDP (`DOM.getDocument({pierce:true})`, then `resolveNode`) | Chromium-only plumbing in every spec. Playwright cannot wrap the node as a Locator, so auto-waiting, role matching and healing are lost. |
| An init script that keeps roots closed and exposes them in a WeakMap, plus an evaluate helper | Same loss of Locator semantics. The specs become unreadable. |
| Keep the point and add an "inner" locator as a heal fallback | `healCandidates` skips fragile candidates, and a point is the fragile one. Two paths per step doubles the export logic. |

## Data and interfaces
- `LocatorPlan.closedShadow?: true` in `src/locators/types.ts`.
- New engine exports: `ShadowRootOf`, `canHostShadow`, `isSolid`. `matchSteps(steps, doc, shadowRootOf?)` defaults to `el => el.shadowRoot`.
- No new step kind, and `renderSteps`, `selectorOf` and `src/locators/playwright.ts` do not change. The Edge bundle `supabase/functions/_shared/expandBlocks.js` should therefore not change. Still run `pnpm functions:build`: `supabase/tests/expandBundle.test.ts` fails on any drift. If the bundle does change, redeploy the functions.
- Old records (`unsupported` plus `position`) take the `clickAt`/`typeAt` branches as before. `optObj(a.locator)` in `server/scan/suite/validate.ts` accepts the new field.

## Failure modes
- **`chrome.dom` missing or nesting deeper than 5:** the host is null, so the existing gap or point path runs.
- **Inner element has only a DOM-position candidate:** the point path, flagged as today.
- **Declarative closed root:** the init script cannot open it, so the step fails with a "not found" error. Documented as a limit.
- **A component that branches on `host.shadowRoot` or `root.mode`:** it may behave differently in replay. This is rare. The spec comment names the cause.
- **Mixed recordings:** forcing roots open could make an earlier plain `getByRole` match twice. This is prevented because capture already counts closed-root contents for every step.
- **Other extensions' closed overlays during recording** (Grammarly, password managers): they can inflate match counts. Such steps fail at replay, as they do today.
- **Huge DOM:** cost is the same order as today's walk. The resolver runs only on hosts.

## Security and privacy
- Roots are forced open only in the Playwright browser that runs a spec with at least one `closedShadow` step. That covers export runs, companion replay and suite runs. It never happens in the tester's own browser or the recording tab.
- Closed mode is encapsulation, not a security boundary. While a test runs, page and third-party scripts can read inside those components, and the spec comment says so.
- Names inside closed components ("Pay now") are now stored in locators. They pass the same `safe()` sanitisation and team redaction as any locator.
- No new permissions. No new data leaves the computer. The privacy policy only needs a sentence in the recorder doc.

## Testing
**Unit tests.** jsdom supports `attachShadow({mode:'closed'})`, and a resolver backed by a `Map` stands in for `chrome.dom`.
- `src/locators/__tests__/closedShadow.test.ts`:
  - the candidate is scoped to the host
  - duplicates in another closed root raise `matchCount`
  - nested closed roots chain correctly
  - `closedShadow` is set and `unsupported` is not
  - the default resolver keeps the old result
  - `canHostShadow` and `isSolid` return the right values
- `src/services/__tests__/exportCapture.test.ts`:
  - the init block appears once when any action or checkpoint has `closedShadow`, and never otherwise
  - new steps render `.click()` and `.fill()`
  - old `position` steps still render `clickAt` and `typeAt`
- `src/entrypoints/__tests__/content.capture.test.ts`: replace "clicks the host, at the point" with the inner role locator and no position. Add:
  - an unnamed inner element falls back to the point
  - with no `chrome.dom`, the gap path runs
  - closed-root typing gives a field locator
- `src/locators/__tests__/closedShadowCapability.test.ts` and the extension worker gate test.

**E2E** (needs `pnpm build`, run at Verify):
- Extend `e2e/recorder-capture-gaps-live.spec.ts`: the closed "Pay now" step now carries a role locator.
- Add a case to `e2e/export-replay.spec.ts`: the closed widget's button moves between recording and replay, and the exported spec passes. Also run the same spec without the init block and expect a failure, which proves the block is what works.

**Database:** not affected.

**Manual:** record a real Shoelace or Ionic closed-mode component, export the spec, resize, then replay.

## Rollout and rollback
- There is no migration.
- Ship the companion capability before the recorder change, or in the same release. The gate covers users who mix versions.
- Rollback means reverting slice 3 only. Steps recorded in between still replay, because slices 1, 2 and 4 stay.

## Suggested slices
1. **Locator engine reads closed roots through a resolver** (about 120 lines plus tests). Changes `engine.ts` and `types.ts` and adds `closedShadow.test.ts`. No caller passes the resolver yet, so behaviour does not change. Commit: `Locators: find elements inside closed components when given a way in`.
2. **The spec opens closed components when a step needs it** (about 80 lines). Adds `openShadowLines` in `exportService.ts` with tests, runs `pnpm functions:build`, and checks the bundle has not drifted. Commit: `Export: open closed components before the page loads when a step needs them`.
3. **Companion capability and gate** (about 70 lines). Changes `companion.ts`, adds `closedShadowCapability.ts`, and gates in `extensionWorker.ts`, with tests. Commit: `Companion: say it can replay steps inside closed components`.
4. **Recorder uses real locators inside closed roots** (about 120 lines). Changes `content.ts` (`pickSelector` resolver, `recordClosedClick`, `flushPendingInput`), the `LocatorReview.tsx` note and the capture tests. Commit: `Recorder: find controls inside closed components by role and name, not by a point`.
5. **E2E and docs** (about 150 lines). Changes the two e2e specs, the closed-root row and the AI tester note in `docs/recorder-capture-and-replay.md`, plus `docs/automation-failure-scenarios.md`. Commit: `Docs: closed components are recorded and replayed by locator`.

## Files
- `/Users/ravichandola/Bhramastra/src/locators/engine.ts`: resolver, `canHostShadow`, `isSolid`, `closedShadow` instead of `unsupported`.
- `/Users/ravichandola/Bhramastra/src/locators/types.ts`: the optional `closedShadow` field.
- `/Users/ravichandola/Bhramastra/src/locators/closedShadowCapability.ts` (new): the capability name, message and payload check.
- `/Users/ravichandola/Bhramastra/src/entrypoints/content.ts`: passes the `chrome.dom` resolver and emits real steps.
- `/Users/ravichandola/Bhramastra/src/services/exportService.ts`: `openShadowLines` and the condition for emitting it.
- `/Users/ravichandola/Bhramastra/server/scan/companion.ts`: advertises `closed-shadow`.
- `/Users/ravichandola/Bhramastra/src/scan/extensionWorker.ts`: the gate.
- `/Users/ravichandola/Bhramastra/src/features/actions/LocatorReview.tsx`: one note for steps with `closedShadow`.
- `/Users/ravichandola/Bhramastra/supabase/functions/_shared/expandBlocks.js`: rebuild only if it drifts.
- The tests and docs listed above.

## Risks
- Declarative closed roots: the step fails at replay, and the recorder cannot detect it.
- Components that branch on mode behave differently in replay.
- Other extensions' overlays inflate match counts.
- If the companion is not updated, replays are blocked until it is, by the gate.

## Decisions for the user
1. **Force closed components open, but only in the replay browser of tests that contain such a step?** Recommend yes. It is the only approach that gives real Playwright locators.
2. **Keep the point-based click as the fallback when the inner control has no name or test id?** Recommend yes.
3. **Old recordings:** they cannot be upgraded automatically, because the inner element was never captured. Recommend keeping them as they are (flagged) and re-recording when needed.
4. **An environment switch in specs to turn the forcing off?** Recommend no. Without it the step cannot run, so the switch has no use.