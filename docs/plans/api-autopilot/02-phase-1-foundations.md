# Phase 1: Foundations

Branch: `feature/api-autopilot-foundations`. Size: M. Needs: nothing.

**Goal:** the shared contracts, the spec details later phases need (value limits and `links`), run-time unique
values, and the fixture every later test uses.

## What exists

- `packages/api-contracts/src/specHub.ts`: `SpecField` has `name, type, required, nullable, format, description,
  enumValues, example, children`. No min/max, length, pattern, default or `readOnly`. `SpecResponse` has no `links`.
- `packages/api-core/src/specHub/normalize.ts`: `normalizeOpenApiSpec(doc: Obj): SpecSnapshot | null`; fields are
  built in `extractOwnProperties` (around line 114); responses later in the file.
- `packages/api-core/src/variables.ts`: `createTemplateResolver(options)` supports `{{$name}}` only through
  `options.dynamic`. No caller passes it, so `{{$guid}}` fails today with `unknown_dynamic_variable`.

## Task 1.1 Contracts

**Files:** create `packages/api-contracts/src/autopilot.ts`, `packages/api-contracts/src/autopilot.test.ts`; modify
`packages/api-contracts/src/index.ts` (export everything new).

Implement every schema and type in [01 Architecture and contracts](./01-architecture-and-contracts.md), section
"Shared contracts". Schema names: the type name in camelCase plus `Schema` (`dependencyEdgeSchema`,
`scenarioSchema`, `questionSchema`, `answerSchema`, `storedAnswerSchema`, `testPlanStateSchema`,
`aiSuggestionsSchema`, ...). `answerSchema` is a `z.discriminatedUnion('type', ...)`.

- [ ] Write failing tests in `autopilot.test.ts`:
  - `operationKeySchema` accepts `"POST /orders"` and `"GET /"`, refuses `"post /orders"`, `"POST orders"`, `"POST"`.
  - `answerSchema` accepts `{ type: 'status_codes', codes: [400, 422] }`, refuses `codes: []`, `codes: [99]`,
    eleven codes.
  - `answerSchema` refuses `{ type: 'value', value: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' }` (credential literal) and
    a 2001-character value.
  - `testPlanStateSchema` refuses a state whose JSON is over `AUTOPILOT_LIMITS.planStateBytes`, and refuses
    `extraQuestions` longer than `AUTOPILOT_LIMITS.extraQuestions`.
  - `aiSuggestionsSchema` refuses 41 suggestions and a `question` of 401 characters, and refuses any extra key
    (`expectedStatus` on a suggestion must fail: strict object). This test pins decision D1.
  - `SCENARIO_KIND_ORDER` equals the 11 kinds in the order listed in the contracts.
- [ ] Run `pnpm exec vitest run packages/api-contracts/src/autopilot.test.ts`: fails (module missing).
- [ ] Implement. `AUTOPILOT_LIMITS.stepsPerSuite` is `SUITE_LIMITS.steps` imported from `./suite.ts`.
- [ ] Run the test: passes. Commit `API Autopilot: shared contracts`.

## Task 1.2 Spec value limits and links

**Files:** modify `packages/api-contracts/src/specHub.ts`, `packages/api-core/src/specHub/normalize.ts`; test in
`packages/api-core/src/specHub/normalize.test.ts` (add cases; create the file if it does not exist).

Add optional keys (all optional, so specs already stored in browser storage still parse):

```ts
// SpecField and SpecParam both get:
minimum?: number; maximum?: number; exclusiveMinimum?: number; exclusiveMaximum?: number;
minLength?: number; maxLength?: number; pattern?: string /* max 500 */; minItems?: number; maxItems?: number;
defaultValue?: string /* formatted like example */; readOnly?: boolean; writeOnly?: boolean;
// SpecParam also gets: format?: string (max 60)
// SpecResponse gets:
links?: { name: string; operationId?: string; parameters: Record<string, string> }[] // max 20, values max 300
```

In the normaliser: read these keywords from the property schema after `$ref` resolution. OpenAPI 3.0 boolean
`exclusiveMinimum: true` means "the `minimum` is exclusive": convert it to `exclusiveMinimum: <minimum>` and drop
`minimum`. A non-finite or non-number value is ignored. For array fields, `minItems`/`maxItems` come from the array
schema itself. `links` are read from each response object (`response.links`), resolving a local `$ref`; only
`operationId` links are kept (`operationRef` is ignored, D9).

