# Side panel guide

Open Bhramastra from the Chrome toolbar while the web app you want to test is open. The bar at the bottom has six tabs.

```mermaid
flowchart LR
  Record["Record"] --> Review["Review"] --> Export["Export"]
  Repository["Repository"]
  Scan["Scan"]
  Metrics["Metrics"]
```

| Tab | What you do there |
| --- | --- |
| **Record** | Set up and record a session, add checkpoints, and inspect what was captured under **All steps**. |
| **Review** | Turn a recording into a test case, submit it and authorize it. |
| **Export** | Preview, copy or download the functional or scan report. |
| **Repository** | Manual and automation suites made from authorized test cases. |
| **Scan** | Quick audit, Deep scan and AI Tester. |
| **Metrics** | Activity, checkpoint pass rate and Web Vitals. |

A bar (**Record, Review, Export**) shows where a recording is.

## Sign in and workspaces

A build with Supabase values shows a sign-in screen; **Continue without account** keeps everything local. See [Sign-in](./sign-in.md).

The ⋮ menu holds **Sign in** or **Sign out**. When signed in it also shows pending invites (**Join** or **Decline**), your workspaces with your role, **Create a team workspace** when you have none, and, for owners and admins, **Open Admin Console** (when `WXT_ADMIN_URL` was set at build time). The open workspace is named under the logo in the panel header. Join, Decline, Create and switching show a toast with the result, and **Sign out** asks first while a recording is live or changes are waiting to be sent.

With a workspace open, submitted test cases, suites, runs, finished scans, environments and page labels are shared with it. See [what is shared](./supabase-backend.md).

## Record

