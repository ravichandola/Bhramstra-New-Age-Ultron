# Phase 7: Requests and suites

Branch: `feature/api-autopilot-generate`. Size: M. Needs: phases 5 and 6.

**Goal:** turn accepted scenarios into ordinary saved requests and suites, so the existing runners, approval, CI and
history work unchanged. Regenerating is safe: it updates what Autopilot made and keeps what people edited (D7).

## What exists

- `generateTestsFromSpec` in `packages/api-core/src/specHub/generateTests.ts` has `authForOperation` (private) that
  maps a security scheme to a secret reference. **Export it** and reuse it; change nothing else in that file.
- Suite runs (`packages/api-core/src/suites/run.ts`): values kept by extractions go into the `local` scope, which wins
  over the environment and over a request's saved defaults. So a consumer request must **not** carry a default for a
  producer variable: a failed extraction must show as `missing_variable`, not send an empty id.
- `SavedRequestRepository` and `ApiSuiteRepository` in `web/src/application/ports.ts` (create, save with
  `expectedRevision`, outcomes `saved | unchanged | conflict`).

## Interface

```ts
// packages/api-core/src/autopilot/materialize.ts
export function scenarioToRequestContent(
  snapshot: SpecSnapshot, plan: TestPlan, scenarioId: string,
): SavedRequestContent;                                   // throws if the scenario is unknown or blocked

// packages/api-core/src/autopilot/suites.ts
export interface SuiteLayoutStep { stepId: string; scenarioId: string; role: 'setup' | 'test'; onFail: 'stop' | 'continue' }
export interface SuiteLayout { group: string; part: number; name: string; steps: SuiteLayoutStep[] }
export function layoutSuites(snapshot: SpecSnapshot, plan: TestPlan): SuiteLayout[];
export function groupOf(op: SpecOperationSnapshot): string; // first tag, else "Untagged"

// web/src/application/autopilotGenerate.ts
export interface GenerateResult {
  created: number; updated: number; unchanged: number;
  keptEdits: string[];                                    // scenario ids whose request a person edited
  suites: { suiteId: string; name: string; outcome: 'created' | 'saved' | 'unchanged' | 'kept_edits' }[];
  droppedSuites: string[];                                // names of parts no longer needed (left in place)
}
export async function generateFromPlan(
  deps: { savedRequests: SavedRequestRepository; apiSuites: ApiSuiteRepository; testPlans: TestPlanRepository },
  input: { workspaceId: string; opened: OpenedTestPlan; onProgress?: (done: number, total: number) => void },
): Promise<GenerateResult>;
```

## `scenarioToRequestContent` rules

Start from the operation and apply the scenario:

- **URL**: `{{baseUrl}}` + path template, each `{param}` replaced by: the scenario's `set` value for it (a literal is
  URL-encoded; a template is inserted as is), else `{{<variable>}}` with the phase 2 R6 name (edge variable when an
  edge fills it).
- **Query and headers**: every declared query parameter and every header parameter except `authorization` and
  `content-type`. Value: the scenario's `set` value, else the variable for an id-like input (phase 2 R1), else the
  phase 3 valid value as text. `enabled` is true when the parameter is required or the scenario changes it. An `omit`
  change removes the entry.
- **Auth**: `withoutAuth` → `{ type: 'none' }`; else `authForOperation(op, snapshot)`.
- **Body** (only when the operation has request body fields): `buildValidBody(op.requestBodyFields, variables)` where
  `variables` maps each body input filled by an edge or an answer to its variable; then apply changes (`omit` deletes
  the top-level key; `set` replaces it); `renderBody`; mime `op.requestBodyContentType ?? 'application/json'`.
- **Saved variables** (defaults): `baseUrl` = first `http(s)` server, and for each `test_data` question of this
  operation answered with `value`, `{ key: <variable>, value: <answer> }`. Nothing for producer variables, nothing for
  credential names.
