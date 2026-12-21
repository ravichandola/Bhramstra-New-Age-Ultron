# 01 Spikes SP1, SP6, SP7, SP8

Size: M. Release: P0. Output: four short reports in `docs/BrowserPlatform/spikes/` and throwaway code on branches
that are **not merged**. Branches: `chore/platform-spike-sp1` and so on. Run them before the matching plans.

A spike answers one question with evidence. It ends with a report: question, method, numbers, answer, what it means
for the plan (change the plan's text if the answer changes it). Keep prototypes out of `main`.

## SP1: does CDP capture during recording change recorder behaviour, and what does it cost?

- **Method:** prototype a capture (Network domain only, then with bodies, then with scripts) attached with
  `chrome.debugger` to a recorded tab. Run the recorder e2e suite (`pnpm test:e2e`) with capture off and on. Measure
  page load time, recorded step count and timing, extension memory, and DevTools-bar visibility ("is being debugged"
  banner and what it does to viewport and to user trust).
- **Done when:** recorder e2e green with capture on, overhead numbers in the report, and a clear statement of the
  banner's impact. If the suite breaks, list how.
- **Feeds:** plan 03 (defaults for body caps, whether capture is on by default (it will not be)).

## SP6: does one broker work beside DevTools, the AI Tester and in-Chrome Deep scan on the same tab?

- **Method:** prototype `acquire/release` over `chrome.debugger`; run `diagnosticsSession.ts` and
  `browserCdpTelemetry.ts` through it on one tab while the capture prototype is also attached; open DevTools on the
  same tab (Chrome allows several debuggers on one tab with `1.3`, but check each domain, especially `Fetch`,
  `Debugger` and `Target.setAutoAttach`, which conflict across clients).
- **Done when:** three features' existing tests pass through the prototype; a table lists which CDP domains clash
  and how the broker must handle each; the behaviour on detach (user presses Cancel on the bar) is documented.
- **Feeds:** plan 02.

## SP7: can a recording run step by step in the companion from a shared action plan?

- **Method:** extract the step-to-action translation of `src/services/exportService.ts` into data
  (`{ locator, action, value, waits }`); drive Playwright from it for five fixture journeys; compare with the current
  whole-spec replay in `server/scan/replay.ts`; report healed steps.
- **Done when:** five journeys run to step n and stop with the page handed over; export and driver give the same
  behaviour; effort to split `exportService.ts` safely is estimated, with the list of step kinds.
- **Feeds:** plan 05.

## SP8: hook loader cost and compatibility

- **Method:** prototype one page-world loader with `network` and `dialogs` modules; inject at `document_start`. Test
  on React, Vue, Angular, Next.js and a page with Trusted Types and a strict CSP. Measure load time (Performance
  timeline, 30 runs, median and p95) with and without it.
- **Done when:** under 5% load-time cost, no app broken, the Trusted Types case works or is documented as an
  exception, the event channel name per page load is shown to be unguessable by page scripts.
- **Feeds:** plan 04.

## Acceptance for the plan

Four reports exist, each with an explicit "Plan impact" section, and the platform README's table of risks is updated
if a spike showed a new one.
