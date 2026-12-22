# Phase 4: Scenarios and checks

Branch: `feature/api-autopilot-scenarios`. Size: M. Needs: phases 2 and 3.

**Goal:** for each operation, the list of test scenarios the spec supports, each with its input changes, expected
status (or `null` when the spec does not say) and checks.

## Interface

```ts
// packages/api-core/src/autopilot/scenarios.ts
export interface ScenarioContext { analysis: DependencyAnalysis; settings: TestPlanSettings }
export function generateScenarios(snapshot: SpecSnapshot, ctx: ScenarioContext): {
  scenarios: Scenario[];                         // status 'proposed', blockedBy [] (phase 5 fills both)
  truncated: Record<OperationKey, number>;       // only operations that lost scenarios to the cap
};
export function negativeCandidates(op: SpecOperationSnapshot): { ref: InputRef; field: FieldLike }[];
export function happyUsesInputs(op: SpecOperationSnapshot, analysis: DependencyAnalysis): InputRef[];
export function businessRuleScenario(                // used by phase 5 when a rule question is answered
  op: SpecOperationSnapshot, question: Question, answer: Extract<Answer, { type: 'rule' }>, ctx: ScenarioContext,
): Scenario | null;                                   // null when answer.applies is false

// packages/api-core/src/autopilot/assertions.ts
export function assertionsForScenario(op: SpecOperationSnapshot, scenario: Pick<Scenario, 'kind' | 'expectedStatus'>,
  settings: TestPlanSettings): AssertionSpec[];
export function extractionsFor(operation: OperationKey, analysis: DependencyAnalysis): ExtractionSpec[];
export function fieldsToJsonSchema(fields: readonly SpecField[]): Record<string, unknown>;
export function statusAssertion(codes: readonly number[]): AssertionSpec;
```

## Which scenarios (in `SCENARIO_KIND_ORDER`; each only if its kind is in `settings.kinds`)

`negativeCandidates(op)` = top-level request body fields (not `readOnly`, not credential-named) in spec order, then
query parameters in spec order. "First 2" below means `AUTOPILOT_LIMITS.negativeFieldsPerKind`.

| Kind | Generated when | Subject | Change |
| --- | --- | --- | --- |
| happy_path | always, once | none | none |
| missing_required | each required candidate, then each required header that is not `authorization`/`content-type`; first `missingRequiredPerOperation` (4) | the input | `omit` |
| invalid_type | first 2 **required** candidates | the input | `set` the `invalid_type` value of phase 3 |
| invalid_enum | first 2 candidates with `enumValues` | the input | `set` `"__not_in_enum__"` |
| boundary_below, boundary_above | first 2 candidates that have any limit; one scenario per side that applies | the input | `set` the phase 3 value |
| invalid_format | first 2 candidates whose `format` is `email`, `uuid`, `date-time` or `date` | the input | `set` the phase 3 value |
| unauthorized | `op.securityRequired` | none | `withoutAuth: true` |
| not_found | `op` has a path parameter, method is `GET`/`PUT`/`PATCH`/`DELETE`, and `404` is declared | last path parameter | `set`: `uuid` format → template `{{$guid}}`; `string` → template `autopilot-missing-{{$guid}}`; `integer`/`number` → variable `missing_<param>` (phase 5 asks for a value) |
| not_found_after_delete | method `GET`, a `DELETE` exists on the same path template, and this `GET` declares `404` | none | none (phase 7 places it after the DELETE) |

`business_rule` scenarios are not generated here; phase 5 creates them from answered questions with
`businessRuleScenario`.

Then apply the cap: keep the first `AUTOPILOT_LIMITS.scenariosPerOperation` (12) in kind order; count the rest in
`truncated`.

## Expected status

| Kind | Expected | When the spec does not say |
| --- | --- | --- |
| happy_path | every declared exact `2xx` code, sorted; a declared `2XX` family alone expands to 200..299 | `null` |
| missing_required, invalid_type, invalid_enum, boundary_*, invalid_format | the declared codes among `400` and `422` | `null` (a family `4XX` does not count) |
| unauthorized | `[401]` if declared, else `[403]` if declared | `null` |
| not_found, not_found_after_delete | `[404]` | never generated without it |

## `usesInputs`

`happyUsesInputs(op, analysis)` = `consumerInputs(op)` (phase 2) plus every body path `buildValidBody` reports as
`missing` (as `{ in: 'body', name }`) plus every credential-named body field, deduplicated, in that order. Every other
scenario uses the happy list minus the input it changes. These are the inputs that need a producer or an answer;
phase 5 uses them to decide what blocks what.

## Checks (`assertionsForScenario`)

In this order, and none at all when `expectedStatus` is `null`:

1. `statusAssertion(codes)`: one code → `{ type: 'status', op: 'eq', value }`; exactly the codes 200..299 →
   `{ op: 'range', min: 200, max: 299 }`; otherwise `{ op: 'in', values }` (at most 20, the schema limit).
2. Only when every expected code is `2xx`: take the declared success response whose status equals the first expected
   code. If its `contentType` contains `json` and it has `fields`:
   `{ type: 'header', name: 'content-type', op: 'contains', value: 'json' }`, then
   `{ type: 'jsonSchema', schema: fieldsToJsonSchema(fields) }` when its JSON is at most
   `ASSERTION_LIMITS.schemaBytes`, else `{ type: 'jsonPath', path: '$.<name>', op: 'exists' }` for the first 10
   required top-level fields.