- **Checks**: `assertions` = the scenario's assertions; `extractions` = the scenario's extractions (left out when
  empty, as the existing schema expects).
- `settings`: `followRedirects: false, maxRedirects: 0`, timeouts as the existing generator (`5000 / 15000 / 30000`).
- `source`: `{ kind: 'openapi', ref: scenario.id }` (cut to 200 characters). Phase 9 uses this to map back.
- The result must pass `savedRequestContentSchema.parse`; if it does not, throw an `Error` naming the scenario.

## `layoutSuites` rules

1. Included tests: scenarios with status `accepted`.
2. Group them by `groupOf(op)`; groups sorted by name.
3. In a group, sort tests by `(bucket, orderIndex, kindIndex, id)`: bucket 2 for `not_found_after_delete`, 1 for
   scenarios of a `DELETE` operation, 0 otherwise; `orderIndex` = position in `plan.analysis.order`; `kindIndex` =
   position in `SCENARIO_KIND_ORDER`.
4. Setup: for every test, follow each `usesInputs` ref that an edge fills to the producer's happy path, recursively.
   Setup steps are those happy paths that are not tests of this group, sorted by `orderIndex`. They are generated
   even when only `proposed` (but never when `rejected`: phase 5 already blocks such tests).
5. `onFail`: setup → `stop`; a test that has extractions → `stop`; others → `continue`.
6. Split: if setup + tests exceed `AUTOPILOT_LIMITS.stepsPerSuite`, cut the sorted tests into chunks of
   `stepsPerSuite - setupCount` and recompute setup per chunk. If setup alone reaches the limit, throw
   `Error('Setup for group <name> needs more than <limit> steps.')`.
7. Step ids `step-1`, `step-2`, ... per suite. Name: `Autopilot · <spec title> · <group>`, plus ` (part <n>)` when a
   group has more than one part, cut to 200 characters.

## `generateFromPlan` steps

1. `plan = buildTestPlan(...)`, `layouts = layoutSuites(...)`. Needed scenarios = every scenario id in the layouts.
2. Folders: find or create `Autopilot` (root), `<spec title>` under it, `<group>` under that, using
   `savedRequests.tree` and `createFolder`. Remember the spec folder id in `state.materialized.folderId`.
3. For each needed scenario, in layout order (call `onProgress` after each):
   - no mapping, or `open` of the mapped request fails because it was deleted → `create` in the group folder, name =
     scenario title;
   - mapping exists → `save(content, mapping.revision)`: `saved` → store the new revision; `unchanged` → keep;
     `conflict` → keep the person's head, store `head.revision`, add to `keptEdits`.
4. For each layout: definition `{ format: 1, steps: [{ id, requestId, requestRevision, onFail }], data: null }`.
   Existing suite for `(group, part)` in `state.materialized.suites` → `save` with its stored revision (`conflict` →
   leave it, outcome `kept_edits`); otherwise `create`. Parts in the old mapping that are no longer laid out are left
   untouched and listed in `droppedSuites`.
5. Save `state.materialized` with `testPlans.save`. On `conflict`, take the head, put this run's `materialized` into
   the head's state, and save once more. Do this in a `finally`, so a failure halfway still records what was created
   and the next run updates instead of duplicating.

Requests stay sequential (no parallel calls), so revisions stay ordered and the database is not flooded. 500
scenarios is a few hundred calls; the progress bar in phase 8 shows it.

## Expected layout on the fixture

Answers: producer choice `POST /products`, sku `ABC-1234`, storeCode `BLR-01`, `POST /orders` validation `[400]`,
`GET /products` validation `[400]`, 409 rule `{ applies: true, expectedStatus: [409], set: [], note: '' }`. Every
scenario accepted.

