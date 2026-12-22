# Phase 9: Coverage report

Branch: `feature/api-autopilot-coverage`. Size: M. Needs: phase 8.

**Goal:** after the generated suites run, show per operation what was tested, which declared statuses were really
checked, what failed, and everything that was not tested with the reason. Downloadable as JSON and Markdown.

## What exists

- `ApiRunRepository` (`list(workspaceId, suiteId?)`, `open(workspaceId, runId)` → `ApiRunDetail` with `run`
  (`suiteId`, `suiteRevision`, `state`, `finishedAt`) and `steps` (`step`, `rowIndex`, `attempt`, `outcome`, `status`,
  `verdict`)).
- `state.materialized.suites`: `{ suiteId, group, part, revision, steps: { stepId → scenarioId } }` (phase 7).
- The existing Evidence coverage view (`web/src/features/api-evidence/CoverageView.tsx`) is about browser-step links.
  Do not merge the two; they answer different questions.

## Interface

```ts
// packages/api-core/src/autopilot/coverage.ts
export interface RunInput {
  suiteId: string; suiteRevision: number; runId: string; finishedAt: string | null;
  steps: { step: string; rowIndex: number; attempt: number; status: number | null;
           verdict: 'passed' | 'failed' | 'needs_attention' | 'skipped' | null }[];
}
export type ScenarioResult = 'passed' | 'failed' | 'needs_attention' | 'skipped' | 'not_run';
export type NotTestedReason = 'waiting_for_answer' | 'producer_rejected' | 'skipped' | 'rejected' | 'not_reviewed' | 'not_run';
export interface OperationCoverage {
  operation: OperationKey; group: string;
  scenarios: { planned: number; accepted: number; blocked: number; rejected: number; run: number;
               passed: number; failed: number; needsAttention: number; truncated: number };
  declaredStatuses: string[];   // as written in the spec, sorted ("201", "401", "4XX", "default")
  checkedStatuses: number[];    // expected codes of scenarios of this operation that ran and passed, sorted
  missingStatuses: string[];    // declared exact codes not in checkedStatuses (families and default left out)
  verdict: 'passed' | 'failed' | 'partial' | 'not_run' | 'blocked';
}
export interface CoverageReport {
  specTitle: string; specVersion: string;
  runs: { suiteId: string; runId: string; finishedAt: string | null }[];
  ignoredRuns: { suiteId: string; runId: string; reason: 'older_suite_revision' | 'unknown_suite' }[];
  totals: {
    operations: number; operationsTested: number; operationCoveragePct: number;
    statusesDeclared: number; statusesChecked: number; statusCoveragePct: number;
    scenarios: { planned: number; accepted: number; run: number; passed: number; failed: number; needsAttention: number };
    openQuestions: number;
  };
  operations: OperationCoverage[];  // plan order
  notTested: { scenarioId: string; operation: OperationKey; title: string; reason: NotTestedReason; questionIds: string[] }[];
}
export function buildCoverageReport(input: { plan: TestPlan; state: TestPlanState; runs: readonly RunInput[] }): CoverageReport;
export function reportToMarkdown(report: CoverageReport): string;
```

## Rules

1. **Which runs count.** One `RunInput` per suite (the caller passes the newest completed run of each materialized
   suite). A run whose `suiteRevision` differs from the materialized `revision` is ignored (`older_suite_revision`):
   its step ids may point at different scenarios. A suite not in the mapping → `unknown_suite`.
2. **Step to scenario.** `materialized.suites[...].steps[stepId]`. A step counts as a **test** of its scenario only
   when the scenario's group equals the suite's group; otherwise it was setup and is not counted.
3. **Step result.** Highest `attempt` per `(rowIndex, step)`. Across rows: `failed` if any row failed, else
   `needs_attention` if any, else `skipped` if all skipped, else `passed`.
4. **Scenario result.** If several suites (parts) test it, worst wins (failed > needs_attention > skipped > passed).
   No step → `not_run`.
