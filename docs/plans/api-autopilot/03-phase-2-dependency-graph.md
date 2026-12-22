# Phase 2: Dependency graph

Branch: `feature/api-autopilot-dependencies`. Size: M. Needs: phase 1.

**Goal:** for every operation, know which inputs come from another operation's response, in what order operations
must run, and which inputs nobody produces or more than one operation could produce.

## Interface

```ts
// packages/api-core/src/autopilot/dependencies.ts
export function analyzeDependencies(
  snapshot: SpecSnapshot,
  choices?: Readonly<Record<string, OperationKey | 'none'>>, // questionId of a producer_choice -> chosen producer
): DependencyAnalysis;
export function consumerInputs(op: SpecOperationSnapshot): InputRef[];   // exported for tests and phase 4
export function singularResource(pathTemplate: string): string | null;  // exported for tests
export function pointerToJsonPath(pointer: string): string | null;      // "$response.body#/id" -> "$.id"
```

`choices` is how answers to `producer_choice` questions (phase 5) feed back: the chosen candidate becomes an edge;
`'none'` turns the input into an unresolved one. The question id is
`questionId('producer_choice', operation, target.name)`.

## Rules (these are the spec of the function)

**R1. Inputs of an operation** (`consumerInputs`), in this order:

1. every path parameter (`in: 'path'`);
2. query parameters whose name matches `ID_NAME`;
3. request body fields, walking objects and arrays (array children are named `parent[].child`), whose last segment
   matches `ID_NAME`.

`ID_NAME = /^(.+?)(Id|ID|_id)$/` (a prefix and then `Id`, `ID` or `_id`). Fields with `readOnly: true` are skipped.

**R2. Producers.** An operation is a producer when its method is `POST` and its first success response (`201` if
declared, else the lowest declared `2xx` exact code) has top-level `fields`. Its outputs are those top-level field
names. Every operation, whatever its method, can also produce through `links` (R3).

**R3. Candidates for one input `N`** of consumer `C` (never `C` itself):

- *explicit*: a response of producer `P` has a link with `operationId === C.operationId` and a parameter named `N`
  whose value converts with `pointerToJsonPath`. jsonPath = the converted value.
- *strong, same name*: `P`'s outputs contain a field named exactly the last segment of `N`. jsonPath `$.<that name>`.
- *strong, resource id*: `P`'s outputs contain `id`, and `singularResource(P.pathTemplate)` equals the `ID_NAME`
  prefix of `N` compared case-insensitively with `-` and `_` removed. jsonPath `$.id`.
- *strong, parent collection*: `N` is a path parameter, `C.pathTemplate` is `P.pathTemplate + '/{' + N + '}'` (or
  starts with that plus `/`), and `P`'s outputs contain `id`. jsonPath `$.id`. This also covers a plain `{id}`.

When one producer gives more than one candidate for the same input, keep one: explicit, then same name, then resource
id, then parent collection.

**R4. Choosing.**

1. If `choices` has an entry for this input: use the chosen candidate, or mark unresolved for `'none'`.
2. Any explicit candidates: one → edge; several → ambiguous.
3. Strong candidates: one producer → edge. Several: if exactly one is the **parent collection** of the consumer
   (`C.pathTemplate` starts with `P.pathTemplate + '/'`), it wins; otherwise ambiguous.
4. No candidate → unresolved (`example` = the parameter's or field's spec example, if any, shown later as a hint).

`singularResource("/catalog/imports") === "import"`: take the last path segment that is not `{...}`, lower-case it,
`ies` → `y`, else drop one trailing `s` when the word is longer than 3 letters. `null` for `/`.

**R5. Order.** Kahn's topological sort over the edges with a priority queue keyed by
`(METHOD_RANK[method], pathTemplate)` using plain `<` string comparison. DELETE operations are taken out first and
appended at the end in the same key order. Operations still left when the queue empties are in a cycle: put them in
`cycles` (sorted by key) and append them to `order` (before the DELETEs) in key order.

