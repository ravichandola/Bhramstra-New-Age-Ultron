# Phase 5: Questions and the plan

Branch: `feature/api-autopilot-plan`. Size: M. Needs: phase 4.

**Goal:** find what only a person can decide, block exactly the scenarios that depend on it, apply answers and
decisions, and give the Console one function to call: `buildTestPlan`.

## Interface

```ts
// packages/api-core/src/autopilot/questions.ts
export function ruleQuestions(
  snapshot: SpecSnapshot, analysis: DependencyAnalysis, scenarios: readonly Scenario[], allKindScenarios: readonly Scenario[],
): Question[];                                         // blocks [] here; buildTestPlan fills it
export function answerFits(question: Question, answer: Answer): boolean; // skip fits every question

// packages/api-core/src/autopilot/plan.ts
export interface BuildPlanInput { state: TestPlanState; answers: readonly StoredAnswer[] }
export function buildTestPlan(input: BuildPlanInput): TestPlan;
```

Add `staleAnswerIds: string[]` to `TestPlan` in the contracts (answers whose question no longer exists, for example
after a spec change; they stay stored, the UI says they no longer apply).

## Question triggers (`ruleQuestions`)

| Kind | Trigger | id subject | answerType | Prompt (exact) | Hint |
| --- | --- | --- | --- | --- | --- |
| expected_status | a happy path with `expectedStatus: null` | `success` | status_codes | `The spec declares no success status for ${op}. Which status should a valid request get?` | - |
| expected_status | any validation-kind scenario of `op` with `null` | `validation` | status_codes | `The spec declares no 400 or 422 for ${op}. Which status should it return for invalid input?` | - |
| expected_status | an unauthorized scenario with `null` | `unauthorized` | status_codes | `The spec declares no 401 or 403 for ${op}. Which status should a request without credentials get?` | - |
| producer_choice | each `analysis.ambiguous` entry | `target.name` | choice | `More than one operation could create the ${name} that ${op} needs. Which one should run first?` | - |
| test_data | a `usesInputs` entry of any scenario with no edge and not ambiguous, not credential-named | `ref.name` | value | see below | see below |
| test_data | same, credential-named | `ref.name` | confirm | `Put ${name} in the test environment as a secret named ${name}, then confirm.` | - |
| business_rule | a declared exact `4xx` code (not `429`) of `op` that no scenario of `op` expects, checked against `allKindScenarios` | the code | rule | `What makes ${op} return ${code}${desc}? Describe the input, or skip.` (`desc` = ` ("<response description>")` when the spec has one) | - |

`producer_choice` choices: one per candidate, `{ value: from, label: '<from> (returns <jsonPath>)' }`, then
`{ value: 'none', label: 'None of these: I will give a value' }`.

`test_data` prompts: an unresolved path/query input → `No operation in the spec returns ${name}. Give a ${name} that
exists in the test environment.` with hint `Spec example: ${example}` when there is one. A body field that phase 3
could not fill (`pattern`) → `The spec gives a pattern but no example for ${name}. Give a valid value.` with hint
`Pattern: ${pattern}`. A `missing_<param>` variable of a not-found scenario → `Give a ${param} that does not exist in
the test environment.`

`allKindScenarios` is `generateScenarios` run with every kind on, so switching kinds off in settings never creates
business questions. Questions are unique by id, sorted by id; keep the first `AUTOPILOT_LIMITS.questions`.

## `buildTestPlan` steps (in this order)

1. Validate `state` with `testPlanStateSchema` (throw on failure: the caller shows a load error).
2. Index answers by question id. Ignore an answer whose `answerFits` is false (treat as unanswered).
3. `choices` = `producer_choice` answers of type `choice` → `analyzeDependencies(snapshot, choices)`.
4. `generateScenarios` with `state.settings`; also with all kinds (for step 6).
5. Apply `status_codes` answers: for each scenario whose expected-status question (by subject: `success`,
   `validation`, `unauthorized`) is answered, set `expectedStatus` to the codes and recompute `assertions` with
   `assertionsForScenario`.
6. `ruleQuestions(...)` plus `state.extraQuestions`.
7. For each answered `business_rule` question (rule or extra) with `{ type: 'rule', applies: true }`, add
   `businessRuleScenario(...)`. Its id is `scenarioId('business_rule', op, question.subject)`; its `expectedStatus` is
   the answer's; its changes are the answer's `set` entries (value parsed with `JSON.parse`, falling back to the plain
   string, as a literal).
8. **Dependencies of each scenario** (`blockedBy`, all question ids it depends on, sorted):
   - its own expected-status question when it has one (even if answered);
   - for each `usesInputs` ref: if an edge fills it, everything in the producer's happy-path `blockedBy`
     (recursively, guard against cycles); if ambiguous, the `producer_choice` question; otherwise the `test_data`
     question.
   - Removing input `X` also removes inputs named `X[]...` or `X.` (a missing `items` does not need
     `items[].productId`).
