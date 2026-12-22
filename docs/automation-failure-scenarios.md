# Why recorded tests fail on the next run, and what Bhramastra does about it

A recorded test can pass on the day it was recorded and still fail the next day, even though the app works. Usually the test kept something that was only true during the recording: a date, an email address, a tab, or a popup.

This page lists those cases. For each one it says what the exported Playwright spec does about it, and what you have to do. In most cases you do nothing: the recorder detects the problem and the spec handles it. Environment variables only override the default.

The same handling applies to the panel export (Export and Review tabs), the regression runs made by the companion, and the CI project.

## Windows, tabs, frames

| Failure | What happens now | You do |
| --- | --- | --- |
| A link with `target="_blank"` opens a tab | The spec waits for the new tab and moves to it. | Nothing |
| A tab opens from a script (`window.open`) or from a form with a target | When a step was recorded in a tab that no link opened, the spec waits for the next new page and uses it. If the popup never opens, the step fails with "Expected a new tab or window to open here". | Nothing |
| A popup closes, or the order of windows changes | The spec keeps its own list of tabs, so it does not depend on the order the browser reports. If a step belongs to a tab the replay already closed, it uses the newest open tab. | Nothing |
| The element is in an iframe or an open shadow root | The locator records the frame chain and the shadow host. | Nothing |
| An iframe with no address of its own (`<iframe srcdoc>`, or one a script created and filled) | The recorder is added to these frames too. They take the page's origin, and the frame is found by its `id`, name or position in the page, like any same-origin frame. | Nothing |
| Card fields from Stripe, Razorpay or Braintree, or an embedded sign-in widget (an iframe of another origin) | The recorder cannot see its own `<iframe>` from inside, but it can read the parent's frame list. The frame is named as the n-th iframe whose address starts with its origin (a frame on another port or a longer host is not counted), or by its name when that has no digits. Playwright's `frameLocator` replays it. | Use the provider's test card |
| The recording tab goes to another site (a search, a docs page, a partner site) | The recorder follows it and records steps there with the site's address; the panel lists the site with a **Stop recording there** button. Off under **Record settings**. A password typed there is supplied as `PARAM_n`, which the companion has no input for yet. | Set the value by hand when replaying; or turn the setting off |
| Closed shadow roots | Named controls are replayed by role and name; the spec opens closed components first, only in the replay browser. Unnamed controls are still replayed by clicking the recorded point on the host and are flagged. A component that checks its own mode may behave differently. | Review flagged steps; update the companion if asked |

## Dialogs, downloads, permissions

| Failure | What happens now | You do |
| --- | --- | --- |
| `alert`, `confirm` or `prompt` blocks the page, or Playwright dismisses it | While recording, the extension notes each dialog and how you answered it: OK, Cancel, or the text you typed into a prompt. The replay gives the same answer, then checks that the dialog appeared. | Nothing |
| A prompt answer looks like a password or code | The answer is not stored. The spec reads it from `PROMPT_<n>`. | Set `PROMPT_<n>` |
| A link with a `download` attribute starts a download | The spec waits for the download and checks that it finished. | Nothing |
| The page asks for location, notifications, camera, microphone or clipboard | The permissions the page used while recording are granted before the test starts, so no prompt appears. The location defaults to `0,0`. | To test from a specific place, set `GEOLOCATION="lat,lng"` |

The dialog and permission hooks wrap `alert`, `confirm`, `prompt` and the permission APIs only while a recording is running in that tab. The page gets its own functions back when the recording stops.

## Timing and loading

