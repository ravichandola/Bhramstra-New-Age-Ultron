# Recorder capture and replay

The recorder turns interactions with a web app into ordered steps for review, export and replay. This guide explains the controls that need extra handling, how replay finds them again, and where capture still needs a manual check. For the full list of replay failure scenarios, see [Automation failure scenarios](./automation-failure-scenarios.md).

## From interaction to replay

```mermaid
flowchart LR
  User["Interaction in the app"] --> Capture["Content script captures the action"]
  Capture --> Locate["Build locator and capture context"]
  Capture --> Gap["Report a known capture gap"]
  Locate --> Queue["Background worker queues events"]
  Gap --> Queue
  Queue --> Panel["Panel stores and displays steps and gaps"]
  Panel --> Review["Review steps, warnings and checkpoints"]
  Review --> Export["Generate Playwright spec"]
  Export --> Run["Export, companion replay or regression run"]
```

The worker checks the recording binding before accepting events; the panel drains the queue and stores the session and steps locally. Capture is best effort: the absence of a warning does not prove every action was recorded. See [Data and recording collector](./data-layer-and-collector.md) for the storage and message flow.

## How difficult controls are handled

| Interaction | Capture and replay | What to check |
| --- | --- | --- |
| Frames with no address, browser history and sign-in dialogs | The recorder runs in `srcdoc` and `about:blank` frames (`matchAboutBlank`). Back, Forward and Reload are steps of their own (`Back → /b`) and replay with `goBack`, `goForward` and `reload`. A browser sign-in dialog (HTTP basic auth) is one step, and the export answers it from `BASIC_AUTH_USER` and `BASIC_AUTH_PASS`. `window.print()` adds a gap note. | See [failure scenarios](automation-failure-scenarios.md) |
| Repeated table or grid rows | A locator can scope a step to `data-row-id`, `row-id`, or a unique row value. `data-testid`, `data-cy`, `data-test` and `data-qa` also help identify elements. | Review fragile locators. If no safe unique row key exists, a positional fallback can select a different row after sorting. |
| Names with a count at the start or end (`0 Warenkorb`, `Cart (3)`, `99+ Alerts`) | When the words without the count find only this element, the locator is a pattern on those words (the whole name, one count either side, any case) and still works when the count changes. The exact name stays as a fragile fallback. Names where the number tells elements apart (`Page 2`, `Windows 10`) keep their exact locator. | A step with a counter shows as fragile on its exact name; review it if the words are not unique on the page. |
| Controls with no name, text or label | The step says where a link goes (`button linking to /warenkorb/`, ids shown as `…`) or the labelled area it sits in (`button in "Hauptnavigation"`). With neither, it reads `unnamed button (needs review)`. Click, hover, double-click and right-click steps use the link or area; checkbox, radio, suggestion, input, dropdown, key, upload and drag steps only say `unnamed … (needs review)`, so a made-up name never becomes a field name. | Give the control an accessible name, or rename the step. |
| Rich text editor | Typing in a `contenteditable` editor is grouped into an input step. Replay fills its text. | Formatting such as bold and lists is not reproduced. |
| Open shadow root | The recorder follows the element through the shadow tree and records its locator. | Review the result if the component changes. |
| Closed shadow root | A control with a name, label or test id gets a real locator scoped to its host, such as role and name, and is marked as inside a closed component. The exported test, companion replay and suite runs open closed components before the page loads, so the step survives layout changes. A control with no stable name still falls back to a click at a point on the host, flagged. Names inside closed components are stored like any locator name. | Update the companion to replay these steps. Closed components made with declarative shadow DOM cannot be opened and fail at replay. Steps recorded before this change keep the point and the flag; re-record them to upgrade. |
| Press-only option | The recorder remembers an option on press and emits it if the widget removes it before a click arrives. | Check the selected option and step order. |
| Hover reveal | When a readable CSS hover rule reveals a control, a hover step is captured before the click. | Stylesheets from another origin cannot be inspected. |
| Virtualized or endless list | When scrolling adds or removes elements, the next step in that container can carry the scroll container and direction. Replay scrolls to find the target. | Check the target row and the generated step if the list behaves differently on replay. |
| Canvas click | The step includes the clicked point and replay clicks at that position. | Check the result if canvas content or layout changes; canvas drag and drop is not covered. |
| Plain element without button semantics | A small named element can become a click step when a nearby change or another observable reaction follows. Larger elements may produce a gap instead. | A click without an observable reaction can be missed. Give interactive controls semantic roles or add the step manually. |
| PDF viewer | A detected PDF produces a capture gap. | Interactions inside the viewer are not recorded; check them manually. |

