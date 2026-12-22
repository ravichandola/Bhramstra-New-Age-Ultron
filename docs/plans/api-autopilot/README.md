# API Autopilot: from a spec to tested APIs, without guessing business rules

**Status: planned, nothing built.** Size: L (ten phases). Branch per phase: `feature/api-autopilot-<phase-slug>`.

## What the user gets

A tester imports a Swagger/OpenAPI file with 100 operations. Bhramastra then:

1. **Finds dependencies.** `POST /orders` needs a `customerId`, so `POST /customers` runs first and its `id` is kept
   for later requests.
2. **Suggests test scenarios.** Happy path, missing required fields, wrong types, enum and boundary values, no token,
   unknown id, and "read after delete". Every scenario comes from something the spec says.
3. **Generates test data.** Valid and invalid values from the schema (types, formats, enums, min/max, length).
4. **Writes the checks.** Status code, content type, response JSON Schema, kept values (extractions).
5. **Asks when the spec is silent.** If the spec does not say what status a bad request returns, what makes an order
   "not cancellable" (`409`), or which operation creates the `productId` an order needs, Bhramastra **asks the team**.
   A scenario that depends on an unanswered question is **blocked**, never guessed.
6. **Reports coverage after a run.** Operations tested, status codes exercised, scenarios passed/failed, and what was
   not tested and why (blocked by question N, rejected by a person, not run yet).

## The one rule that shapes everything

> **No business rule is invented.** Not by the engine and not by AI. A value, status or rule that the spec does not
> state either comes from a person's answer or is not tested.

How the code enforces it (not just promises it):

- The scenario engine has **no defaults** for expected statuses. No declared `400`/`422` means the scenario gets
  `expectedStatus: null` and a question. (The existing `generateTestsFromSpec` silently uses `400`; Autopilot does
  not reuse that part.)
- The AI output schema **has no field** for expected statuses, values or checks. AI can only add **questions**
  (`packages/api-contracts/src/autopilot.ts`, `aiSuggestionSchema`). A suggestion becomes a test only after a person
  answers it.
- A person's answers are stored with who answered and when (`api_test_plan_answers`).

## How to work through this plan

Read in this order. Each phase file is self-contained: what exists, the exact files, the interfaces, the tests with
their expected values, and when it is done.

| # | File | What it builds | Needs first | Size |
| --- | --- | --- | --- | --- |
| - | [00 Decisions](./00-decisions.md) | Why it is built this way. Read once. | - | - |
| - | [01 Architecture and contracts](./01-architecture-and-contracts.md) | Pipeline, modules, every shared type | - | - |
| 1 | [Foundations](./02-phase-1-foundations.md) | Contracts, spec constraints and links, `$guid` variables, the fixture | - | M |
| 2 | [Dependency graph](./03-phase-2-dependency-graph.md) | `analyzeDependencies` | 1 | M |
| 3 | [Test data](./04-phase-3-test-data.md) | `validValue`, `invalidValues`, `buildValidBody` | 1 | S |
| 4 | [Scenarios and checks](./05-phase-4-scenarios-and-assertions.md) | `generateScenarios`, `assertionsForScenario` | 2, 3 | M |
| 5 | [Questions and the plan](./06-phase-5-questions-and-plan.md) | `ruleQuestions`, `buildTestPlan` | 4 | M |
| 6 | [Database](./07-phase-6-database.md) | `api_test_plans`, answers, RPCs, feature switch | 1 | M |
| 7 | [Requests and suites](./08-phase-7-requests-and-suites.md) | `scenarioToRequestContent`, `layoutSuites`, generate service | 5, 6 | M |
| 8 | [Console UI](./09-phase-8-console-ui.md) | The Autopilot page | 7 | L |
| 9 | [Coverage report](./10-phase-9-coverage-report.md) | `buildCoverageReport`, Report tab, downloads | 8 | M |
| 10 | [AI suggestions](./11-phase-10-ai-suggestions.md) | Optional AI questions: Chrome built-in AI first, cloud fallback | 8 | M |
| - | [12 Acceptance and review](./12-acceptance-and-review.md) | End-to-end check, review focus, done list | all | - |

Phases 2 and 3 can run in parallel; 6 can run in parallel with 2 to 5. Everything else is in order.

**Every phase goes through `/feature-workflow`** (see the repository `CLAUDE.md`): branch, failing test first,
implement, `pnpm verify`, review, docs, pull request. Never commit to `main`, never merge a pull request yourself.

## Rules for the agent building this

1. **Do only what the phase says.** If something seems missing, write it under "Open points" in the PR description;
   do not invent behaviour. That is the same rule the product follows.
2. **Pure first.** Phases 1 to 5 and the cores of 7, 9 and 10 are pure functions in `packages/api-core` with no I/O.
   They are tested with the fixture `fixtures/shop.openapi.json`. The expected values in each phase come from that
   fixture.
3. **If an expected value in this plan disagrees with the rule written next to it**, the rule is probably right and
   the table has a slip. Do not quietly change either: make the test match the rule, and say so in the PR.
4. **Stable output.** Same spec and same answers give byte-for-byte the same plan: sort everything, no `Date.now()`
   or `Math.random()` inside the engine. Unique values at run time come from `{{$guid}}` (phase 1).
5. **Limits are constants with tests**, in `AUTOPILOT_LIMITS` (phase 1), never magic numbers.
6. **Reuse, do not copy.** Saved requests, suites, runs, assertions, extractions and the runner already exist. Autopilot
   produces saved requests and suites; it never runs HTTP itself.

## Glossary

| Word | Meaning |
| --- | --- |
| Operation key | `"METHOD /path/template"`, for example `"POST /orders"`. The id of an operation everywhere. |
| Input | Something an operation needs: a path, query or header parameter, or a request body field. |
| Producer / consumer | `POST /customers` produces `customerId`, which `GET /customers/{customerId}` consumes. |
| Edge | One producer to consumer link: which response field fills which input. |
| Scenario | One test idea for one operation: kind, input changes, expected status, checks. |
| Question | Something only a person can decide. Blocks the scenarios that need it. |
| Test plan | Spec snapshot + settings + people's decisions + answers. Scenarios are recomputed from it. |
| Materialize | Turn accepted scenarios into saved requests and suites. |
