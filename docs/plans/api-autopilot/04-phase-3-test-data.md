# Phase 3: Test data

Branch: `feature/api-autopilot-test-data`. Size: S. Needs: phase 1. Can run beside phase 2.

**Goal:** a valid value for any field or parameter the spec describes well enough, a list of invalid values with what
each one breaks, and `null` (a question later) when the spec does not say enough.

## Interface

```ts
// packages/api-core/src/autopilot/testData.ts
export type FieldLike = Pick<SpecField,
  'name' | 'type' | 'required' | 'format' | 'enumValues' | 'example' | 'defaultValue' | 'children' |
  'minimum' | 'maximum' | 'exclusiveMinimum' | 'exclusiveMaximum' | 'minLength' | 'maxLength' |
  'pattern' | 'minItems' | 'maxItems' | 'readOnly'>;            // a SpecParam fits too (no children)

export type InvalidKind = 'invalid_type' | 'invalid_enum' | 'boundary_below' | 'boundary_above' | 'invalid_format';
export interface InvalidValue { kind: InvalidKind; value: JsonValue; label: string } // label: "0 (below minimum 1)"

export function validValue(field: FieldLike): DataValue | null;
export function invalidValues(field: FieldLike): InvalidValue[];
/** The minimal valid JSON body. `variables` maps an input name ("customerId", "items[].productId") to a variable. */
export function buildValidBody(
  fields: readonly SpecField[],
  variables: Readonly<Record<string, string>>,
): { body: Record<string, BodyNode>; missing: string[] };          // missing: field names validValue gave null for
export type BodyNode = DataValue | { kind: 'object'; fields: Record<string, BodyNode> } | { kind: 'array'; items: BodyNode[] };
export function renderBody(body: Record<string, BodyNode>): string; // JSON text, 2-space indent, see below
```

## Rules for `validValue` (first that applies wins)

1. `isCredentialName(field.name)` → `{ kind: 'variable', name: field.name }` (phase 5 asks the person to set it in the
   environment; the value is never in the plan).
2. `enumValues` non-empty → literal `enumValues[0]`, typed (number for `integer`/`number` if it parses).
3. `example` set → literal, typed like the existing `safeSampleValue` in `specHub/generateTests.ts` does.
4. `defaultValue` set → literal, typed the same way.
5. By `format` (strings): `email` → template `qa+{{$guid}}@example.test`; `uuid` → template `{{$guid}}`;
   `date-time` → `2026-01-01T00:00:00Z`; `date` → `2026-01-01`; `uri`/`url` → `https://example.test/autopilot`;
   `ipv4` → `192.0.2.10`; `ipv6` → `2001:db8::10`; `hostname` → `example.test`.
6. `pattern` set (and nothing above applied) → `null`. A regex is not reversed into a value.
7. By `type`:
   - `integer`: lower bound `lo` = `minimum`, or `exclusiveMinimum + 1`, else 1; capped by `maximum` (or
     `exclusiveMaximum - 1`): value `min(lo, upper)`. No bounds → 1.
   - `number`: same with step 1 (exclusive bounds: `+ 0.01`/`- 0.01`). No bounds → 1.
   - `string`: `'sample'` padded with `x` or cut to length `L = clamp(6, minLength ?? 0, maxLength ?? Infinity)`.
   - `boolean` → `true`.
   - `array` → `{ kind: 'array' }` handled by `buildValidBody`; for a parameter, the child value's text.
   - `object` → handled by `buildValidBody`.
   - anything else → `null`.

`example.test` and `192.0.2.0/24` are reserved for tests, so a generated value can never hit a real address.

## Rules for `buildValidBody`

- Include only `required` fields of each object; if an object has **no** required fields, include all of its fields.
  Skip `readOnly` fields.
- A field whose path (same naming as phase 2: `items[].productId`) is in `variables` becomes `{ kind: 'variable' }`.
- An array has `max(minItems ?? 1, 1)` items, each built from `children` (an object) or one child value.
- `missing` lists every path where `validValue` returned `null` (the node is left out of `body`).