**R6. Variable name** of an edge: the last segment of `target.name` (`items[].productId` → `productId`). When that
segment is exactly `id`, use `` `${singularResource(from.pathTemplate)}Id` `` in camelCase (`/pets` → `petId`), so two
`{id}` parameters of different resources never share a variable in one suite. Unresolved and ambiguous inputs use the
same naming with the consumer's path.

**R7. Output** is fully sorted: `edges` by `id`, `unresolved` and `ambiguous` by `(operation, target.name)`,
candidates by `from`. `reason` texts:

- explicit: `` `The spec links ${from} to ${to} for ${N}.` ``
- strong: `` `${from} returns ${jsonPath}, which looks like the ${N} that ${to} needs.` ``

## Expected result on the fixture

Edges (all `jsonPath: '$.id'`):

| from | to | target | strength |
| --- | --- | --- | --- |
| POST /customers | DELETE /customers/{customerId} | path:customerId | strong |
| POST /customers | GET /customers/{customerId} | path:customerId | strong |
| POST /customers | POST /orders | body:customerId | strong |
| POST /orders | GET /orders/{orderId} | path:orderId | explicit |
| POST /orders | POST /orders/{orderId}/cancel | path:orderId | strong |
| POST /products | GET /products/{productId} | path:productId | strong |

Ambiguous: `POST /orders` input `body:items[].productId`, candidates `POST /catalog/imports` (`$.productId`, same
name) and `POST /products` (`$.id`, resource id). Neither is a parent of `/orders`.

Unresolved: `GET /stores/{storeCode}` input `path:storeCode`, `example: 'BLR-01'`.

Order:

```text
POST /catalog/imports, POST /customers, POST /orders, POST /orders/{orderId}/cancel, POST /products,
GET /customers/{customerId}, GET /orders/{orderId}, GET /products, GET /products/{productId},
GET /stores/{storeCode}, DELETE /customers/{customerId}
```

## Tasks

### Task 2.1 Helpers

- [ ] Failing tests in `dependencies.test.ts`: `singularResource` for `/customers` → `customer`, `/catalog/imports` →
  `import`, `/categories` → `category`, `/bus` → `bus`, `/orders/{orderId}/cancel` → `cancel`, `/` → `null`.
  `pointerToJsonPath('$response.body#/id')` → `$.id`; `'$response.body#/data/0/id'` → `$.data[0].id`;
  `'$response.body#/a~1b'` → `$['a/b']`; `'$request.path.id'` → `null`. `consumerInputs` of fixture `POST /orders`
  → `[{ in: 'body', name: 'customerId' }, { in: 'body', name: 'items[].productId' }]`.
- [ ] Implement, pass, commit.

### Task 2.2 `analyzeDependencies`

- [ ] Failing tests: the three fixture tables above, exactly (`toEqual`); with
  `choices = { 'q:producer_choice:POST /orders:items[].productId': 'POST /products' }` there is an edge
  `POST /products -> POST /orders @ body:items[].productId` (`jsonPath '$.id'`), `ambiguous` is empty, and
  `order.indexOf('POST /products') < order.indexOf('POST /orders')`; with the choice `'none'` the input moves to
  `unresolved`. A two-operation cycle (write a tiny inline snapshot where A's response feeds B and B's feeds A through
  same-name fields) lands in `cycles` and both still appear once in `order`. A spec with 0 operations gives empty
  arrays. Calling twice gives `toStrictEqual` results (stable).
- [ ] Implement, pass. Performance guard test: a generated snapshot with 200 operations
  (`SPEC_HUB_LIMITS.maxOperations`) finishes in under 500 ms.
- [ ] Commit `API Autopilot: find which operation feeds which`.

## Done when

`pnpm verify` passes and the fixture results match the tables. Export `analyzeDependencies` from
`packages/api-core/src/autopilot/index.ts`.