3. `settings.maxResponseMs` set → `{ type: 'responseTime', maxMs }`.

`fieldsToJsonSchema` writes only keywords `packages/api-core/src/assertions/jsonSchema.ts` supports: `type`,
`properties`, `required`, `items`, `enum`, `nullable`. Types: `integer`, `number`, `string`, `boolean`, `array`
(`items` from children: an object schema if children have names, else `{}`), `object` (nested). Any other type →
`{}`. Never `additionalProperties` (a server may add fields; that is not a failure the spec states).

`extractionsFor(operation, analysis)` = for each edge whose `from` is `operation`, sorted by id, one
`{ name: edge.variable, from: 'jsonPath', expr: edge.jsonPath }`, unique by `name` (first wins). Only the
`happy_path` scenario gets them.

## Titles and reasons

`title` = `` `${operation}: ${label}` `` where label is: `happy path`; `missing ${subject}`;
`wrong type for ${subject}`; `${subject} outside its allowed values`; `${subject} below its limit`;
`${subject} above its limit`; `bad format for ${subject}`; `no credentials`; `unknown ${param}`;
`read after delete`. `subject` is `inputSubject(ref)` (`body.email`).

`why` names the spec fact, for example `The spec marks body.email as required and declares 400.` or, when blocked,
`The spec marks body.customerId as required but declares no 400 or 422 for this operation.` Keep it one sentence.

## Expected result on the fixture (with all kinds on)

| Operation | happy | missing | type | enum | below | above | format | unauth | not found | after delete | total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| POST /catalog/imports | 1 | 1 | 1 | | | | | 1 | | | 4 |
| POST /customers | 1 | 2 | 2 | 1 | 1 | 1 | 1 | 1 | | | 10 |
| POST /orders | 1 | 2 | 2 | | 1 | | 1 | 1 | | | 8 |
| POST /orders/{orderId}/cancel | 1 | | | | | | | 1 | | | 2 |
| POST /products | 1 | 2 | 2 | | 1 | 1 | | 1 | | | 8 |
| GET /customers/{customerId} | 1 | | | | | | | 1 | 1 | 1 | 4 |
| GET /orders/{orderId} | 1 | | | | | | | 1 | 1 | | 3 |
| GET /products | 1 | | | | 1 | 1 | | | | | 3 |
| GET /products/{productId} | 1 | | | | | | | 1 | | | 2 |
| GET /stores/{storeCode} | 1 | | | | | | | 1 | 1 | | 3 |
| DELETE /customers/{customerId} | 1 | | | | | | | 1 | 1 | | 3 |
| **Total** | | | | | | | | | | | **50** |

Expected `null` statuses: the 6 validation scenarios of `POST /orders` (missing, type, below, format: it declares no
`400`/`422`) and both boundaries of `GET /products`. Eight in all.
`truncated` is `{}`.

## Tasks

### Task 4.1 Checks

- [ ] Failing tests in `assertions.test.ts`:
  - `statusAssertion([201])` → eq 201; `([400, 422])` → in; the 100 codes 200..299 → range.
  - fixture `POST /customers` happy path → `[status eq 201, header content-type contains json, jsonSchema]`, and the
    schema equals `{ type: 'object', required: ['id','email','name'], properties: { id: { type: 'string' }, email:
    { type: 'string' }, name: { type: 'string' }, tier: { type: 'string', enum: ['basic','gold'] } } }`.
  - fixture `DELETE /customers/{customerId}` happy path → only `status eq 204`.
  - `expectedStatus: null` → `[]`. `maxResponseMs: 800` adds `responseTime 800` last.
  - `extractionsFor('POST /customers', analysis)` → `[{ name: 'customerId', from: 'jsonPath', expr: '$.id' }]`;
    `extractionsFor('POST /orders', analysis)` → one `orderId` extraction (two edges, same variable).
  - Every generated assertion list passes `assertionsSchema.parse` (run it over all 50 fixture scenarios).
- [ ] Implement, pass, commit `API Autopilot: checks from the spec`.

### Task 4.2 Scenarios

- [ ] Failing tests in `scenarios.test.ts`:
  - The table above, as counts per operation and kind (build the count map in the test and `toEqual` it).
  - `POST /customers` missing email: `id 'sc:missing_required:POST /customers:body.email'`, `changes
    [{ target: { in: 'body', name: 'email' }, action: 'omit' }]`, `expectedStatus [400]`.
  - `GET /customers/{customerId}` not found: change `set` template `{{$guid}}` on `path.customerId`, `expectedStatus
    [404]`, `usesInputs []`.
  - `POST /orders` happy: `usesInputs [{ body customerId }, { body items[].productId }]`, `expectedStatus [201]`,
    extractions `orderId`.
  - `POST /products` happy `usesInputs` contains `{ in: 'body', name: 'sku' }`; missing sku does not.
  - `settings.kinds: ['happy_path']` gives 11 scenarios.
  - A spec operation with 6 required body fields and constraints on all of them gives exactly 12 scenarios and a
    `truncated` count above 0.
  - Output is sorted by (order index, kind order, id) and `toStrictEqual` across two calls.
- [ ] Implement, pass, commit `API Autopilot: test scenarios from the spec`.

## Done when

`pnpm verify` passes and the fixture table matches.