`renderBody` writes JSON; a `variable` node for an `integer`/`number`/`boolean` field is written **unquoted**
(`"productId": {{productId}}`), otherwise quoted (`"customerId": "{{customerId}}"`); a `template` is always quoted.
To know the type, `BodyNode` variable nodes carry the field type: add `fieldType?: string` to the variable node when
building.

## Rules for `invalidValues` (in this order; skip a kind that does not apply)

| Kind | When | Value |
| --- | --- | --- |
| invalid_type | always | `string` → `12345`; `integer`/`number` → `"not-a-number"`; `boolean` → `"not-a-boolean"`; `object` → `"not-an-object"`; `array` → `"not-an-array"` |
| invalid_enum | `enumValues` non-empty | `"__not_in_enum__"` |
| boundary_below | `minimum` → `minimum - 1` (`integer`) or `minimum - 0.01` (`number`, rounded to 2 places); `exclusiveMinimum` → that value; `minLength > 0` → string of `minLength - 1` `x`; `minItems > 0` → array of `minItems - 1` valid items | as stated |
| boundary_above | `maximum` → `+ 1` / `+ 0.01`; `exclusiveMaximum` → that value; `maxLength` → `maxLength + 1` `x`; `maxItems` → `maxItems + 1` valid items | as stated |
| invalid_format | `format` in `email`, `uuid`, `date-time`, `date` | `"not-an-email"`, `"not-a-uuid"`, `"not-a-date-time"`, `"not-a-date"` |

When both `minimum` and `minLength` exist (bad spec), produce one `boundary_below` from `minimum`. Credential-named
fields get no invalid values (they are auth; phase 4 covers auth with `unauthorized`).

## Tasks

### Task 3.1 `validValue` and `invalidValues`

- [ ] Failing tests in `testData.test.ts` with inline fields:
  - `{ name: 'tier', type: 'string', enumValues: ['basic','gold'] }` → literal `'basic'`.
  - `{ name: 'email', type: 'string', format: 'email' }` → template `'qa+{{$guid}}@example.test'`.
  - `{ name: 'sku', type: 'string', pattern: '^[A-Z]{3}-[0-9]{4}$' }` → `null`.
  - `{ name: 'sku', type: 'string', pattern: '...', example: 'ABC-1234' }` → literal `'ABC-1234'`.
  - `{ name: 'quantity', type: 'integer', minimum: 1, maximum: 50 }` → literal `1`.
  - `{ name: 'price', type: 'number', minimum: 0.01, maximum: 100000 }` → literal `0.01`.
  - `{ name: 'n', type: 'integer', exclusiveMinimum: 5 }` → literal `6`.
  - `{ name: 'name', type: 'string', minLength: 1, maxLength: 3 }` → literal `'sam'`; `minLength: 10` → `'samplexxxx'`.
  - `{ name: 'password', type: 'string' }` → variable `'password'`.
  - invalid values for `{ name: 'name', type: 'string', minLength: 1, maxLength: 100 }` →
    kinds `['invalid_type','boundary_below','boundary_above']`, values `12345`, `''`, a 101-character string.
  - invalid values for `price` above → `[invalid_type "not-a-number", boundary_below 0, boundary_above 100000.01]`.
  - invalid values for `{ name: 'customerId', type: 'string', format: 'uuid' }` → `invalid_type`, `invalid_format "not-a-uuid"`.
- [ ] Implement, pass, commit `API Autopilot: valid and invalid values from a schema`.

### Task 3.2 `buildValidBody` and `renderBody`

- [ ] Failing tests on the fixture:
  - `POST /orders` with `variables = { customerId: 'customerId', 'items[].productId': 'productId' }` renders exactly:

    ```json
    {
      "customerId": "{{customerId}}",
      "items": [
        {
          "productId": {{productId}},
          "quantity": 1
        }
      ]
    }
    ```

    and `missing` is `[]`.
  - `POST /products` with no variables: `missing` is `['sku']`, body has `price: 0.01` only.
  - `POST /customers`: body keys `['email', 'name']` (tier is optional), email is the template, name is `'sample'`.
- [ ] Implement, pass, commit `API Autopilot: build a valid request body`.

## Done when

`pnpm verify` passes. Functions exported from `autopilot/index.ts`. No randomness: `{{$guid}}` is text in the output,
resolved only when a request runs.
