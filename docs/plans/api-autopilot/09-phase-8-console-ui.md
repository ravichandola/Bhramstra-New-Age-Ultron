# Phase 8: Console UI

Branch: `feature/api-autopilot-console`. Size: L. Needs: phase 7.

**Goal:** one page where a tester picks a spec, sees the dependency order, answers questions, reviews scenarios and
generates requests and suites. Every screen works without AI.

## What exists (copy their patterns)

- Page registry `web/src/app/pages.ts`: `{ id, feature?, label, group, icon, adminOnly, requires?, Screen }`. The
  `API suites` entry uses `requires: 'apiSuites'` so the page hides when the service is absent.
- `web/src/features/spec-hub/` (tabs, tests with fake services in `SpecHubPage.test.tsx`), `web/src/features/api-suites/`.
- `@bhramastra/ui`: `Button`, `Card`, `Badge`, `EmptyState`, `AccordionSection`, `Field`, `Input`, `Note`, `Table`...
  Never local copies; colours only from tokens (`docs/ux-rules.md`, `pnpm lint:design`).
- `useLoad`, `useFeedback` (toasts), `LoadError`, `Loading` in `web/src/shared/`.

## Page registration

`{ id: 'api-autopilot', feature: 'api_autopilot', label: 'API Autopilot', group: 'Testing', icon: Wand2, adminOnly:
false, requires: 'testPlans', Screen: AutopilotPage }`, placed right after `api-suites`. Adding a sidebar item changes
the visual baselines: run `pnpm test:visual:update` and commit the new baselines in the same PR (see the last commits
for the Security Center item, which did the same).

In the Spec Hub overview tab (`SpecOverviewTab.tsx`) add a button **Plan tests with Autopilot** that navigates to the
Autopilot page with the spec id, which opens the "new plan" flow with that spec chosen. Use whatever navigation the
console already uses between pages (search for how another tab links to a page).

## Files

| File | What |
| --- | --- |
| `web/src/domain/autopilot.ts` (+ test) | Pure helpers below |
| `web/src/features/api-autopilot/AutopilotPage.tsx` | Plan list + "New test plan" |
| `.../NewPlanModal.tsx` | Pick a Spec Hub spec (latest revision), title, create |
| `.../useTestPlan.ts` | Load, rebuild with `buildTestPlan`, answer, decide, save settings, conflict handling |
| `.../PlanView.tsx` | Header with counts, tabs |
| `.../OverviewTab.tsx` | Settings + dependency order |
| `.../QuestionsTab.tsx`, `AnswerForm.tsx`, `AddRuleModal.tsx` | Questions and answers |
| `.../ScenariosTab.tsx` | Review and accept/reject |
| `.../GenerateTab.tsx` | Generate with progress and result |
| `.../AutopilotPage.test.tsx` | Component tests |

## Domain helpers (`web/src/domain/autopilot.ts`)

```ts
export function parseStatusCodes(text: string): { ok: true; codes: number[] } | { ok: false; error: string };
// "400, 422" -> [400, 422]; sorted, unique; each 100..599; 1..10 codes; error text names the bad part
export function kindLabel(kind: ScenarioKind): string;           // "Happy path", "Missing field", ...
export function statusText(s: Scenario): string;                 // "Ready to review", "Accepted", "Waiting for an answer", "Rejected", "Producer rejected", "Skipped"
export function filterScenarios(list: readonly Scenario[], f: { status?: ScenarioStatus; kind?: ScenarioKind; search?: string }): Scenario[];
export function groupByOperation(list: readonly Scenario[]): { operation: OperationKey; scenarios: Scenario[] }[]; // keeps plan order
export function acceptAllReady(state: TestPlanState, plan: TestPlan): TestPlanState; // every 'proposed' -> accepted
export function canEditPlan(role: WorkspaceRole): boolean;       // roleAllows(role, 'suite.write')
export function emptyPlanState(spec: { title: string; version: string; contentHash: string; snapshot: SpecSnapshot }): TestPlanState;
```

## Behaviour

**Plan list.** Table: title, spec (title and version), updated by/at. Empty state: "No test plan yet. Pick a spec from
the Spec Hub to start." with a **New test plan** button. The modal lists Spec Hub specs (`specHub.list`), uses the
latest revision's snapshot, refuses a spec whose validation has errors (shows the count, links to the Spec Hub), and
creates the plan with `emptyPlanState`. Title default: `<spec title> tests`.

**Header.** Plan title (rename inline), spec title and version, chips: *N ready*, *N accepted*, *N waiting for
answers*, *N rejected*, *N open questions*. If the spec in the Spec Hub has a newer revision than the plan's
`specHash`, a note: "The spec changed since this plan was made" with **Use the new revision** (replaces `snapshot`,
`specVersion`, `specHash`; keeps decisions and answers; ids that no longer exist simply stop matching and show as
"old answers that no longer apply").

**Overview tab.** Settings: a checkbox per scenario kind and "Maximum response time (ms)" (empty = no check; help text:
"Only set this if your team has agreed a limit. Autopilot never guesses one."). Then the dependency order as a table:
`#`, operation, *needs* (`variable ← producer` per edge), *gives* (variables it extracts), and a warning row for
`cycles`, ambiguous and unresolved inputs (each links to its question). A note for `truncated` operations.