| Failure | What happens now | You do |
| --- | --- | --- |
| An element is in the DOM but not ready yet | Playwright waits until the element can be used. The spec also waits for the API calls and loading spinners recorded with the step. It never uses a fixed sleep. | Nothing |
| The element never appears | The step fails after 15 s (30 s for a navigation) and the message names the locator that was tried. Panel replay, suite runs and the CI project use the same limits. | Raise the step's wait if the app is really that slow |
| A cookie or consent banner covers the page | A Playwright locator handler accepts the banner whenever it appears. It only clicks known vendor buttons, or buttons inside an element named for cookies or consent, never an app button that just says "Accept". If you clicked the banner while recording, that step becomes optional. | Nothing. Set `KEEP_BANNERS=1` to turn this off |
| A popup appears for some accounts or some data only (KYC, a survey, an offer) | Clicks that dismiss such a popup ("Skip", "Not now", "Maybe later", "No thanks", "Remind me later") are optional by default. In Review, **Only when it appears** makes any step optional. An optional step waits up to 5 seconds. If its element appears, the step runs; if not, the step and its check are skipped and the report notes it. | Tick **Only when it appears** for other steps of this kind |

## Elements and locators

| Failure | What happens now | You do |
| --- | --- | --- |
| IDs or classes are generated on each load (`btn-83fj2`, `css-1x2y3z`, `Button_root__a8Fj2`, `headlessui-menu-3`) | IDs like these are treated as unstable and are not used as locators. Test IDs and `name` attributes that look generated are marked fragile. | Nothing |
| A locator's text holds data (an order number, date, amount or email address) | The locator is marked fragile, and a stable alternative is used if one exists. The export warning says why the locator is fragile. A year from 1900 to 2099 that stands alone ("Plan 2025") is a name, not data. A number after a word such as order, invoice, ticket or ref, after `#`, or stuck to letters ("FY2025") is data. A year after a record word we do not list still passes as a year. A test ID is never marked fragile for holding an email; it is the developer's anchor. | Add a `data-testid` if the warning stays |
| The same text appears on several elements | The locator is scoped to its dialog, form or row. A row can be named by `data-row-id`, `row-id`, or a unique suitable value such as a row header or order number. Detected emails, phone numbers, tokens, dates, amounts and short row numbers are excluded. If nothing tells the rows apart, the locator falls back to the position and is marked fragile. | Add a `data-row-id` if a step stays fragile |
| Test attributes | `data-testid`, `data-cy`, `data-test` and `data-qa` are used. | Nothing |
| Typing in a rich text editor (`contenteditable`) | Recorded as one text step and replayed with `fill()`. Formatting (bold, lists) is not replayed. | Nothing |
| A click on a canvas | Recorded with the clicked point and replayed at the same place in the canvas. | Nothing |
| A click on an element with no button or link meaning | A small named element is recorded when a nearby change or another observed reaction follows. Larger elements can produce a coverage gap instead; clicks with no observable reaction may be missed. | Give the element a role or add a missing step by hand |
| A PDF viewer | The recorder reports a coverage gap; interactions inside the viewer are not captured. | Check the PDF by hand |
| A menu or list option that disappears on press | The option is recorded from the press. | Nothing |
| A button that CSS shows only on hover | A hover step is recorded before the click. Stylesheets of another origin cannot be read. | Nothing |
| A row in a virtualized or endless list | When scrolling added or removed rows, the replay scrolls that list until the element exists. | Nothing |
| Very long typed text | The first 10,000 characters are kept and a coverage gap is listed. Team sync uploads only a 40 character preview of typed text. | Nothing |
| Drag and drop | HTML5 drag and drop is recorded as one step and replayed with `dragTo()`. | Nothing |
| Drag and drop on a kanban board or sortable list that follows the mouse (dnd-kit, react-beautiful-dnd, SortableJS fallback) | A press on something draggable, a move of more than 8 px and a release elsewhere is recorded as one drag step, with the point in the drop zone where it was released (top half or bottom half decides the order). The replay presses, moves a few pixels so the library starts the drag, travels in small steps and releases at that point. Selecting text and typing are not drags. | Nothing |
| A keyboard shortcut (Ctrl/Cmd/Alt + key) | It is recorded as `ControlOrMeta+K`, so a shortcut recorded on a Mac also replays on Linux CI. Copy, paste, select all and undo inside a text field are not recorded, because the typed value already covers them. | Nothing |
| Arrow keys in a combobox, list, menu, slider, grid or tab list | They are recorded and replayed. | Nothing |

## Data