Row text is considered only when it identifies one row and passes the sensitive-text checks. Dates, amounts, short row numbers, detected emails, phone numbers and tokens are excluded. Other row text, including a person's name, can still be stored as a locator; review it before sharing.

```mermaid
flowchart TD
  Action["Action on a repeated control"] --> Stable{"Stable row attribute?"}
  Stable -->|Yes| Attribute["Scope to row attribute"]
  Stable -->|No| Unique{"Unique suitable row text?"}
  Unique -->|Yes| Text["Scope to row text"]
  Unique -->|No| Fallback["Use fallback locator and flag fragility"]
  Attribute --> Replay["Find the control inside that row"]
  Text --> Replay
  Fallback --> Replay
```

## Clicks on custom controls

A `div` with no button or link semantics (a toggle, a clickable row or card, an icon, a click that only sends analytics) is recorded **when it is clicked**, not when the page reacts. A content script cannot see the listeners a page added, so the recorder reads signs on the element ([plainClick.ts](../src/content/plainClick.ts)) and marks the step:

- **Likely**: the outermost element with a pointer cursor, a handler hint (`jsaction`, `@click`, `data-toggle`, `aria-expanded`, a class such as `btn`, `chip` or `card`), a table or list row, `tabindex="-1"`, a small icon (recorded on its nearest labelled parent), or a click the page handled (it called `preventDefault`, or stopped the click from reaching the window).
- **Unsure**: an element with a name (its text up to 80 characters, `aria-label`, `title` or `alt`) and no other sign. It turns Likely once the page shows an effect.
- **Not a step**: a click a page script made (not trusted), a key press (`detail` 0), a triple-click, a drag or text selection, a click on a scrollbar, a field or editor, and a click on a blank area. A blank click keeps the older behaviour: if the page reacts, a capture gap says so, once per recording.

Unsure steps become optional steps in Review until someone keeps them. Locators for these elements add the text inside a named container or row, and a stable `aria-label`, `title` or `alt`; the DOM-position fallback stays marked fragile. Text of rows and cards can hold a person's name: the usual checks apply, so review row locators before sharing.

## Typed values and sharing

The recorder keeps up to 100,000 characters of a non-sensitive typed value locally so replay can use it. Longer values are cut and a capture gap is reported. Step labels show a short preview. Inputs classified as sensitive use parameter references instead of recording the secret as normal text. A field counts as sensitive by its type (password, one-time code, card autocomplete), by a whole word in its name or id such as `pin`, `otp`, `card` or `password` (`user_pin`, `cardNumber`), or by an unambiguous compound name such as `newpassword`, `clientsecret`, `apitoken`, `otpcode` or `userpin`. Words that only contain a short trap, like `shipping_city`, `pincode`, `discard` or `spotprice`, are ordinary fields and are replayed with their value.

```mermaid
flowchart LR
  Input["Typed value"] --> Local["Local recording: value up to 100,000 characters"]
  Local --> Spec["Export or replay: value may be included"]
  Local --> Team["Team upload: redaction and short preview"]
  Local --> AI["AI action descriptions: value and preview removed"]
```