9. **Status** of each scenario, first rule that applies:
   1. a question in `blockedBy` answered `skip` → `rejected`, `statusReason: 'skipped'`;
   2. an unanswered question in `blockedBy` → `blocked` (`statusReason: 'producer_blocked'` when that question came
      through a producer);
   3. a producer's happy path is `rejected` by a person → `blocked`, `statusReason: 'producer_rejected'`;
   4. `state.decisions[id]` → `accepted` or `rejected`;
   5. otherwise `proposed`.
10. Fill each question's `blocks` (scenario ids whose `blockedBy` contains it), attach its stored answer, sort
    (unanswered first, then id). `staleAnswerIds` = answer ids with no matching question, sorted.
11. `counts`. `openQuestions` = questions with no fitting answer.

Every array in the output is sorted; two calls with equal input give `toStrictEqual` output.

## Expected result on the fixture (no answers, no decisions, all kinds)

Questions (sorted):

```text
q:business_rule:POST /orders/{orderId}/cancel:409
q:expected_status:GET /products:validation
q:expected_status:POST /orders:validation
q:producer_choice:POST /orders:items[].productId
q:test_data:GET /stores/{storeCode}:storeCode        hint "Spec example: BLR-01"
q:test_data:POST /products:sku                       hint "Pattern: ^[A-Z]{3}-[0-9]{4}$"
```

Blocked scenarios: 24, proposed 26, accepted 0, rejected 0, open questions 6.

| Question | blocks (count) | which |
| --- | --- | --- |
| producer_choice POST /orders | 9 | POST /orders: happy, missing/type/format customerId, unauthorized; GET /orders/{orderId}: happy, unauthorized; cancel: happy, unauthorized |
| expected_status POST /orders validation | 6 | the six validation scenarios of POST /orders |
| expected_status GET /products validation | 2 | its two boundaries |
| test_data GET /stores storeCode | 2 | happy, unauthorized (not found does not use it) |
| test_data POST /products sku | 8 | POST /products: all but missing sku and wrong type for sku; GET /products/{productId}: happy, unauthorized |
| business_rule cancel 409 | 0 | - |

## Tasks

### Task 5.1 `ruleQuestions` and `answerFits`

- [ ] Failing tests in `questions.test.ts`: the six fixture questions with their kinds, answer types, prompts and hints
  exactly; the `producer_choice` choices are `['POST /catalog/imports', 'POST /products', 'none']`; with
  `settings.kinds: ['happy_path']` there is still exactly one business_rule question (409), not one for 400 or 422;
  a credential-named body field (inline snapshot with a required `password` field) gives a `confirm` question;
  `answerFits` refuses a `value` answer for a `status_codes` question and accepts `skip` everywhere.
- [ ] Implement, pass, commit `API Autopilot: ask what the spec does not say`.

### Task 5.2 `buildTestPlan`

Fixture state helper for tests: `emptyState(snapshot)` in `__fixtures__/shop.ts` (settings: all kinds,
`maxResponseMs: null`, everything else empty, `specHash` 64 zeros).

- [ ] Failing tests in `plan.test.ts`:
  - No answers: the counts and the blocks table above.
  - Answer `producer_choice` with `POST /products`: that question is answered, and the POST /orders happy path is now
    blocked only by `q:test_data:POST /products:sku` (inherited from the new producer), so it is still `blocked`
    with `statusReason: 'producer_blocked'`.
  - Then answer sku with `{ type: 'value', value: 'ABC-1234' }`: POST /orders happy path becomes `proposed`.
  - Answer `q:expected_status:POST /orders:validation` with codes `[400]`: the six scenarios get `expectedStatus [400]`
    and a first assertion `status eq 400`.
  - Answer the 409 question with `{ type: 'rule', applies: true, expectedStatus: [409], set: [], note: 'Paid orders
    cannot be cancelled' }`: a scenario `sc:business_rule:POST /orders/{orderId}/cancel:409` exists, origin `person`,
    `expectedStatus [409]`.
  - Answer `q:test_data:GET /stores/{storeCode}:storeCode` with `skip`: its 2 scenarios are `rejected`, reason
    `skipped`.
  - Decision `rejected` on `sc:happy_path:POST /customers:` makes 5 scenarios `blocked` with `producer_rejected`:
    `GET /customers/{customerId}` happy, unauthorized and read after delete, and `DELETE /customers/{customerId}`
    happy and unauthorized. The not-found scenarios stay `proposed` (they do not use `customerId`). POST /orders
    scenarios keep `producer_blocked` (rule 2 comes before rule 3).
  - An answer for `q:test_data:GET /gone:id` lands in `staleAnswerIds`.
  - An invalid state (missing `snapshot`) throws.
  - 200-operation generated spec: `buildTestPlan` under 1 second.
- [ ] Implement, pass, commit `API Autopilot: one plan from spec, answers and decisions`.

## Done when

`pnpm verify` passes and every fixture expectation above holds. The plan contains no `Date.now()`; answer times come
from the stored answers.