- Groups: `Customers`, `Orders`, `Products`, `Stores`.
- `Orders` suite steps, in order (16):

  ```text
  setup  sc:happy_path:POST /customers:                       stop
  setup  sc:happy_path:POST /products:                        stop
  test   sc:happy_path:POST /orders:                          stop
  test   sc:missing_required:POST /orders:body.customerId     continue
  test   sc:missing_required:POST /orders:body.items          continue
  test   sc:invalid_type:POST /orders:body.customerId         continue
  test   sc:invalid_type:POST /orders:body.items              continue
  test   sc:boundary_below:POST /orders:body.items            continue
  test   sc:invalid_format:POST /orders:body.customerId       continue
  test   sc:unauthorized:POST /orders:                        continue
  test   sc:happy_path:POST /orders/{orderId}/cancel:         continue
  test   sc:unauthorized:POST /orders/{orderId}/cancel:       continue
  test   sc:business_rule:POST /orders/{orderId}/cancel:409   continue
  test   sc:happy_path:GET /orders/{orderId}:                 continue
  test   sc:unauthorized:GET /orders/{orderId}:               continue
  test   sc:not_found:GET /orders/{orderId}:path.orderId      continue
  ```

- `Customers` suite ends with the three DELETE scenarios (bucket 1) and then `sc:not_found_after_delete:GET
  /customers/{customerId}:` (bucket 2).

## Tasks

### Task 7.1 `scenarioToRequestContent`

- [ ] Failing tests in `materialize.test.ts` (fixture, answers as above):
  - `POST /orders` happy: URL `{{baseUrl}}/orders`, body exactly the phase 3 rendering, auth `bearer` with
    `{ secret: 'bearer_auth' }`, extractions `[orderId from $.id]`, variables `[{ key: 'baseUrl', value:
    'https://shop.example.test/v1' }]` only (no `customerId`, no `productId`).
  - `POST /customers` missing email: body has no `email` key, first assertion `status eq 400`.
  - `GET /customers/{customerId}` not found: URL `{{baseUrl}}/customers/{{$guid}}`.
  - `GET /stores/{storeCode}` happy: URL `{{baseUrl}}/stores/{{storeCode}}`, variables include
    `{ key: 'storeCode', value: 'BLR-01' }`.
  - `POST /customers` unauthorized: auth `{ type: 'none' }`.
  - `GET /products` boundary above: query `limit=101` enabled.
  - `source.ref` is the scenario id. Every fixture scenario that is not blocked passes `savedRequestContentSchema`.
  - A blocked scenario throws.
- [ ] Implement (export `authForOperation` from `generateTests.ts`), pass, commit `API Autopilot: requests from
  scenarios`.

### Task 7.2 `layoutSuites`

- [ ] Failing tests in `suites.test.ts`: the groups and the 16 `Orders` steps above exactly; the `Customers` tail;
  a group with 150 accepted tests and 2 setup steps gives 2 parts named `... (part 1)` and `... (part 2)`, each at most
  100 steps and each starting with its setup; a scenario that is only `proposed` is not a test but can be a setup step.
- [ ] Implement, pass, commit `API Autopilot: suites in dependency order`.

### Task 7.3 `generateFromPlan`

- [ ] Failing tests in `web/src/application/autopilotGenerate.test.ts` with in-memory fakes of the three repositories
  (reuse fakes from existing tests if a search for `SavedRequestRepository` in `*.test.ts*` finds them; otherwise
  write small ones in `web/src/application/__tests__/autopilotFakes.ts`):
  - first run creates the three-level folder, one request per needed scenario, one suite per layout, and saves the
    mapping;
  - second run with nothing changed: `created 0`, every request `unchanged`, suites `unchanged`;
  - a request edited in the fake between runs (its revision bumped) → `keptEdits` contains its scenario and the suite
    step pins the edited revision;
  - a failure on the 5th `create` still saves the mapping of the first 4 (then rethrows);
  - plan save `conflict` → retried once on the head with the new mapping.
- [ ] Implement, pass, commit `Admin Console: generate requests and suites from a test plan`.

## Done when

`pnpm verify` passes. Nothing in existing Workbench behaviour changed except that `authForOperation` is exported.