Team upload turns every typed value it would have to hide or shorten (an email, a password, an address, text over 40 characters) into a test-data variable with no value. Whoever runs the shared test supplies it:

- **In a data row:** add a row in the Review tab and fill the field. Secret fields cannot be put in a row.
- **In the environment:** set the variable the spec names, such as `TEST_ADDRESS`. CI projects list them as repository secrets.

A run with a missing value fails and names the variable. It never types an empty value or a placeholder. A data row whose value was removed on sharing reads its own variable (`TEST_ROW2_EMAIL`) until the cell is filled. A data-row value in such a field is left out in the same way. The removed value is also taken out of the rest of the upload: page text seen after a step, dialog messages, selectors, locator names and routes. A check that names a variable uses the value the run has for it.

A case shared before this change may still hold placeholders such as `[personal data]` or long text cut with `…`; its run asks for `TEST_REMOVED_<FIELD>` (`TEST_REMOVED_ADDRESS`), and sharing it again from the author's computer gives the fields proper names.

Limits: matching is exact, so a different spelling of a value (another letter case, a slug) is not found. Table and PDF checks do not fill in variables, so a check that showed a removed value fails until it is edited.

These checks are heuristic: ordinary notes or names may still be sensitive. Review recordings, row locators and exported files before sharing. See [Privacy policy](./privacy-policy.md) and [Data and recording collector](./data-layer-and-collector.md).

## Canvas, chart and pointer-surface gestures

A drag, a stroke, a press and hold, or a wheel or pinch-zoom on a canvas, an SVG chart, an `application` or `slider` region, or anything with `touch-action: none` is one step. The step holds a path of up to 64 points as fractions of the surface's box, so it replays at another window size. A tap stays an ordinary click. A drag-library handle still records a drag and drop step.

- **Replay.** The spec presses the mouse, follows the path at the recorded pace (squeezed into 3 seconds at most) and releases. Modifier keys are held. It waits until the surface stops moving first. A point outside the window fails with "Gesture point is outside the window; make the window larger". This needs the companion's `pointer-gestures` capability; an older companion is refused with "Update the companion to replay canvas gestures".
- **Zoom and scroll.** Wheel events less than 400 ms apart are merged into one step and replayed in chunks of 100 px.
- **Review.** In the side panel, open the step to see a preview, move the start and end (the points between follow), choose whether points follow the surface size or the recorded pixels, and mark the step personal. The Admin Console shows a read-only summary line.
- **Signatures.** A surface whose label, id, class or nearby words say "signature" (also "sign here", "initials", "unterschrift", "firma") is marked personal. When the test is shared with the team, its stroke is replaced by a plain line and the real one stays on this computer. Words are all that detects a signature pad, so use the switch when one is missed.
- **Not recorded.** Multi-touch, right-button and middle-button drags are reported as a gap. Canvas pixels are not compared.

**Checking the result.** Checkpoints are not changed. After the gesture, the outcome observer lists what changed on the page: a tooltip, a "Signature captured" message, a coordinate readout, a button that became enabled. Add a `visible` or `text_contains` check on that nearby text.

## Table and grid checks