| Failure | What happens now | You do |
| --- | --- | --- |
| A date was typed as "today" or "tomorrow" | A date within 60 days of the recording day replays as the same number of days from the day the test runs, in the recorded format (`2026-12-11`, `11/12/2026`, `12/11/2026`, `5-1-2027`). Text checks that show that date use the new date too. Dates further away, such as a birth date, stay as recorded. | Nothing |
| Registering again fails with "already exists" | On a sign-up page (detected from the address, the page name or the button that submits the form), the email and username get a short suffix that changes on every run and every retry. Emails use plus addressing (`name+k3j9x2@domain`), so verification mail still reaches the same inbox. Every later step and check that repeats the value uses the new one. Login pages are not changed. | Nothing. Set `UNIQUE_DATA=0` to type the recorded values |
| An order number, ticket ID or similar is different on every run | If a value you typed was shown just before in a message or in the page address, the replay reads this run's value from the same place and uses it in later steps and checks. | Nothing |
| A dropdown option changed | Options are matched by their text, ignoring spacing and case. If the option no longer exists, the error lists the options that are there. | Nothing |
| Emails, phone numbers, card numbers, OTPs and tokens are hardcoded | These are moved to `TEST_DATA`. Secret values are never written to the file. | Set the secret values as environment variables |
| The same test needs to run with other data | The spec runs once per row of a CSV or JSON file (`DATA_FILE`). The columns are the field names you saw while recording, matched ignoring case and extra spaces; a `Row` or `Scenario` column may name the row, and quoted cells may hold commas and line breaks. An empty cell keeps the recorded value. An unknown or duplicate column (even in a header-only CSV), an extra cell in a CSV row, or a JSON row that is not an object stops the run with a message explaining what to fix, so bad data cannot quietly replay the recorded values. Text checks that show a typed value use the row's value. In a CI project each spec comes with `data/<test>.csv`, which already contains one row of recorded values. | Add rows to the CSV |
| Data handled automatically (relative dates, sign-up values, generated IDs) | These cells start empty in the CSV, so the automatic handling stays on. | Nothing |

### Table checks

