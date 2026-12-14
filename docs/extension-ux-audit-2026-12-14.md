# Extension UI and UX audit — 14 December 2026

**Branch:** `audit/extension-ux-2026-12-14`  
**Scope:** Chrome extension side panel: sign-in, Record, Review, Export, Repository, Scan / AI Tester, Metrics, shared navigation and feedback. The separate Admin Console is outside this extension audit.  
**Original audit method:** Reviewed UI implementation and UX rules; inspected the committed 420 × 820 sign-in and saved-recording screenshots. The audit itself made no app code changes. No live Chrome session or backend-dependent journey was run for the original findings, so those dependent on a running scan or a populated review were marked **interaction risk** rather than observed runtime failures. Fix and verification progress is recorded below.

## Executive summary

The saved-recording screen and sign-in screen have clear primary actions and legible hierarchy at 420 × 820. The most consequential problems are a blocking AI approval prompt that can appear below the visible area, a journey indicator that says **Review** while the user is still on **Record**, and important errors placed inside the scrolling Scan content. Small hit areas recur in scan setup and manual suite controls.

| ID | Priority | Area | Finding and user impact | Evidence | Recommendation |
| --- | --- | --- | --- | --- | --- |
| UX-01 | **P1** | AI Tester | **Risky-action approval can be missed while the agent waits.** During a run the full disabled setup form remains above the Allow / Skip prompt. The prompt is rendered after Stop, with no scroll, focus move, or fixed notification. In a narrow panel the user may see an apparently stalled run and never reach the required decision. **Interaction risk.** | [`AgentTesterPanel.tsx`](../src/features/agent/AgentTesterPanel.tsx#L97-L179) | Put the pending decision in a persistent, visible position; move focus to it and return focus after resolution. Keep Stop accessible. Test at short panel heights and with keyboard / screen reader. |
| UX-02 | **P1** | Navigation | **The journey points to the wrong location after Stop.** With a stopped session and actions, `stageOfTab('overview')` returns `review`, although the bottom tab remains Record. The committed saved-session screenshot visibly highlights Review in the journey and Record in navigation. Selecting the Record step still keeps Review highlighted. This weakens the main Record → Review handoff. **Confirmed in screenshot and code.** | [`JourneyBar.tsx`](../src/features/header/JourneyBar.tsx#L13-L49), [saved Record screenshot](../e2e-visual/__screenshots__/panel.visual.spec.ts/panel-demo-light.png) | Represent current location separately from completion / suggested next step. On Record, show Record as the location and Review as the next action. |
| UX-03 | **P2** | Scan / AI Tester | **Blocking errors scroll away.** The global recording error stays outside the scroll area, but Scan and AI Tester render their own `role="alert"` inside it. After a long configuration or result list, the user may miss the reason an action failed. Scan error also has no dismiss or local recovery action. **Code-confirmed layout; runtime visibility untested.** | [`App.tsx`](../src/entrypoints/sidepanel/App.tsx#L123-L149), [`ScanTab.tsx`](../src/features/scan/ScanTab.tsx#L115-L123), [`AgentTesterPanel.tsx`](../src/features/agent/AgentTesterPanel.tsx#L155-L167), [`ux-rules.md`](ux-rules.md#L8) | Use the shared persistent problem banner for blockers, with a clear recovery step. Keep field validation next to the field. |
| UX-04 | **P2** | Repository manual runs | **Frequent grading and suite-order controls are too small.** Pass / Fail / Blocked / Skip have a 34 px minimum height; move and remove controls are bare 12–14 px icons with no padded hit area. These are repeated, high-value actions where a wrong tap changes a test outcome or order. **Code-confirmed sizes; touch error rate unmeasured.** | [`ManualSuitePanel.tsx`](../src/features/repository/ManualSuitePanel.tsx#L70-L81), [`ManualSuitePanel.tsx`](../src/features/repository/ManualSuitePanel.tsx#L201-L212) | Give result and row actions at least a comfortable 44 px hit area; use spacing or a compact action menu to avoid collisions. |
| UX-05 | **P2** | Scan and journey | **Secondary controls have inconsistent hit areas.** Journey steps are 28 px high. Scan Refresh, Use active tab and Settings are 32 px high; Clear all is 34 px. These are small for a panel often used beside another page, and the destructive Clear all action sits beside the page heading. **Code-confirmed sizes.** | [`JourneyBar.tsx`](../src/features/header/JourneyBar.tsx#L37-L49), [`ScanConfigForm.tsx`](../src/features/scan/ScanConfigForm.tsx#L245-L251), [`ScanConfigForm.tsx`](../src/features/scan/ScanConfigForm.tsx#L289-L296), [`ScanTab.tsx`](../src/features/scan/ScanTab.tsx#L86-L101) | Standardize interactive areas near 44 px. Move Clear all into a secondary overflow / history action while retaining its confirmation. |
| UX-06 | **P2** | Review | **A long case opens by default and can bury the sign-off action.** The first pending test case is expanded on entry; its full step list renders before the decision controls. For a recording with many steps, a reviewer has to scroll far to see the sign-off and cannot easily tell how much is left. **Interaction risk; no long-case screenshot.** | [`ReviewTab.tsx`](../src/features/review/ReviewTab.tsx#L351-L360), [`ReviewTab.tsx`](../src/features/review/ReviewTab.tsx#L383-L424), [`ReviewTab.tsx`](../src/features/review/ReviewTab.tsx#L523-L525), [`ux-audit.md`](ux-audit.md#L31) | Start with a compact case summary and review progress; expose steps in a bounded or grouped section, and keep the decision reachable. Verify with a 50+ step case. |
| UX-07 | **P3** | Sign-in startup | **Authentication hydration shows a blank panel.** The loading branch renders only a background; a slow or stuck authentication check gives no sign of progress. **Code-confirmed state; delay unmeasured.** | [`App.tsx`](../src/entrypoints/sidepanel/App.tsx#L107-L114) | Show a lightweight branded loading state and a recovery message if hydration fails or takes too long. |
| UX-08 | **P3** | AI Tester | **The run can be hidden by switching Scan modes while it needs a decision.** The Audit / AI Tester switch remains available during an AI run; the approval prompt exists only inside the AI view. This compounds UX-01 because returning to Audit hides the waiting action without a persistent indicator. **Code-confirmed flow; runtime untested.** | [`ScanTab.tsx`](../src/features/scan/ScanTab.tsx#L62-L76), [`AgentTesterPanel.tsx`](../src/features/agent/AgentTesterPanel.tsx#L170-L179) | Keep a visible run / approval status across Scan modes and provide a one-tap return to the waiting decision. |

## Flow coverage and next validation

| Flow | Audit evidence | Remaining validation |
| --- | --- | --- |
| Sign-in | Current form code and committed 420 × 820 screenshot | Narrow / short panels, slow authentication, SSO and error recovery |
| Record → Review | Current code, UX rules and committed saved-session screenshot | Live recording, long capture, checkpoints, keyboard handoff |
| Export | Current download / preview code | Large report, format switching, browser download failure |
| Repository | Current manual / automation UI code | Long suites, manual grading by touch, shared runs |
| Scan / AI Tester | Current configuration and run UI code | Active / failed scans, approval visibility, browser focus |
| Metrics | Current source / view UI code | Long data tables, compare flow, empty and failure states |

**Recommended order:** resolve UX-01 and UX-02 first, then UX-03 through UX-05. Validate UX-06 with a long real test case before choosing its final layout. A targeted Chrome walkthrough at 320 × 600, 420 × 820, and keyboard-only is the next evidence gate. The existing visual suite captures only sign-in and the saved Record screen, so it cannot currently catch regressions in the other tabs.

## Fix progress — 14 December 2026

| Finding | Change made | Verification |
| --- | --- | --- |
| UX-01, UX-08 | AI decisions now appear above the scroll area on every app tab, focus starts on **Skip action**, and **Stop test** remains available. | Component and panel tests cover focus, decision and cross-tab visibility. A live AI run still needs an end-to-end check. |
| UX-02 | Saved recordings identify **Record** as the current step. The next-action button still opens Review. | Panel test and updated 420 × 820 screenshots in all four themes. |
| UX-03 | Scan and AI Tester failures use the dismissible banner above the scrolling content. | Scan test checks that the failure banner is outside `main`. |
| UX-04, UX-05 | Manual grading and suite-order actions, journey steps, scan controls and mode switch now have 44 px targets. Scan history deletion moved below the scan content. | Typecheck, panel tests and a 320 × 600 Chrome walkthrough of Record and Scan. |
| UX-06 | Cases with more than eight steps start with the step list folded; the count and items left to verify remain visible. **Add** opens the list. | A 50-step review test confirms the decision stays visible and the list can open. |
| UX-07 | Authentication hydration displays a branded progress state. | Typecheck and production build. A timeout or retry path is still open work. |

Focused tests: **46 passed**. Production build passed. Official visual snapshot update: **2 tests passed**, four theme screenshots refreshed. The design lint still reports eight hard-coded colors in the untouched exported-report file `src/scan/reportPages.ts`.

## Repository follow-up — 14 December 2026

A 15-case automation suite in headless Chrome confirmed the additional problems: the suite picker and actions competed for one row, login fields and sign-in settings occupied the panel before the cases, case rows compressed title, status, and three small actions into one line, and the run action was below the entire list. The 420 px and 320 px panel widths were checked with the populated fixture.

The suite picker now gives its selection and actions separate rows. Automation puts **Run suite** above setup, with an immediate reason when it cannot run. A large case list starts folded and opens on demand; case titles wrap and reorder/remove actions have 44 px targets. The add-case selection resets when switching suites. Login offers a saved browser session or full-width username/password fields; less common path/provider settings are disclosed separately. Invalid addresses, partial credentials, and invalid sign-in paths are shown inline and block a run. The run request also rejects incomplete credentials and invalid sign-in paths. Results and progress remain visible when cases are folded.

Verification: production build and typecheck passed; the full test suite passed **1,052/1,052** outside the local-port sandbox. The 15-case browser fixture showed no horizontal overflow at 320 px (`scrollWidth = 320`). A real companion replay with a signed-in external application remains unverified.

## Repository redesign and review of the follow-up — 14 December 2026

The follow-up above passed its tests but the populated screens were still cluttered, and a review found one regression. Changes:

- Suite picker: one row (select, New, Rename, Delete). Empty and duplicate names are refused inline; Escape cancels.
- Case lists: compact rows; reorder and remove appear only under **Reorder or remove**.
- Manual run: replaces the suite list instead of repeating it, with a progress bar and **Finish run** fixed at the bottom. Finishing with cases not run asks first; Fail and Blocked without a note show a prompt. The 28 px sideways overflow from long titles is gone.
- Automation: settings, then cases; **Run suite**, progress, errors and the blocking reason are fixed at the bottom. Sign-in is a choice between **Username & password** and **Sign in myself**. Field errors show after leaving the field.
- Regression fixed: a suite with a saved login and a recorded password step could not run, because the step password alone was rejected as incomplete credentials.

Checked in headless Chrome with a populated fixture at 420 px and 320 px: no horizontal overflow. The companion replay against a sign-in application was verified afterwards (below).

## Companion replay behind a login, and design lint — 14 December 2026

Driven from the built panel (e2e build) through the extension worker and a real companion into a local test app with a sign-in form. Passed: username and password; reuse of the saved login; expired login without credentials (clear error); wrong password (run refused, password not shown); **Sign in myself** (login window headless, filled by the test); saved login plus a recorded password step. A real third-party application, SSO and two-step codes were not tried.

- The wrong-password error now says to check the username and password. It appears after about 30 seconds.
- Known limit, unchanged: if the site's home page (`/`) shows a password box while signed in, the run treats the session as signed out.
- `pnpm lint:design` passes: the scan report pages now use the report's brand variables.
