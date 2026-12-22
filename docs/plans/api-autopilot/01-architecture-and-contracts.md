# 01 Architecture and contracts

## Pipeline

```mermaid
flowchart LR
  Spec["Spec Hub snapshot<br/>(existing)"] --> Dep["analyzeDependencies<br/>phase 2"]
  Spec --> Data["test data<br/>phase 3"]
  Dep --> Sc["generateScenarios<br/>+ assertions, phase 4"]
  Data --> Sc
  Sc --> Q["ruleQuestions<br/>phase 5"]
  AI["AI questions<br/>phase 10 (optional)"] --> Plan
  Ans["People's answers<br/>and decisions"] --> Plan["buildTestPlan<br/>phase 5"]
  Q --> Plan
  Plan --> Mat["requests + suites<br/>phase 7"]
  Mat --> Run["existing suite runs"]
  Run --> Cov["buildCoverageReport<br/>phase 9"]
  Plan --> Cov
```

`buildTestPlan` is the only entry point the Console calls for planning. It calls phases 2 to 5 inside.

## Where the code lives

| Path | What | Phase |
| --- | --- | --- |
| `packages/api-contracts/src/autopilot.ts` | Zod schemas and types below, `AUTOPILOT_LIMITS` | 1 |
| `packages/api-contracts/src/specHub.ts` | `SpecField` value limits, `SpecResponse.links` (modify) | 1 |
| `packages/api-core/src/specHub/normalize.ts` | Fill the new fields (modify) | 1 |
| `packages/api-core/src/variables.ts` | Built-in `$guid`, `$timestamp`, `$randomInt` (modify) | 1 |
| `packages/api-core/src/autopilot/keys.ts` | Operation key and id helpers | 1 |
| `packages/api-core/src/autopilot/__fixtures__/shop.openapi.json`, `shop.ts` | The test fixture | 1 |
| `packages/api-core/src/autopilot/dependencies.ts` | `analyzeDependencies` | 2 |
| `packages/api-core/src/autopilot/testData.ts` | `validValue`, `invalidValues`, `buildValidBody` | 3 |
| `packages/api-core/src/autopilot/scenarios.ts` | `generateScenarios` | 4 |
| `packages/api-core/src/autopilot/assertions.ts` | `assertionsForScenario`, `fieldsToJsonSchema` | 4 |
| `packages/api-core/src/autopilot/questions.ts` | `ruleQuestions` | 5 |
| `packages/api-core/src/autopilot/plan.ts` | `buildTestPlan` | 5 |
| `packages/api-core/src/autopilot/materialize.ts` | `scenarioToRequestContent` | 7 |
| `packages/api-core/src/autopilot/suites.ts` | `layoutSuites` | 7 |
| `packages/api-core/src/autopilot/coverage.ts` | `buildCoverageReport`, `reportToMarkdown` | 9 |
| `packages/api-core/src/autopilot/aiInput.ts` | `summarizeForAi`, `acceptAiSuggestions` | 10 |
| `packages/api-core/src/autopilot/index.ts` | Re-exports; add `export * from './autopilot/index.ts'` to `packages/api-core/src/index.ts` | 1 |
| `supabase/migrations/<ts>_api_test_plans.sql`, `supabase/tests/apiTestPlans.test.ts` | Tables, RPCs, feature id | 6 |
| `web/src/application/ports.ts` | `TestPlanRepository`, `AutopilotAiPort` (modify) | 6, 10 |
| `web/src/infrastructure/supabase/testPlanRepository.ts` | RPC adapter | 6 |
| `web/src/application/autopilotGenerate.ts` | Generate service (orchestrates repositories) | 7 |
| `web/src/domain/autopilot.ts` | UI helpers: counts, filters, labels | 8 |
| `web/src/features/api-autopilot/` | Page, tabs, tests | 8, 9 |
| `web/src/infrastructure/workbench/chromeAiAdapter.ts`, a bridge handler in the extension | Chrome built-in AI (first choice) | 10 |
| `supabase/functions/autopilot-suggest/index.ts`, `supabase/functions/_shared/autopilotSuggest.ts` | Cloud AI Edge Function (fallback) | 10 |
| `docs/api-autopilot.md` | User doc; a row in `docs/README.md` | 8 |