**Questions tab.** Filter *Open* (default) / *All*. Each question card: the prompt, the hint, the operation, "Blocks
N tests", origin badge (*From the spec* / *Suggested by AI* / *Added by a person*), the answer form, a **Skip** button,
and for answered ones who answered and when, with **Change**. Answer forms by `answerType`:

| answerType | Control | Saved as |
| --- | --- | --- |
| status_codes | text field "e.g. 400 or 400, 422" validated by `parseStatusCodes` | `{ type: 'status_codes', codes }` |
| choice | radio list of `choices` | `{ type: 'choice', value }` |
| value | text field; refuse with a message when `looksLikeCredentialLiteral` is true ("This looks like a secret. Put it in the environment instead.") | `{ type: 'value', value }` |
| confirm | button **I have set it** | `{ type: 'confirm' }` |
| rule | "Should Autopilot test this?" yes/no; when yes: expected status codes (required), input changes (rows: input select from the operation's inputs + value text), note | `{ type: 'rule', ... }` |

Each answer calls `testPlans.answer` and then rebuilds the plan locally (no full reload). **Add a rule** (button at the
top): pick an operation, write the rule as a question ("Can a paid order be cancelled?"), then the rule form. It
appends a `Question` with `origin: 'person'`, `kind: 'business_rule'`, id `q:person:<stableHash(operation + text)>`
to `state.extraQuestions`, saves the state, then saves the answer.

**Scenarios tab.** Filters: status, kind, search. Grouped by operation (`AccordionSection`, in plan order). Each row:
title, kind badge, expected status (or "unknown"), status text, `why`, and **Accept** / **Reject** toggles. Blocked
rows show "Waiting for:" with each open question's prompt as a link to it, and no toggles. A top button **Accept all
ready (N)** uses `acceptAllReady`. Decisions save the state (`testPlans.save` with the revision); several quick clicks
are batched (save at most once per 800 ms, last state wins).

**Generate tab.** Summary: "N accepted tests → N requests and M suites" (from `layoutSuites`), the list of suites and
their step counts, a note that suites need a reviewer's approval before CI or schedules use them (the existing rule).
**Generate** runs `generateFromPlan` with a progress bar; then a result panel (created, updated, unchanged, kept your
edits with their names, suites with outcome) and a link to the API suites page. Disabled with the reason shown when
nothing is accepted, when the user cannot edit, or while running.

**Conflicts.** Any `conflict` on save: reload the head, rebuild, toast "Someone else changed this plan. Showing their
version; your last change was not saved." Answers never conflict (each is its own row).

**Read-only.** Today every workspace role has `suite.write`. Still gate every control on `canEditPlan(role)`, so a
future read-only role sees everything with no answer forms, toggles or buttons, and a note saying who can edit.

## Tasks

### Task 8.1 Domain helpers

- [ ] Failing tests in `web/src/domain/autopilot.test.ts`: `parseStatusCodes('400, 422')` → `[400, 422]`;
  `'422,400,400'` → `[400, 422]`; `''`, `'abc'`, `'99'`, `'600'` and eleven codes → errors; `acceptAllReady` on the
  fixture plan with no answers accepts the 26 proposed scenarios and nothing else; `groupByOperation` keeps plan order;
  `canEditPlan('tester')` and `canEditPlan('owner')` are true.
- [ ] Implement, pass, commit.

### Task 8.2 Page, list and new plan

- [ ] Failing component tests: empty list shows the empty state; creating from a fake Spec Hub with the fixture spec
  calls `testPlans.create` with `emptyPlanState` and opens the plan; a spec with validation errors cannot be chosen;
  the page is hidden when `testPlans` is absent (registry `requires`).
- [ ] Implement, pass, `pnpm test:visual:update`, commit `Admin Console: API Autopilot page`.

### Task 8.3 Plan view, questions and scenarios

- [ ] Failing component tests with the fixture plan:
  - header shows `26 ready`, `24 waiting for answers`, `6 open questions`;
  - choosing `POST /products` on the producer question calls `testPlans.answer(ws, id,
    'q:producer_choice:POST /orders:items[].productId', { type: 'choice', value: 'POST /products' })` and the
    question leaves the *Open* filter;
  - typing a JWT-looking value into the sku question shows the secret warning and does not call `answer`;
  - **Accept all ready** saves a state whose `decisions` has 26 entries;
  - a blocked scenario row shows "Waiting for" and has no Accept button;
  - **Add a rule** saves an extra question with origin `person` and its answer;
  - with `canEditPlan` mocked to false, no answer forms and no Accept buttons are shown;
  - a save `conflict` shows the toast and the head's data.
- [ ] Implement, pass, commit `Admin Console: answer questions and review scenarios`.

### Task 8.4 Generate tab and docs

- [ ] Failing component tests: Generate disabled with reason when nothing is accepted; with fakes, Generate shows
  progress, then the result counts and the suites list.
- [ ] Implement, pass.
- [ ] Write `docs/api-autopilot.md` for testers (what it does, the no-assumption rule, questions, generate, run,
  report; one mermaid flow; under 150 lines) and add a row to the table in `docs/README.md`.
- [ ] Commit `Admin Console: generate tests from Autopilot; user guide`.

## Done when

`pnpm verify --full` passes (design lint, architecture test, visual baselines), and a manual pass with the fixture
spec in the dev console works end to end up to Generate (screenshot in the PR).