5. **Checked statuses.** For a scenario with result `passed`, add its `expectedStatus` codes when it has exactly one,
   or the step's real `status` when it has several (`in`). A failed check never counts as checked.
6. **Operation verdict.** `run === 0` → `blocked` if `blocked > 0 && accepted === 0`, else `not_run`;
   `failed + needsAttention > 0` → `failed`; `run < accepted || blocked > 0` → `partial`; else `passed`.
7. **Totals.** `operationsTested` = operations with `run > 0`. Percentages are integers, `Math.round`, 0 when the
   denominator is 0. `statusesDeclared` counts declared exact codes across operations; `statusesChecked` counts those
   that are in `checkedStatuses`.
8. **Not tested**, every scenario without a `passed`/`failed`/`needs_attention` result: `blocked` with open questions
   → `waiting_for_answer` (those ids); `blocked` with `producer_rejected` → `producer_rejected`; `rejected` with
   `skipped` → `skipped`; `rejected` → `rejected`; `proposed` → `not_reviewed`; `accepted` and `not_run` → `not_run`.
   Sorted by plan order. Truncated scenarios are a count per operation, not rows.

`reportToMarkdown`: a title, the date of the newest run, a totals table, an operations table (operation, verdict,
passed/run, missing statuses), and the not-tested list grouped by reason with question prompts. No secrets can be in
it: it contains only spec facts, titles and statuses.

## Console: Report tab

`web/src/features/api-autopilot/ReportTab.tsx`. For each materialized suite: `apiRuns.list(ws, suiteId)`, newest
`completed` run, `open` it, map to `RunInput`. Show: totals as stat cards (operation coverage %, status coverage %,
passed/run, open questions), the operations table with a filter **Only gaps** (verdict not `passed` or missing
statuses), and the not-tested list grouped by reason, each question a link to the Questions tab. Buttons **Download
JSON** and **Download Markdown** (Blob + object URL, file names `autopilot-<plan title slug>-<yyyy-mm-dd>.json|md`).
Empty state when nothing ran: "Run the generated suites from API suites, then come back. The report uses the newest
finished run of each suite." Note under ignored runs: "Some runs used an older version of a suite and were left out."

## Tasks

### Task 9.1 `buildCoverageReport`

Test input (fixture, answers and decisions as in phase 7's layout, mapping from a `layoutSuites` call with made-up
suite ids, every suite at revision 1): an `Orders` run where every step passed except
`sc:business_rule:POST /orders/{orderId}/cancel:409` (failed), and no runs for the other suites.

- [ ] Failing tests in `coverage.test.ts`:
  - `POST /orders/{orderId}/cancel`: `checkedStatuses [200, 401]`, `missingStatuses ['409']`, verdict `failed`.
  - `POST /orders`: `checkedStatuses [201, 400, 401]`, `missingStatuses []`, verdict `passed`.
  - `POST /customers`: verdict `not_run` (its steps in the Orders suite were setup, not tests), all its scenarios in
    `notTested` with reason `not_run`.
  - `totals.operationsTested` 3 (the three Orders operations), `operations` 11, `operationCoveragePct` 27.
  - The same run with `suiteRevision: 2` lands in `ignoredRuns` and everything is `not_run`.
  - A step with attempts 1 (failed) and 2 (passed) counts as passed.
  - With no answers and no decisions: `notTested` has 24 `waiting_for_answer` and 26 `not_reviewed` rows.
  - `reportToMarkdown` output contains `| POST /orders/{orderId}/cancel | failed |` and the 409 row; snapshot test.
- [ ] Implement, pass, commit `API Autopilot: coverage report after a run`.

### Task 9.2 Report tab

- [ ] Failing component tests with fake `apiRuns`: totals and the cancel row show; **Only gaps** hides passed
  operations; Download JSON creates a Blob whose parsed content equals the report; the empty state shows when no run
  is completed.
- [ ] Implement, pass, update `docs/api-autopilot.md` (report section), commit `Admin Console: Autopilot coverage
  report`.

## Done when

`pnpm verify` passes. The report never counts a setup step or a failed check as coverage.