A table check says something about the data in a table, such as "the row for INV-001 shows Paid", "every Status says Active", "INV-009 is gone" or "Amount is sorted high to low". Add one in the side panel with **Add checkpoint > Table** ([Side panel guide](./sidepanel-ui.md#add-a-checkpoint)).

**What can be checked**

| Check | Example |
| --- | --- |
| Row count | The table has 12 rows (equal, more, fewer, at least, at most). |
| Row exists, row missing | A row where Invoice is INV-001 is there, or is gone. |
| Cell value | In the row where Invoice is INV-001, Status equals, contains or matches a value, or is a number in a range, or is empty. |
| Column rule | In every row, some rows or no rows, Status equals Active. |
| Column sorted | Amount runs ascending or descending, read as text, number or date. |

**How the table is found.** If the page gives the table a test id, an id or an accessible name, the recorded locator finds it. Most grids give none of these (AG Grid, MUI, Angular Material and Ant Design demos have none), and a locator then is only a path through the page that breaks when the layout changes. For a native or ARIA table without one, the check is stored with `locate: 'columns'`: on replay the whole page is searched for the table or grid whose header has the recorded columns (by key, else by name). Of tables nested in each other the innermost is taken. If several separate tables have the same columns, the check remembers which one it was (`locateNth`, 1 is the first in the page), so it survives other content moving but not another table with the same columns being added before it. If a column was renamed, the table with most of the columns is used and the check says which column is missing. Tables made of divs and the two-click manual pick keep using the recorded locator. An exported spec calls `checkTable(page.locator('body'), …)` for such a check.

**How a row is found.** By a business value in a key column, never by position, so the check survives sorting and new rows. The panel suggests a column whose values are unique and stable. A value that looks like an email, phone number, token, date, amount or short number is not offered as a key. If no column fits, it offers a row attribute (`data-row-id`, `row-id`, `data-row-key`, `data-id`), and last the row number, which is marked fragile because it breaks when rows move. Columns are matched on replay by their key (`col-id`, `data-field`, `mat-column-X`), then by header name, ignoring case and sort arrows.

**Which tables are read.** Native `<table>` (colspan and rowspan are expanded), ARIA `role=table`, `grid` and `treegrid` (AG Grid, MUI DataGrid and similar), and tables made of divs or CSS grid (Angular Material `mat-table`, PrimeNG, ngx-datatable, TanStack Table, Ant Design, Bootstrap). A div or CSS-grid table is found by its shape, and the selectors found are stored, so replay never guesses. When no table is found where you click, the panel says "Couldn't read a table here" and offers **Pick header and a row**: click a header cell, then a data cell of one row.

Limits: 5,000 rows, 100 columns and 500 characters per cell. A cell with one form control reads its value; an icon-only cell reads its `aria-label` or `title`. A single cell that spans every column ("No data") is not a row.

**Virtualised and paginated grids.** A grid that draws only the rows near the screen, or splits its rows over pages, shows part of its data. Row exists, row missing and cell checks scroll the grid's own scroll container from top to bottom to find the row (80% of a screen per step, at most 200 steps and 10 seconds, or less when the check's time limit is shorter: the search gets what is left of it) and put the scroll position back. If the search stops at its limit, a row-missing check fails instead of passing, and says how many rows were searched. Row count uses `aria-rowcount` when the grid sets it. Row count without it, and always column rules and sorted checks, see only the rows on the page, even when the grid sets `aria-rowcount`. They are stored with `scope: 'rendered'`, and the panel, the exported comment and the report say "rows on the page only". Bhramastra never clicks through pagination.

**What is stored and what is not.** Stored: the column names, the row key value, the expected values or patterns, the locale used to read numbers, and the result message (300 characters at most). Not stored: the table's data. Sample values read while you choose stay in the panel. A value you type that looks personal shows a warning, stays on this computer and is replaced when the case is shared with the team (anything the report redaction catches, plus bare phone numbers and any number of six or more digits, so a long numeric row key is replaced too), and the shared check then fails: prefer a pattern or another column ([Typed values and sharing](#typed-values-and-sharing)).

**Where it runs.** The live check in the panel, exported Playwright, companion replay and suite runs all use the same reader (`src/tables/runtime.ts`). The panel and exports call `runAsync`, which scrolls; `run` is the synchronous version and does not. An export holds the reader once as a `checkTable` helper and one `await checkTable(locator, spec, timeout)` call per check. A companion without the `table-checks` capability cannot run these checks: the panel says "Update the companion to run table checks". A table that is still loading (`aria-busy` or a progress bar) is tried again until the time limit, even when its rows would pass. An empty table does not pass a column rule, a sort check or "row is missing": it may be waiting for a filter, so these are tried again too. A row count of 0 can pass at once. A pattern that repeats a repeated group, such as `(a+)+`, is refused because it can freeze the page. A column with an empty header (an action column) can be kept in the list; a check that uses it is found by its key or position.

**Failure messages** name the row, column and values, for example `No row where Invoice = "INV-001" (12 rows read; on the page only)`, `Column "Status" not found. Columns now: Invoice, Amount`, `2 rows have Invoice = INV-001; choose a column that names one row`, `not a number: "n/a"` and `more than 5,000 rows; narrow the table`. On a failed export run the failing cell is scrolled into view and outlined. See [failure scenarios](./automation-failure-scenarios.md#data).

The end-to-end test `e2e/table-checks-live.spec.ts` runs each kind of table in Chromium and checks that the live result and the exported helper agree ([Testing](./testing.md)). Design: [Table and grid data checks](./plans/2026-12-18-table-data-checks.md).

## PDF checks

When a flow produces an invoice, a report or an export, check what the PDF contains. Add one in the side panel with **Add checkpoint > PDF** ([Side panel guide](./sidepanel-ui.md#add-a-checkpoint)).

**What can be checked.** The text (contains, does not contain, or matches a pattern, with or without capital letters), the number of pages (exactly, at least, at most) and the file name (is, or matches a pattern). An optional name pattern picks one PDF when a run produces several. Text is read as one line: whitespace is collapsed and the text is normalised (NFKC), so line breaks and ligatures do not matter.

**What is not possible.** Clicks and typing inside Chrome's own PDF viewer cannot be recorded: it runs in a frame owned by another extension and draws the page itself, so there is nothing to point at, and a headless browser has no such viewer to replay in. The recorder says "Add a PDF check to test its content." instead. Also out of scope: text in scanned images (OCR), password-protected PDFs, comparing how a PDF looks, and values typed into PDF form fields.

**pdf.js style viewers are different.** A viewer built from pdf.js (react-pdf, ngx-extended-pdf-viewer, an app's own `viewer.html`) is page content. Its toolbar, its form fields and its link annotations record as ordinary steps, and a click on the page canvas records as a click at a point. The PDF gap is not reported for them (an address like `viewer.html?file=a.pdf` is a viewer page, not a PDF). Field ids made from PDF object numbers (`pdfjs_internal_id_13R`) were recorded by their accessible name in `e2e/pdf-viewer-recording.spec.ts`, so no locator rule was added. A page that is only drawn when scrolled to is not covered.

**Where the PDF comes from.** Nothing is downloaded a second time. In a run, the spec watches the downloads and the PDF responses the browser already made (`trackPdfs`), so cookies, POST exports, one-time links and `blob:` downloads all work, and a PDF opened in a headless tab (which the browser turns into a download) is caught too. The check reads the newest match: a download only for "a downloaded file", any PDF for "open in a tab". In the side panel the live check fetches the address of the recorded tab with its cookies, or reads the file the tester chooses (**Choose the downloaded file**), which is the way for a download, a `blob:` address or a fetch that fails. The file is read on this computer.

**Where it runs.** The panel, an exported spec, companion replay and suite runs use the same evaluator (`src/pdf/evaluate.ts`) and the same reader (`src/pdf/extract.ts`, pdf.js with `isEvalSupported: false`). The reader is written into the exported spec as source, and the spec imports `pdfjs-dist` itself: add it to your own Playwright project with `npm i -D pdfjs-dist@6.5.438` (the header comment says so). The companion installer bundles it and reports the `pdf-checks` capability only when it resolves; a companion without it is refused with "Update the companion to run PDF checks". In the extension pdf.js is a separate chunk (about 1.8 MB with its worker) that loads the first time a PDF check is run. Limits: 25 MB, 500 pages, 1,000,000 characters.

**What is stored.** The check (what to look for), and a result message that holds facts only, such as "found on page 2" or "not found in invoice.pdf (3 pages, 4,210 characters)". The PDF and its text are never stored. When a case is shared with the team, expected values that look personal are replaced and the shared check then fails, as for table checks. A synced `pdf` case needs the database migration (see [Supabase backend](./supabase-backend.md)); until it is applied only "submit for review" of a case with a PDF check is refused.

Tests: `src/pdf/__tests__/`, `e2e/pdf-checks-live.spec.ts` (inline, attached and blob PDFs against the exported helper) and `e2e/pdf-viewer-recording.spec.ts` ([Testing](./testing.md)). Design: [PDF checks](./plans/2026-12-18-pdf-checks.md).

## Other sites

When the recording tab goes to another site than the app, the recorder keeps recording there. This is on by default and can be turned off under **Record settings**: **Keep recording when the tab goes to another site**. Sign-in and payment providers are always followed.

- Steps on another site carry the site's address and replay there. The step list shows the site's host on the step. A route of another site is told apart from the app's by its origin.
- While recording, the panel shows "Also recording on <host>" with **Stop recording there**. Stopping removes the site from the recording, tells open tabs on it to stop, adds a gap, and the site is not followed again in that recording. Sign-in and payment providers cannot be stopped; they are part of the journey.
- At most 20 other sites are followed in one recording.
- Limit: a password typed on another site is supplied as `PARAM_n`, and the companion has no input for it yet. Replay of that step needs the value set by hand.

## AI tester visibility

The AI tester's page observation walks open shadow roots and same-origin frames and can act on the controls it finds there. The browser blocks this traversal into cross-origin frames, and closed shadow roots are not exposed by this observation path. This is separate from the recorder's handling of closed shadow controls.

## Review and verification

1. Record a representative flow and open **All steps**. Confirm the right control and, for repeated rows, the right record were captured.
2. Expand **Capture gaps** and inspect flagged or fragile locators before replay. Add checkpoints for outcomes that matter.
3. Replay against test data and confirm the resulting state, especially for point-based actions and lists whose contents change.
4. Review sensitive data before exporting or sharing.

## Replay in browser

**What runs.** When the session has a test case, Export's **Replay in browser** and its Playwright download run the
test case as Review shows it: kept steps, in Review's order, with the reviewer's edits, blocks and copied steps.
A line above Replay says which one runs. An authorized case runs every check, as a suite does. A draft runs
checkpoints evaluated in the page, checks on steps the reviewer edited, conditions, and checks an earlier authorized
revision had. A check guessed from the recording is left out until someone reviews it, and the line says how many
were left out. With no test case, or none of its steps can run, Replay runs the recording as captured. The other
Export formats (HTML, Markdown, JSON, CSV) always describe the recording.

**What Green means.** A Green replay with no checkpoint (If conditions do not count) says "Actions ran; nothing
checked the outcome". The actions ran, but nothing proves the app accepted them.

**Text checkpoints.** A new Text equals or Text contains checkpoint is found by a unique, solid locator that does not
read the element's text (a stable id, test id or author-given name), when there is one. A wrong value then fails
with expected versus received, not "element(s) not found". A Locator alternative chosen later is kept.

**A missing element** fails after 15 s (30 s for a navigation) with the locator that was tried, the same limits a
suite run and the CI project use (`RUN_TIMEOUTS` in `src/regression/limits.ts`). A step with its own longer wait
returns to these limits afterwards.

**Cancel replay** shows "Replay cancelled. Steps that already ran may have changed data." and never a result. The
companion stops the run: a step that has not started does not run. See [Long recordings](#long-recordings) for how.

**Uploads.** The recording keeps a file's name, not the file. A replay uploads a stand-in with that name: a 1x1 image for PNG, JPEG, GIF and WebP, a one-page PDF, or text. The result says "Upload steps send a stand-in file with the recorded name". Panel replays and suite runs never read `UPLOAD_n`, and the companion drops it from their environment. Only an exported spec run by hand or in CI uploads real files from `UPLOAD_n`. An app that checks the file's content may refuse a stand-in. A failed suite run then says it used one, and the fix today is to run the exported spec with `UPLOAD_n`.

When a replay fails, Export also offers the bug report. Its download uses the `bug-export-*` test ids
(`bug-export-download-btn`, `bug-export-preview`), and the session export keeps `export-*`.

For development, the focused unit tests are under `src/content/__tests__/`, `src/locators/__tests__/rowScoping.test.ts`, `src/shared/__tests__/deepDom.test.ts`, and `src/services/__tests__/exportCapture.test.ts`. The functional test `tests/functional-regression/extension/capture.spec.ts` exercises the real extension and companion replay path. It requires the local Docker/Supabase stack; run it with:

```sh
pnpm exec tsc -p tests/functional-regression/tsconfig.json --noEmit
pnpm test:functional --project=extension tests/functional-regression/extension/capture.spec.ts
```

The functional replay test calls the companion replay path; it does not press the panel's Replay button. See [Functional regression tests](../tests/functional-regression/README.md) for setup and cleanup.


## Long recordings

One limits module, `src/regression/limits.ts`, holds every number below; the panel, the companion and the validators import it.

| Limit | Value | When it is hit |
| --- | --- | --- |
| Steps in one test case (after blocks are inlined) | 2,000 | The suite and the replay refuse it and name the count. Review shows a readiness issue. |
| Actions plus checkpoints in one recording | 2,000 | Same. |
| Typed text kept per value | 100,000 characters | Longer text is cut and a capture gap says so. |
| Time per test | 60 s, plus 2 s for each step past 20, plus the steps' own waits; at most 30 min | The generated spec calls `test.setTimeout(...)`, so export, suite, CI zip and replay all get it. |
| Replay request | 24 MB | The companion answers 413 with a message. |

While recording, a banner appears at 80% of the step limit with **Split here**. It stops this recording (it keeps its own test case) and starts part 2 on the same tab at the page it is on, titled "... (part 2)", with the precondition "Continues after <part 1>; starts in a fresh browser, signed in only". In-app state, such as a full cart, is not carried over.

The companion reports the `long-recordings` capability in `/v1/health`. Without it the panel keeps to 500 steps, 20,000 characters and says "Update the companion to run long test cases". Every panel replay runs as a job, however short. The panel sends the headers `X-Bhramastra-Replay-Async: 1` and `X-Bhramastra-Replay-Id: <its request id>` (an older panel sends neither and gets its answer in the same request). `POST /v1/replays` answers `202 {jobId}`, the job named after the request id. The panel asks `GET /v1/replays/:id` every second through short worker messages, so no message outlives the worker and a replay can take up to 30 minutes. It gives up after about 10 s with no answer.

**Cancel replay** calls `DELETE /v1/replays/:id`, even before the 202 has arrived. A `DELETE` that reaches the companion before its replay request is remembered, and that replay never starts (409). The request closing is not used as a signal: Chrome keeps the localhost connection open after an extension aborts its fetch. The Playwright runner runs in its own process group. A stop sends SIGTERM to the whole group, workers included, then SIGKILL when the runner exits or after 5 s. Windows uses `taskkill /T /F`. Closing the companion, or Ctrl-C, stops a running replay. A job nobody polls for 60 s is stopped. A companion that restarted no longer knows the job, and the panel says "Replay was interrupted". With an older companion, Cancel stops only what closing the request stops.

Measured with `scripts/bench-long-replay.ts` (clicks on a local page, headless Chromium): 100, 500, 1,000 and 2,000 steps ran in 4, 18, 35 and 68 s, and the companion process stayed under 75 MB. Time grows linearly. Real recordings with healing and waits take longer per step, which is what the time budget is for.