Layer rules (`web/src/__tests__/architecture.test.ts`): `domain` and `application` may import `@bhramastra/api-core`
and `@bhramastra/api-contracts`; only `infrastructure` imports `@supabase`; only `features`/`app` import
`@bhramastra/ui`.

## Shared contracts (`packages/api-contracts/src/autopilot.ts`)

Write each as a Zod schema with `z.strictObject` and export the inferred type, the same style as `specHub.ts`. The
TypeScript below is the shape; field names, unions and limits are fixed.

```ts
export const AUTOPILOT_LIMITS = {
  scenariosPerOperation: 12,
  negativeFieldsPerKind: 2,   // invalid_type, invalid_enum, invalid_format, boundary fields: first 2 in spec order
  missingRequiredPerOperation: 4,
  questions: 1000,
  extraQuestions: 300,        // AI + person questions stored in the plan
  answerTextChars: 2000,
  aiSuggestionsPerCall: 40,
  planStateBytes: 4 * 1024 * 1024,
  stepsPerSuite: 100,         // = SUITE_LIMITS.steps; import it, do not repeat 100
} as const;

export type OperationKey = string; // "POST /orders"; regex ^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \/\S*$

export type InputLocation = 'path' | 'query' | 'header' | 'body';
export interface InputRef { in: InputLocation; name: string } // body: "email", nested array: "items[].productId"

// ---- phase 2
export type EdgeStrength = 'explicit' | 'strong';
export interface DependencyEdge {
  id: string;                       // `${from} -> ${to} @ ${target.in}:${target.name}`
  from: OperationKey;
  to: OperationKey;
  variable: string;                 // phase 2 rule R6, e.g. "productId"; "{id}" of POST /pets -> "petId"
  jsonPath: string;                 // where in the producer's response, e.g. "$.id"
  target: InputRef;
  strength: EdgeStrength;
  reason: string;                   // one sentence for people, max 300 chars
}
export interface UnresolvedInput { operation: OperationKey; target: InputRef; example?: string }
export interface AmbiguousInput { operation: OperationKey; target: InputRef; candidates: DependencyEdge[] } // sorted by from
export interface DependencyAnalysis {
  edges: DependencyEdge[];          // sorted by id
  order: OperationKey[];            // every operation once, producers first, DELETE last
  cycles: OperationKey[];           // operations left in a cycle, sorted; empty normally
  unresolved: UnresolvedInput[];
  ambiguous: AmbiguousInput[];
}

// ---- phase 3
export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };
export type DataValue =
  | { kind: 'literal'; value: JsonValue }
  | { kind: 'variable'; name: string }      // becomes {{name}}
  | { kind: 'template'; text: string };     // a string with {{...}} inside, e.g. "qa+{{$guid}}@example.test"

// ---- phase 4
export type ScenarioKind =
  | 'happy_path' | 'missing_required' | 'invalid_type' | 'invalid_enum'
  | 'boundary_below' | 'boundary_above' | 'invalid_format'
  | 'unauthorized' | 'not_found' | 'business_rule' | 'not_found_after_delete';
export const SCENARIO_KIND_ORDER: readonly ScenarioKind[]; // exactly the order above
export type InputChange =
  | { target: InputRef; action: 'omit' }
  | { target: InputRef; action: 'set'; value: DataValue };
export type ScenarioOrigin = 'spec' | 'person' | 'ai';
export type ScenarioStatus = 'proposed' | 'accepted' | 'rejected' | 'blocked';
export interface Scenario {
  id: string;                        // `sc:${kind}:${operation}:${subject}`; subject "" when none
  kind: ScenarioKind;
  operation: OperationKey;
  title: string;                     // max 200, e.g. "POST /customers: missing body.email"
  why: string;                       // max 400, names the spec fact, e.g. "The spec marks email as required and declares 400."
  origin: ScenarioOrigin;
  changes: InputChange[];            // deviations from the valid request
  withoutAuth: boolean;              // true only for unauthorized
  expectedStatus: number[] | null;   // null = unknown, the scenario is blocked by a question
  assertions: AssertionSpec[];       // from ./assertions.ts; status check first
  extractions: ExtractionSpec[];     // only on happy_path of a producer
  usesInputs: InputRef[];            // inputs filled from producers or answers (not changed by `changes`)
  blockedBy: string[];               // question ids, sorted
  status: ScenarioStatus;            // computed by buildTestPlan
  statusReason?: 'skipped' | 'producer_rejected' | 'producer_blocked';
}

// ---- phase 5
export type QuestionKind = 'expected_status' | 'producer_choice' | 'test_data' | 'business_rule';
export type AnswerType = 'status_codes' | 'choice' | 'value' | 'confirm' | 'rule';
export interface Question {
  id: string;                        // `q:${kind}:${operation}:${subject}`; AI: `q:ai:${hash}`; person: `q:person:${hash}`
  kind: QuestionKind;
  operation: OperationKey;
  subject: string;                   // "success" | "validation" | "unauthorized" | an input name | a status code | free
  prompt: string;                    // max 400, a full question
  hint?: string;                     // max 300, e.g. "Spec example: BLR-01"
  answerType: AnswerType;
  choices?: { value: string; label: string }[]; // only for 'choice'
  origin: 'rule' | 'ai' | 'person';
  blocks: string[];                  // scenario ids, sorted (filled by buildTestPlan)
}
export type Answer =
  | { type: 'status_codes'; codes: number[] }            // 1..10 codes, each 100..599
  | { type: 'choice'; value: string }
  | { type: 'value'; value: string }                     // max 2000, refused if looksLikeCredentialLiteral
  | { type: 'confirm' }                                  // "I put the secret in the environment"
  | { type: 'rule'; applies: boolean; expectedStatus: number[]; set: { target: InputRef; value: string }[]; note: string }
  | { type: 'skip' };                                    // "do not test this"
export interface StoredAnswer { questionId: string; answer: Answer; answeredByName: string | null; answeredAt: string }

export interface TestPlanSettings {
  kinds: ScenarioKind[];             // default: all kinds
  maxResponseMs: number | null;      // a person's SLA; null = no response-time check
}
export interface MaterializedSuite { suiteId: string; group: string; part: number; revision: number; steps: Record<string, string> } // stepId -> scenarioId
export interface TestPlanState {
  format: 1;
  specTitle: string;
  specVersion: string;
  specHash: string;                  // 64 hex
  snapshot: SpecSnapshot;
  settings: TestPlanSettings;
  decisions: Record<string, 'accepted' | 'rejected'>; // scenarioId -> decision
  extraQuestions: Question[];        // origin 'ai' or 'person'
  materialized: {
    folderId: string | null;
    requests: Record<string, { requestId: string; revision: number }>; // scenarioId -> request
    suites: MaterializedSuite[];
  };
}
export interface TestPlan {         // output of buildTestPlan, never stored
  analysis: DependencyAnalysis;
  scenarios: Scenario[];             // sorted by (order index of operation, SCENARIO_KIND_ORDER, id)
  questions: (Question & { answer: StoredAnswer | null })[]; // sorted: unanswered first, then by id
  truncated: Record<OperationKey, number>; // scenarios dropped by scenariosPerOperation
  counts: { proposed: number; accepted: number; rejected: number; blocked: number; openQuestions: number };
}

// ---- phase 10
export interface AiSuggestion { operation: OperationKey; title: string; question: string; why: string } // 120/400/400 chars
export const aiSuggestionsSchema; // { suggestions: AiSuggestion[] } max AUTOPILOT_LIMITS.aiSuggestionsPerCall
```

`AssertionSpec`, `ExtractionSpec`, `SpecSnapshot` and `SavedRequestContent` are the existing types. Do not redefine
them.

## Security and privacy rules for every phase

- Never put a credential value in a scenario, request, answer or AI payload. Use `isCredentialName` /
  `looksLikeCredentialLiteral` from the existing code. Credential-named fields become a `{{variable}}` plus a
  `confirm` question.
- Generated requests use the auth mapping of the existing generator (secret references only).
- The AI payload never contains examples, servers, descriptions over 300 characters, answers, or anything from a
  response.