- [ ] Write failing tests that normalise `fixtures/shop.openapi.json` (load it through the fixture helper of task 1.4,
  or write task 1.4 first) and assert:
  - `POST /customers` body field `name` has `minLength: 1, maxLength: 100`; `email` has `format: 'email'`.
  - `POST /products` body field `sku` has `pattern: '^[A-Z]{3}-[0-9]{4}$'`; `price` has
    `minimum: 0.01, maximum: 100000`.
  - `POST /orders` body field `items` has `minItems: 1`; its child `quantity` has `minimum: 1, maximum: 50`.
  - `GET /products` query parameter `limit` has `minimum: 1, maximum: 100`.
  - `POST /orders` response `201` has `links: [{ name: 'GetOrder', operationId: 'getOrder', parameters:
    { orderId: '$response.body#/id' } }]`.
  - A 3.0 schema `{ type: 'integer', minimum: 5, exclusiveMinimum: true }` gives `exclusiveMinimum: 5` and no
    `minimum`.
  - A snapshot saved before this change (copy one from an existing normaliser test) still passes
    `specSnapshotSchema.parse`.
- [ ] Run: fails. Implement. Run: passes. Run `pnpm exec vitest run packages/api-core/src/specHub web/src/domain`
  to make sure nothing else broke. Commit `Spec Hub: keep value limits and response links from a spec`.

## Task 1.3 Built-in dynamic variables

**Files:** modify `packages/api-core/src/variables.ts`; test in `packages/api-core/src/variables.test.ts`.

```ts
export const BUILTIN_DYNAMIC_VARIABLES: ReadonlyMap<string, () => string>;
// '$guid'      -> crypto.randomUUID()
// '$timestamp' -> String(Math.floor(Date.now() / 1000))
// '$randomInt' -> String(Math.floor(Math.random() * 1001))   // 0..1000, as Postman
```

`createTemplateResolver` uses `options.dynamic ?? BUILTIN_DYNAMIC_VARIABLES`. A caller that passes its own map keeps
full control (tests rely on that).

- [ ] Failing tests: `{{$guid}}` resolves to a string matching the UUID v4 regex and two calls differ;
  `{{$timestamp}}` is digits within 5 seconds of now; `{{$randomInt}}` is an integer 0..1000; `{{$nope}}` still throws
  `CompileFailure` with `unknown_dynamic_variable`; a custom `dynamic` map replaces the built-ins (its `$guid` wins and
  `$timestamp` is then unknown).
- [ ] Implement, run `pnpm exec vitest run packages/api-core`. Commit `Workbench: {{$guid}}, {{$timestamp}} and
  {{$randomInt}} in requests`.
- [ ] Add one line about the three variables to the variables section of `docs/Workbench/README.md` (search
  "variable").

## Task 1.4 Keys, fixture and package wiring

**Files:** create `packages/api-core/src/autopilot/keys.ts`, `keys.test.ts`, `index.ts`,
`__fixtures__/shop.openapi.json` (copy of [fixtures/shop.openapi.json](./fixtures/shop.openapi.json), unchanged),
`__fixtures__/shop.ts`; modify `packages/api-core/src/index.ts`.

```ts
// keys.ts
export function operationKey(op: { method: string; pathTemplate: string }): OperationKey; // "POST /orders"
export function parseOperationKey(key: OperationKey): { method: SpecMethod; pathTemplate: string };
export function scenarioId(kind: ScenarioKind, operation: OperationKey, subject?: string): string;
export function questionId(kind: QuestionKind, operation: OperationKey, subject: string): string;
export function inputSubject(ref: InputRef): string;                // "body.email", "path.customerId"
export function stableHash(text: string): string;                   // 16 hex chars, FNV-1a 64 or similar, pure
export const METHOD_RANK: Readonly<Record<SpecMethod, number>>;      // POST 0, GET 1, PUT 2, PATCH 3, DELETE 4, HEAD 5, OPTIONS 6
// __fixtures__/shop.ts
export function shopSnapshot(): SpecSnapshot; // JSON.parse the file, normalizeOpenApiSpec, throw if null
```

- [ ] Failing tests: `operationKey({ method: 'POST', pathTemplate: '/orders' }) === 'POST /orders'`;
  `parseOperationKey` round-trips; `scenarioId('missing_required', 'POST /customers', 'body.email') ===
  'sc:missing_required:POST /customers:body.email'`; `scenarioId('happy_path', 'GET /products')` ends with `':'`;
  `stableHash('a') === stableHash('a')` and `!== stableHash('b')`, length 16; `shopSnapshot().operations.length === 11`.
- [ ] Implement, run, commit `API Autopilot: operation keys and the shop fixture`.

## Done when

- `pnpm verify` passes; every new export has a test.
- No behaviour of the existing Generate tests tab, importer or Spec Hub changed (their tests pass unchanged).