| Failure | What happens now | You do |
| --- | --- | --- |
| A column was renamed or removed | The check fails with `Column "Status" not found. Columns now: …`. It never falls back to the column's position. | Update the check to the new header |
| The row is not in the table | `No row where Invoice = "INV-001" (12 rows read)`. In a grid that scrolls, the whole grid is searched first. In a paged grid, only the current page is read and the message says so. | Check the data, or make the key fit the page |
| Two rows have the same key | The check fails: `2 rows have Invoice = INV-001; choose a column that names one row`. | Pick a column that is unique |
| The table is still loading | A busy table is read again until the time limit (5 seconds or the step's wait), then fails with the last message. So is an empty table for a column rule, a sort check or "row is missing"; only a row count of 0 passes on an empty table. On a long scrolling grid the search for a row uses the same time limit. | Raise the step's wait |
| Tables with the same columns, and one is added or removed before ours | The check was recorded as table number N among them (`locateNth`). If there are now fewer, it fails with `table number N is not there`; if the order changed it checks another table. | Give the table a test id or an accessible name, or re-pick it |
| No table on the page has the recorded columns | While the page loads it is tried again until the time limit, then fails with `No table on the page has the columns …`. | Re-pick the table if its columns were renamed on purpose |
| The table locator matches nothing or several tables | `Table not found`, or `The table locator matched N elements`. | Re-pick the table |
| A cell is not a number | A number match or number sort fails with `not a number: "…"`. | Use a text match, or fix the data |

### PDF checks

| Failure | What happens now | You do |
| --- | --- | --- |
| No PDF was downloaded or opened after the step | The check waits up to its time limit (15 seconds or the step's wait), then fails with `No PDF was downloaded after this step (0 seen)`. | Check that the step really produces the PDF; raise the step's wait |
| The server answered with a page (an expired session) | `The file is not a PDF (starts with <!DOCTYPE)`. | Sign in again; use a saved login |
| The PDF is over 25 MB, has more than 500 pages or more than 1,000,000 characters of text | `The PDF is 40 MB; the limit is 25 MB.` (or the page or text limit). | Check a smaller PDF |
| The PDF is password protected | `The PDF is password protected.` Password-protected PDFs are not supported. | Use a PDF without a password for the test |
| The PDF is a scanned image | `No text found (a scanned image?)`. Text is not read from images (no OCR). Page count and file name still work. | Check the page count or the file name |
| The text is not found | `not found in invoice.pdf (3 pages, 4,210 characters)`. The message never holds the PDF's text. | Fix the expected text, or use a shorter one: some PDFs split a word across pieces |
| An exported spec runs without `pdfjs-dist` | `PDF checks need pdfjs-dist: npm i -D pdfjs-dist@x.y`. The companion and CI runs bundle it. | Install it in your own Playwright project |
| The companion is older than the extension | The run is not started: `Update the companion to run PDF checks`. | Update the companion |
| A synced case has a check kind this version does not know | The export throws `Unsupported check` and the suite validator refuses the case, so it is never skipped. | Update Bhramastra |

## Environment

| Failure | What happens now | You do |
| --- | --- | --- |
| A different address per environment | Set `BASE_URL`, or the base URL of the suite. In a CI project, `TEST_ENV=qa` loads `environments/qa.json`, which holds the address and any test data. Environment variables set in the shell or CI take priority over the file. | Copy `environments/example.json` to one file per environment |
| Login state | Suites log in once and reuse the saved login (see the regression suite settings). Plain exports read `AUTH_STATE_PATH`. | Set the login once |
| The saved login ran out, or the server ended the session during a run | Before every run the saved login is probed. If it no longer works, the run signs in again when a username and password were given; otherwise the run stops with "the saved login no longer works" and a **Log in again** button in the panel (opens the browser, you sign in, press Done, re-run). If the session ends in the middle of a run, the failed tests say "SESSION_EXPIRED: the app asked for a sign-in in the middle of the run" instead of looking like an app bug. | Press **Log in again** |
| "Sign in with Google / Microsoft / Okta / Auth0" | The recording follows the app to the provider and back. Steps on the provider's pages form one block. A run that already has a login (saved login, `AUTH_STATE_PATH`, browser login) skips the block, so the provider is not visited at all. The redirect back is waited for by path, because its `code` and `state` change on every run. | Nothing |
| The provider refuses an automated browser (captcha, "this browser may not be secure", "verify it's you") | The run fails right away with `LOGIN_BLOCKED` and what to do, instead of waiting for a timeout. The fix is to sign in once yourself: the saved login is reused until it runs out. In CI, set `AUTH_STATE_PATH` or use a test identity provider (Auth0, Keycloak). | Press **Log in again** once |
| Google shows a captcha to `playwright codegen` or to a Playwright window | Google sees a blank, inspected browser: Playwright's own Chromium, started with `--enable-automation` (`navigator.webdriver` is true, with the "controlled by automated software" bar), and an inspector attached. **Log in again** now opens installed Google Chrome (then Edge) without the automation switches and without an inspector. It is always a fresh browser: a new empty profile for every login, deleted when the window closes, so no history, cookies or saved passwords are left on your machine or carried to the next login. Nothing is spoofed; you sign in yourself, and only the app's own login is saved. A CI project ships `login.mjs` (`node login.mjs <url>`) that does the same and saves `auth.json`. Use it instead of `playwright codegen`. This lowers the chance of a captcha a lot, but a provider can still ask for one, and then the run stops with `LOGIN_BLOCKED`. | Sign in once |
| 3-D Secure, hosted checkout (Stripe Checkout, Razorpay, PayPal) | The recording follows the redirect; the replay waits for the page and for the return to the app (payment ids in the address are ignored). Use the provider's test mode. | Use test mode |
| Back, Forward and Reload buttons | Recorded as `Back → /b`, `Forward → /b` and `Reload`, and replayed with `page.goBack()`, `page.goForward()` and `page.reload()`. Back and Forward are told apart by the routes the tab has been through, because Chrome reports both the same way. A button on the page that calls `history.back()` stays the click that caused it, and a Back or Reload less than a second after a click replays as a wait for the address, so it is not done twice. Older recordings, which say `Navigate to /b`, replay as before. | Nothing |
| The browser's sign-in dialog (HTTP basic auth) | Recorded as the step `Sign in with browser dialog`. The export sets `httpCredentials`, for the app's origin only, from `BASIC_AUTH_USER` and `BASIC_AUTH_PASS`; the password is never recorded, stored or uploaded. Only a dialog for the app's own origin is noted, not a proxy's. | Run with `BASIC_AUTH_USER` and `BASIC_AUTH_PASS` set |
| The page calls `window.print()` | The print dialog is not part of the page. The recording gets a gap note, and the replay does nothing for it. | Check printing by hand |
| Enter that confirms an IME choice (Japanese, Chinese, Korean) | Not recorded as a key press. The typed text is the step. | Nothing |
| Window size, language, time zone | The tab size, browser language and time zone from the recording are reused. They decide responsive layouts, number formats (`1,00,000` vs `100,000`) and date formats. | Nothing. Override with `VIEWPORT_WIDTH`, `VIEWPORT_HEIGHT`, `LOCALE` or `TIMEZONE` |
| Headed vs headless | Because the window size is fixed, headless and headed runs lay out the page the same way. | Nothing |

## Checks and evidence

| Failure | What happens now | You do |
| --- | --- | --- |
| A canvas, map or chart drawing or zoom | Recorded as one step with its path and replayed with real mouse moves. The result is not read from pixels, so a canvas app that shows nothing in the page cannot be checked. | Add a check on the text the app shows after the gesture (a tooltip, a readout, a message) |
| The test passes without checking anything | Regression runs report how many steps have a real assertion. A safety net also fails the run on an uncaught page error, a 5xx from the app or a console error. A Green panel replay with no checkpoint says "Actions ran; nothing checked the outcome", and a draft's replay says how many guessed checks it left out. | Add checks in Review where coverage is low |
| A text check is found by the very text it checks | A new Text equals or Text contains checkpoint uses a locator that does not read the text (id, test id or name) when one exists, so a wrong value fails with expected versus received, not "element not found". | Pick another Locator alternative for older checkpoints |
| An upload step (the recording keeps only the file's name) | The step uploads a small stand-in with each recorded name: a 1x1 PNG, JPEG, GIF or WebP, a one-page PDF, or text for other types. An input that takes one file gets one file, even when its name has a comma. The test is annotated, a panel replay says so, and a failed suite run starts its error with "This run uploaded stand-in files". An exported spec run with `UPLOAD_n` set uploads those paths instead. Suite runs and panel replays never take `UPLOAD_n`. With no recorded name, the step fails and names the input to set. | When the app checks the file's content (size, real image), run the exported spec with `UPLOAD_n`; suites cannot attach a real file yet |
| A failure is hard to diagnose | Failed runs keep a masked screenshot of every open tab, the address, an ARIA snapshot, console errors, failed requests and the list of open tabs. | Nothing |

## Not handled

The spec cannot fix these on its own:

- **Captcha, bot detection and rate limits.** A captcha cannot be solved by a script. The run stops with a clear message. Turn it off for the test environment, use a test key, or start from a saved login.
- **A real Google or Microsoft sign-in on every run.** These providers often refuse automated browsers. Sign in once (the saved login is reused), or use a test identity provider in CI.
- **Feature flags and A/B tests.** Pin the flag for the test user or environment.
- **A staging database that was reset, and tests that delete each other's data.** Seed the data the suite needs before the run. Sign-up values are already unique per run.
- **Time-based business rules** (cut-off times, month end, holidays). Run those tests at a fixed time, or set the time on the server.
- **Drag and drop on a canvas** (diagram or design editors that draw their own items), where there is no element to drag.
- **A one-time code sent by SMS or email** (OTP, 2-step verification). The code is never stored. Use a test account without 2-step verification, or sign in once.
