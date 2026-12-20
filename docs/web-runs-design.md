# Running tests from the Admin Console

**Status:** built. Run `supabase/migrations/20261219090000_run_requests.sql`, `20261220090000_run_options.sql` and `20261225090000_run_request_push.sql`, once each; use an extension and a companion built from the same code (`pnpm run build:server`).

For the proposed server execution path, see [Scheduled regression pipelines](./infrastructure/scheduled-regression-pipelines.md).

## Goal

A member runs a shared automation suite from **Test runs** in the console, follows it, and reads its report under **Reports**. Nothing new to install or set up.

## Where the tests run

On the computer of the person who pressed Run, by their own side panel and local companion: the same path as the panel's **Run suite** button. So saved logins, allowed addresses, blocks, shared elements, data rows, screenshots and sharing of the result all work as they already do.

```mermaid
sequenceDiagram
  actor U as Member
  participant C as Admin Console
  participant D as Database
  participant P as Side panel
  participant R as Local companion

  U->>C: Run "Checkout"
  C->>D: request_suite_run(suite, test ids)
  D-->>P: push on runs:<workspace>:<person> (ids only)
  P->>D: claim_run_request
  D-->>P: the person's oldest waiting request
  P->>R: start the run
  P->>D: update_run_request (progress, may answer "stop")
  R-->>P: results
  P->>D: share the run (as for any run), finish_run_request
  C->>D: run_queue (every 3 s)
  C-->>U: result in History and Reports
```

## How the panel hears about a request

The panel does not poll while nothing is queued. A trigger on the private queue sends a Realtime broadcast on the person's private topic `runs:<workspace>:<person>` when a run is queued or a running one is asked to stop. It carries ids only; the panel then claims through `claim_run_request`, which keeps every rule of the queue. The panel also tracks presence on that topic, and the console's **Your side panel is connected** follows it.

| When the panel asks | How often |
| --- | --- |
| It opens, the channel joins, it becomes visible, the network comes back, a push arrives | Once (bursts within 1 s are merged) |
| A run is going (progress, cancel, the end) | Every 5 s |
| The channel cannot join or dropped (migration not applied, Realtime down) | Every 30 s, 60 s while hidden |
| After an error | 30 s, doubling to 5 min, ±20%; reset on success |
| Push works and nothing is queued | Never |

Only the person, while a member of the workspace, may hear the topic or be present on it, and no client may broadcast on it (policies on `realtime.messages`, tested in `supabase/tests/runRequestPush.test.ts`). Without presence, the console counts a panel seen in the last 90 s as connected. The code: `src/features/regression/runPickup.ts` (when to ask), `src/backend/runQueue.ts` (the channel), `web/src/infrastructure/supabase/runRequestRepository.ts` (presence in the console).

| Not chosen | Why |
| --- | --- |
| Polling every few seconds (before) | One database write per open panel every 5 s, with nothing to do. |
| Making the queue a public table for `postgres_changes` | Opens a table that is private by design; delete events skip row-level security. |
| The console messages the extension directly | Only works when the console is open in the same Chrome profile as the extension. |
| A cloud runner | Needs a server, secrets for each app's sign-in, and a way into private test environments. It could later claim from the same queue. |
| The console calls the companion directly | The companion's pairing token would have to reach a web page, and the browser must allow a public site to call this computer. |
| The extension's background worker runs it | Would repeat the panel's run, sync and screenshot code. The panel must be open today; this is the step to take if that proves too much. |

## Which suites, and in what order

- Only **automation suites** are listed. Manual suites are run by hand in the extension.
- A suite with several tests asks which to run and how: **Sequential** (default, in suite order) or **Parallel**, with a chosen number from 2 to 8 at once, each in its own browser context. Use parallel only for tests that do not depend on each other or change the same data. The panel has a similar choice.
- Several suites asked for together run one after another.

## Pages

| Page | What is on it |
| --- | --- |
| Test suites | Make, rename and delete automation suites; add test cases, order them, switch one off, set the address. Only authorized test cases with a recording can be added (the side panel removes anything else). A save is refused if someone else changed the suite meanwhile. Sign-in settings stay in the extension. |
| Test runs, **Run tests** | Automation suites, and your own requests with their progress. |
| Test runs, **History** | Every run of the team: suite, when, who, result, time; filter by suite and result. |
| Reports | One run: totals, then each test with its steps, error, screenshots and the Jira button. **Download report** saves it as one HTML file with the screenshots inside. |

## Rules

- A request can be picked up only by the person who made it. Nobody can start anything on another person's computer.
- A request holds a suite id and test case ids only: no address, code or password. Passwords typed in the panel for one suite are not used for another.
- Every role may run tests, as in the extension.
- One run at a time for each person; at most five waiting.

| Case | What the console shows |
| --- | --- |
| Side panel not open on this workspace | "Side panel not open". The request waits 30 minutes, then says it was not picked up. |
| Panel closed during a run | After 2 minutes: lost contact. |
| Companion missing, login expired, password needed, address not allowed | The same message the panel would show. |
| **Stop** | A waiting run is cancelled at once. A running one stops within about a second (the push wakes the panel); without push, at its next report (5 s). |

## Not built

- Choosing another environment (address) from the console: the suite's own address is used.
- A **Run** button on a single test case page (a test runs from the suite it is in).
- Running without an open side panel.
- Running several suites at the same time.
