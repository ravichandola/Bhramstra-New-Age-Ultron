# UX audit of the side panel

Complaints: people forget the flow, test cases are messy, alerts are easy to miss, the app feels inconsistent.

| # | Finding (measured in the code and the built panel) | Fix | Status |
|---|---|---|---|
| 1 | The Set up / Record / Review / Export stepper existed only on the Record tab. On Review and Export nothing said where you were. | Slim journey bar on Steps, Review and Export; each step one tap. Ticks only after something was recorded. | Done |
| 2 | Bottom nav order (Record, Steps, Review, Repository, Scan, Metrics, Export) did not match the journey; Export was last. | Order is now Record, Steps, Review, Export, then the side tools. | Done |
| 3 | After Stop the card offered "Review steps" (the Steps tab) while the stepper's Review is the test case. | Primary button is "Review test case"; "See steps" is secondary. A toast says a test case was drafted. | Done |
| 4 | Test case titles and steps carried the whole URL, e.g. 2 KB of Google search ids. | Titles and step text show the path plus a few short values; the full URL stays in the assertion so replay still checks the real page. | Done |
| 5 | The error banner was the first item inside the scrolling page, so it scrolled away, and it could not be dismissed. | Banner sits outside the scroll area, always visible, with a dismiss button. | Done |
| 6 | One toast style (success only), no button, same 3.6 s for everything. | Error, warning and info tones; optional follow-up button; problems stay 10 s. | Done |
| 7 | Three designs for an empty page; page titles in 15, 18 and 20 px. | Shared `EmptyState` and `PAGE_TITLE` / `PAGE_SUBTITLE`. | Done |
| 8 | The same button style was copy-pasted in 5 files and had drifted; main buttons came in 40, 44, 46, 48 and 52 px. | One `Button` module (`packages/ui/src/components/Button.tsx`, imported from `@bhramastra/ui`): primary / ghost / danger, sizes 52 / 44 / 40 / 36. The 5 copies now import it, and the main buttons on Record, Scan, Export, Next step and the empty states use it. | Mostly done: about 120 small icon, chip and row buttons still use their own classes and move over as those screens are touched |
| 9 | Record and Steps were two tabs for one job: you recorded in one and had to switch to see what was captured. | Steps is now part of the Record tab (live while recording, the full list with filter, sort and details after Stop). The Steps tab is gone; the step count shows on Record. | Done |
| 10 | Messages from the page itself (alerts, toasts the page shows) are not the extension's; the extension cannot restyle them. | Nothing to change. Panel messages are in the panel; page messages are recorded as steps. | n/a |

Not measured: whether any of this changes sign-ups or sales. That needs analytics on the first-run funnel (start recording, stop, authorize, export), which the panel does not collect today.

## Rule for every tab: about one screen, the rest folds

This is a side panel, so scrolling is the cost. A tab shows what the person is doing now; everything else is a one-line section with a count, and only one section is open at a time (`AccordionSection` in `packages/ui/src/components/Accordion.tsx`).

- Record: controls always visible; below them Live timeline (while recording), All steps, Checkpoints, Capture gaps, Session details. Recording opens the timeline, Stop opens All steps; opening one folds the others. "Add checkpoint" stays outside the folds because it is used mid-recording.
- Page padding is 16 px with 12 px between blocks (was 20 / 16).
- Measured in the built panel at 400 x 800: Record (idle), Review (empty), Export, Repository, Scan and Metrics (empty) all fit without scrolling.
- Metrics already splits its content into Health / Details / Compare / Activity views, which does the same job.
- Still to check with real data: a long test case in Review and a large scan report in Export. They should adopt `AccordionSection` when they are next touched.