1. Choose an **Environment**. The built-in options are **QA**, **Staging**, and **UAT**. Use the add button to save another environment label.
2. Optionally add or select a **Current page** label, such as “Checkout”. You can change it during the recording. It tags captured steps and checkpoints.
3. Click **Start recording** and interact with the web app. The timeline displays the latest eight actions. **All steps** shows the complete list.
4. Use **Pause** to stop capturing temporarily, **Resume** to continue, and **Stop** to finish the session. Paused time is excluded from active duration.
   If the tab goes to another site, recording continues there and the panel shows "Also recording on <host>" with **Stop recording there**. **Record settings** has a switch to turn this off. See [Other sites](./recorder-capture-and-replay.md#other-sites).
   If you close the last tab being recorded, the recording pauses by itself and the panel says "The recorded tab was closed". Your steps are kept. Open the site again and press **Resume** (it records the tab you are on, and asks for a page on the recorded site if that tab is somewhere else), or press **Stop** to keep what you have. If the browser was closed and opened again while recording, nothing was captured: the panel shows Paused with "Recording stopped when the browser closed", and the timer does not count the closed time. Open your page and press **Resume**. The reason stays stored, so a panel opened later still says why it is paused. If Pause, Resume or Stop fails, the buttons come back and a message says to try again; the steps are still saved.
5. Expand **Capture gaps** to review events the collector could only partially cover, such as a route leaving the allowed origin, a PDF viewer or a file selection. Review flagged locators and the steps themselves too: a missing warning does not guarantee every interaction was captured. See [Recorder capture and replay](./recorder-capture-and-replay.md).

The Environment and Current page selectors provide labels. Starting a recording resolves the target from the browser window. Starting another recording replaces existing session data: after a recording is stopped, **Record a new session** first asks "Replace the saved session?" with the step and checkpoint counts, and **Keep it** changes nothing. Export the current session first if you need it later. [Overview view](../src/features/overview/OverviewTab.tsx) · [Environment selector](../src/features/overview/EnvironmentSelector.tsx) · [Live session service](../src/services/liveSessionService.ts)

**Record settings** (a section on the Record tab) holds **Record clicks with no visible effect**, on by default. It applies to the page being recorded at once. Off means clicks the recorder is unsure about are not recorded; clicks marked Likely always are.

### Add a checkpoint

```mermaid
flowchart LR
  Add["Add checkpoint"] --> Choose["Choose check type"]
  Choose --> Pick["Pick element or provide expected route"]
  Pick --> Expected["Review expected value"]
  Expected --> Save["Submit checkpoint"]
  Save --> Result["Review Pass or Fail"]
```

| Check | What it evaluates |
| --- | --- |
| **Visible** | Whether the selected element has a non-zero bounding box. |
| **Text equals** | Whether the selected element’s text equals or contains the expected value in the live evaluator. |
| **URL matches** | Whether the current path and query equals or contains the expected value in the live evaluator. |

To check a table or grid, switch **Element** to **Table** at the top of the form. **Pick table** lets you click anywhere in the table; **Pick header and a row** is for tables the panel cannot read by itself (click a header cell, then a cell of one row). Then choose the check (row count, row exists or missing, cell value, column rule, column sorted), the row key column and value, and the expected value. The form warns when the rows read are the page only, when the row is found by number, or when a typed value looks personal. See [Table and grid checks](./recorder-capture-and-replay.md#table-and-grid-checks).

To check a PDF, switch **Element** to **PDF**. Choose what to check (text, number of pages or file name), and whether the PDF is open in the recorded tab or a downloaded file. For a downloaded file, choose it with **Choose the downloaded file**: it is read on this computer and not downloaded again. See [PDF checks](./recorder-capture-and-replay.md#pdf-checks).

Use **Pick element** for element checks, then select the element in the target page. The panel fills a selector and can suggest an expected value. Review the recorded result in the checkpoint list. The current live checkpoint message targets the top frame. [Checkpoint composer](../src/features/overview/CheckpointComposer.tsx) · [Checkpoint evaluator](../src/entrypoints/content.ts)

## Review the captured steps

Open **All steps** on the Record tab. Filter by clicks, inputs, hovers, navigations, or checkpoints. Toggle between oldest and newest first. A click on a custom control carries a **Likely** or **Unsure** chip; hover it to see why the recorder took the click for a step. When some steps are unsure, **Needs review (N)** shows only those and **Delete N unsure clicks** removes them together, after a confirmation (not while recording). An unsure step becomes Likely once the page showed an effect. Expand any row to inspect its selector, recorded result, and available page, frame, or duration details. When more than 200 actions match the filter, the view uses a virtualized list. [Steps view](../src/features/actions/ActionsTab.tsx) · [Action row](../src/features/actions/ActionRow.tsx)

In **Review**, an unsure click is generated as optional, so the replay skips it when its element is gone instead of failing. Each one has an **Unsure click** badge with **Keep** (it was meant: the step is required again). **Leave out all N** excludes them together, and **Bring back N** undoes that. The Admin Console shows the same badge, read only.

## Interpret Metrics

| Metric | Meaning |
| --- | --- |
| **Coverage** | An estimate based on recorded gaps. Starts at 100% and subtracts 6 points per gap, with a floor of 60%. |
| **Pass rate** | Passed checkpoints divided by total checkpoints. A session without checkpoints displays a dash. |
| **Actions / min** | Recorded actions divided by active minutes, using a minimum duration of 10 seconds for the calculation. |
| **Duration** | Active recording time from the stored time segments. |

The activity chart groups actions into eight intervals. The breakdown table shows counts for clicks, inputs, navigations, and checkpoints. Interpret the Coverage tile as a gap-based estimate. The collector has no application-wide route or component inventory. [Metric calculation](../src/features/metrics/metricsUtils.ts) · [Metrics view](../src/features/metrics/MetricsTab.tsx)

## Export reports

Open **Export** and expand **Functional Report** for a recording or **Scan Report** for the latest scan. One section opens at a time. Select a file format and click **Export** to download the selected report and display its copyable preview.

**Functional Report** is available once the session has an action or checkpoint.

| Format | Use |
| --- | --- |
| **Playwright** (`.spec.ts`) | Use recorded steps as the starting point for a browser test. Review selectors, URL checks, and test input values before execution. |
| **Test steps** (`.md`) | Share readable steps, selectors, expected results, and checkpoint outcomes. |
| **JSON** (`.json`) | Use the structured session, action, and checkpoint records in another tool. |
| **CSV** (`.csv`) | Inspect actions and checkpoints in a spreadsheet. |

The generated Playwright test supports a `BASE_URL` environment variable. Parameterized inputs may require `PARAM_1` and similar variables. The exporter converts recorded action types and checkpoints into test code. Review the generated assertions against the intended behavior, especially where the live evaluator and Playwright matcher use different rules. [Export view](../src/features/export/ExportTab.tsx) · [Export service](../src/services/exportService.ts)

## Run an audit in Scan

Use **Quick audit** for the active page or **Deep scan** for approved routes in a separate browser. Each issue and coverage item has a **Copy** button. Open **Export → Scan Report** to download the full report in Markdown, JSON, or HTML. [Exploratory Scan guide](./exploratory-scan-implementation.md)

For an app behind a login, Deep scan has three extra fields:

- **Scan signed in** uses the login saved by **Log in once** (the same one the regression suite uses). A login kept only in `sessionStorage` is not saved.
- **App's API address** lets the pages read data from another domain. Only GET and HEAD are let through. The address must be a public one or one you allowed.
- **Also scan these pages** lists pages that open from buttons, which the scan cannot follow.

## Header controls and keyboard navigation

The Record header shows recording status. The ⋮ menu has **Load demo session**, **Copy session ID**, **Clear session** and **Delete all data…** (this computer only), besides the account items above. Use Left and Right Arrow to move within a focused tab row (the bottom bar and the Repository views) and Home or End to jump to its first or last tab. [Theme guide](./theming-and-design-tokens.md) · [Header menu](../src/features/header/HeaderMenu.tsx)

## AI Tester: address, sign-in and test window

Open **Scan → AI Tester**.

- **Web app address** is required. The tester opens it in its own Chrome window, so your own tabs are never driven or recorded. The scope is that site only. Close the window from the summary card with **Close test window**.
- **Username and password** are optional. The model only sees `{{username}}` and `{{password}}`.
- **Sign-in method** is *Login form*, *Microsoft*, *GitHub* or *Google*. For SSO, the provider's sign-in origins are allowed for the run, the model is told how that provider's pages work, and the credentials are the provider account's. Two-step verification (codes, approvals, passkeys, CAPTCHA) must be off for that account. If a second factor appears, the agent reports it once and stops instead of guessing.

Known limit: if the address redirects straight to the provider before the page loads, the recorder's entry origin is the provider's. The agent's scope still uses the address you typed.

## Authorization in Review

A test case shows one name: the **authorized tester** who signed it off. Exports say `Authorized by <name> on <date>` and do not list the submitter. The submitter cannot authorize their own test case.

In a team workspace, authors and reviewers are signed-in accounts and the database enforces the rules. Owners and admins set how many approvals are needed (0 to 2), whether self-approval is allowed and whether recordings are attached. The tab shows approval progress and who a submit will be shared with.

When Submit, Authorize, Send back or Reject is refused (no name, the "I compared" box not ticked, no comment), the reason appears right under the buttons, so it is seen on a long test case without scrolling, and focus moves to the field that needs fixing. Other errors on a card stay at its top. "Rebuild from recording" asks first and says that edits are replaced and cannot be recovered.

**Fresh browser** (on by default) opens the test window in Incognito, so there is no cache, no cookies and no saved logins, and nothing is left behind. It needs "Allow in Incognito" turned on for Bhramastra at `chrome://extensions`. Switching it off uses your normal profile, which can hide or cause bugs through old sessions and cached files.

## Edit a test case

In Review, steps can be reordered, duplicated, copied to another case, given a wait, or saved as a block, and inputs can get data rows. **Open in web editor** or **Share draft and open** continues on the web, where If / Else and the flow diagram live. See [Test cases](./test-cases.md) and [Test maintenance](./test-maintenance.md).

## Review only authorizes

Review lists the test cases that are waiting for authorization: drafts, test cases in review and rejected ones. A test case stays there, like a request, until a test engineer authorizes it. Once authorized it leaves Review and appears in the **Test repository**. Review ends with a line that says how many are authorized and opens the repository.

## Test repository

Besides suites, the repository lists the shared **elements** and reusable **blocks** and where each is used.

The **Repository** tab sits next to Review. It has two tabs at the top.

**Manual suite.** Make a named suite, then club authorized test cases into it with **Add test cases** (tick several, press Add). Reorder with the arrows, take one out with the cross, rename or delete the suite (deleting asks first and never deletes the test cases). **Start manual run** lists every test case in order with its steps and expected results. Mark each one **Pass**, **Fail**, **Blocked** or **Skip** and add a note. **Finish run** saves it under **Past runs** with a verdict: any fail fails the run; blocked, skipped or not-run tests make it incomplete. A run in progress is saved, so closing the panel does not lose it, and the suite cannot be reshaped until it is finished or discarded. Tester name is free text and optional; for a shared run the database records the signed-in account. The newest 20 finished runs of each suite are kept.

**Automation suite.** Several suites are possible, each with its own test cases, address, login and runs. Only authorized test cases that have a stored recording can join; ones without a recording are listed with the reason. A suite never fills itself: authorizing a test case does not add it anywhere. The run, report downloads, login, Allow this address and the CI project all work per suite, as described in [Regression suite](./regression-suite.md). The newest 10 runs of each suite are kept.

A test case can be in any number of manual and automation suites. If it is deleted or no longer authorized, it drops out of all of them.

### Steps in the automation report

The HTML report lists every step of each test in a table: **Step** (what was done, and for a check what is compared), **Data used** (the value typed or chosen; password fields and secrets show as hidden), **Expected** (what the reviewer wrote the step should do) and **Result**. A check says **Verified** or **Not met**, an action says **Done** or **Failed**, and steps that never started because an earlier one failed say **Not run**. The JSON report carries the same fields per step and JUnit writes one line per step. Runs made before this change show step titles only.

### Companion

Running a suite needs the [companion](./install.md#2-set-up-test-runs-once). When it is missing, the panel shows the install command and connects by itself once it is installed. To test a public address, the panel asks you to **Allow** it first.

After an update the extension replaces an older companion that is idle. If it cannot, it says so; run the install command again.

## AI Tester: browser diagnostics

The Chrome debugger is attached to the test window while it is still blank, then the page is opened, so the very first request is seen. Chrome shows its "started debugging this browser" bar in that window; leave it.

It collects uncaught exceptions, console errors and warnings, failed requests and HTTP 4xx/5xx, Chrome's own issues (mixed content, CSP, cookies, CORS), security-header and asset-size checks, and request totals. They appear under **Browser diagnostics** after the run and can be downloaded as JSON. New problems are also shown to the model after each step, so a bug it reports can cite them.

Query strings are removed from URLs and the typed username and password are replaced with `[secret]` in every message. If DevTools is already open on the tab, Chrome allows only one debugger there, so diagnostics are reported as not collected and the test itself still runs. Code: [diagnostics.ts](../src/agent/diagnostics.ts) reads the events and [diagnosticsSession.ts](../src/agent/diagnosticsSession.ts) attaches and detaches.

## Sensitive data in the automation report

Reports (HTML, JSON, JUnit), the run record and the saved failure evidence are redacted before they are written:
emails become `[email]`, phones `[phone]`, card numbers `[card number]`, tokens and `key=value` secrets `[redacted]`,
passwords `(hidden)`; URL credentials and sensitive query values are removed. Typed values are redacted by the
field they went into (an email, phone, card or name field), then by text patterns. A failing test still saves a
full-page screenshot; password, email, phone, one-time-code and card inputs are masked in it. Limits: text the
page itself prints (not an input) cannot be masked in a screenshot, and Playwright traces in the bundle hold raw data.
