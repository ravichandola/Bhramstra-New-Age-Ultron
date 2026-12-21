# 10 Assertions and extraction

Size: L. Requirements: WB-AST-01 to 04, WB-EXT-04. Release: R2. Branch: `feature/workbench-assertions`.

## What exists

- `RequestDefinition` in the LLD lists `assertions` and `extractions`; the saved format (`savedRequest.ts`) and the
  database check do not carry them. The response viewer has a **Tests** tab placeholder (WB-RES-01).
- The runner returns status, headers, a body preview and timings.

## Goal

A request can carry typed **assertions** (status, header, JSON path value, JSON Schema, response time, body
contains) and **extractions** (a value from a response into a run variable). Each assertion ends as **passed**,
**failed** or **not checked**, never a false pass. Suggested assertions come from a schema, an example or a recorded
response and stay drafts until a person accepts them.

## Non-goals

Scripts (`pm.test`), cross-request control flow, visual diff, performance thresholds across runs.

## Design decisions

1. **Contract** `AssertionSpec` is a discriminated union: `status { op: eq|in|range; value }`,
   `header { name; op: eq|contains|exists|matches; value? }`, `jsonPath { path; op; value? }`,
   `jsonSchema { schema }` (inline, size cap 64 KB, `$ref` to external URLs refused), `responseTime { maxMs }`,
   `bodyContains { text; caseSensitive }`. `ExtractionSpec = { name; from: 'jsonPath'|'header'|'regex'; expr }`.
   Unknown `type` is refused by the schema but the **registry** (below) lets other packages register new types.
2. **Registry** (WB-EXT-04): `packages/api-core/src/assertions/registry.ts` with `register(type, { schema, evaluate })`.
   Built-ins register at import. Evaluate is pure: `(spec, response) => { verdict: 'passed'|'failed'|'not_checked'; actual?; reason? }`.
3. **Not checked, not passed** (WB-AST-03): a truncated body, a non-JSON body for a JSON path, invalid schema, a
   missing header value for `matches` all return `not_checked` with a reason. The summary treats any `not_checked`
   as "needs attention".
4. **JSON path:** pick one library with RFC 9535 behaviour (decide in a short spike; check bundle size, runs in
   browser and Node, no `eval`). Regex extraction uses a safe regex with a step or length cap (no catastrophic
   backtracking: use a linear-time engine or cap input to 64 KB and time-box).
5. **Extraction targets run variables** (a new variable layer above profiles, below request variables); extracted
   values named like credentials are masked in all output and fed to the redactor (`addSecret`, plan 07).
6. **Suggestions** (WB-AST-04) are produced by pure functions from an OpenAPI response schema or a stored response
   (status, content type, keys and types): never invent IDs, messages or values; every suggestion carries its source.
   The UI shows them as dimmed drafts with Accept.
7. **Migration** `<timestamp>_api_saved_request_assertions.sql` extends the saved check (exact keys per type, limits:
   50 assertions, 20 extractions, schema 64 KB) and refuses credential-looking literal values in header assertions.
8. **UI:** the Tests tab on the editor (add rows, types, inline validation) and results in the response viewer
   (verdict icon plus text, never colour only).

## Slices

1. Contracts + registry + evaluators, table-driven tests including every `not_checked` reason.
2. JSON path and schema libraries chosen and wrapped; tests for malicious input (huge, deep, regex bombs).
3. Extraction and variable layer; canary tests for masking.
4. Migration + PGlite tests.
5. Console editor and results; Testing Library + keyboard.
6. Suggestions from OpenAPI examples (importer keeps `source.ref`) and from the last response.
7. Docs.

## Acceptance

- Given a body truncated at the cap, when a JSON path assertion runs, then the verdict is not checked and the
  reason says "body truncated".
- Given an extraction `token` from `$.access_token`, then the next request can use `{{token}}` and the value is masked
  in history.
- Given another package registers `leaksSecret`, then the engine runs it without changes to core.
