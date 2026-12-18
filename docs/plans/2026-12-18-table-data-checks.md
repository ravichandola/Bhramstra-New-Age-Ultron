# Table and grid data checks: design

Size: L · Status: implemented (slices 1-12)

## Problem

Testers record flows that create, edit, filter, sort or delete records. A checkpoint today looks at one element
(`visible`, `text_equals`, `count` and the rest). The workarounds break when rows move. So a tester cannot say:

- "the row for INV-001 now shows Paid"
- "every Status cell says Active after the filter"
- "INV-009 is gone after delete"
- "Amount is sorted from high to low"

These are the point of most data-heavy test cases, so they end up as manual steps. The checks are wanted both where
the tester records (side panel) and in the Admin Console test-case editor.

## Goals and non-goals

- From the side panel a tester clicks a table and adds one of five checks: **row count** (with an operator),
  **row exists / row missing**, **cell value**, **column rule** (every, some or no rows), **column sorted**.
  It is evaluated on the page at once (pass or fail), like other checkpoints.
- Works on native `<table>` first, then ARIA `role=table/grid/treegrid`, then div, flex and CSS-grid tables from
  component libraries (AG Grid, MUI DataGrid, Angular Material `mat-table`, PrimeNG, ngx-datatable, TanStack/React
  Table, Ant Design, Bootstrap). A manual "pick the header row and one data row" fallback covers the rest.
- A row is found by a business value in a chosen key column, not by position, so the check survives sorting and new rows.
- The same check runs the same way in the side panel, exported Playwright, companion replay and suite runs, and runs
  started from the console. A failure names the row, column, expected and actual value.
- In the console a reviewer edits a recorded table check and adds a new one on any table the recording captured.
- Old test cases, revisions, exports and runs behave exactly as before.
- Non-goal (v1): clicking through pagination. Aggregate checks see the current page and say so.
- Non-goal (v1): grids spread across shadow roots (Vaadin Grid) and canvas grids; they are detected and refused with a message.
- Non-goal (v1): table checks as If conditions, as data-row outcomes, or with values from data rows. The model allows them later.
- Non-goal: storing the table's data. Only the values the tester chose are kept.

## Constraints

- MV3 worker: picking and evaluating go panel ↔ content script directly; no state in the worker.
- Everything is a field on the step and checkpoint: Dexie (optional fields, no version bump) and the JSONB `steps` column.
- One runtime in many places: the content script and `locator.evaluate()` inside a generated spec. It is one
  self-contained function emitted with `.toString()`. The side panel bundle is minified, so a spec exported from the
  panel holds the helper as minified code; specs built by the companion stay readable.
- Console layers: domain imports only `shared-kernel`; shared code arrives through `web/src/shared-kernel/testCases.ts`.
- The console can only offer tables whose column list was captured in a recording (v1: a table checkpoint recorded in the extension).
- A check runs in the frame where it was recorded (`sourceFrameId`, `frameSelector`, `locator.frames`).
- No new feature-access switch: table checks are part of Record and Review.

## Approach

One new check kind `'table'` with a structured `table` payload on the checkpoint and the step. `assertValue` holds a
readable summary (labels, Markdown, search, diffs) and is never used to evaluate.

1. **Detection, at authoring only** (`src/tables/detect.ts`). From the clicked element, first match wins: the closest
   `[role=table|grid|treegrid]`; else the closest `<table>` not `role=presentation|none` (with a sibling header table
   within 3 ancestors of the same column count, for Ant Design and PrimeNG); else a structural guess (nearest ancestor
   within 8 levels with at least 3 same-shaped sibling rows of at least 2 equal cells; generated `css-*`/hash classes
   ignored; a `display:grid` container with flat children is split by its `grid-template-columns` count); else
   "Couldn't read a table here" and a **Pick header and a row** button (two clicks; `rowSelector`/`cellSelector` are
   derived relative to their lowest common ancestor). Structural and manual tables store the selectors found, so replay never guesses.
2. **Reading the table** (`src/tables/runtime.ts`, a self-contained `tableRuntime()` returning `{ readTable, evaluate, run }`).
   Native: rows from `table.rows` (nested tables excluded), `colspan` expanded, `rowspan` filled down. ARIA: rows whose
   closest grid is this root, `columnheader` rows as headers, `aria-colindex` for position, rows sharing an
   `aria-rowindex` merged (AG Grid pinned columns). Column keys: `col-id`, `data-field`, `mat-column-X`/`cdk-column-X`,
   `data-col`. Cell text: `innerText` else `textContent`, NBSP/thin spaces/zero-width removed, whitespace collapsed; a
   cell with one form control uses its value; an icon-only cell uses `aria-label`/`title`. A single cell spanning all
   columns ("No data") is not a row. `aria-busy="true"` or an inner `role=progressbar` gives `pending`.
   Limits: 5,000 rows, 100 columns, 500 characters per cell.
3. **Finding the row** (`src/tables/suggest.ts`, reusing the `rowKey.ts` rules). First a column whose value is unique and
   stable; then a row attribute (`data-row-id`, `row-id` not a short number, `data-row-key`, `data-id`); last the row
   position, flagged fragile. A visible business value is preferred over an internal id.
4. **Matching columns on replay:** by key, then by normalised header name (case-insensitive, sort arrows and button
   text removed). Never by position alone unless there is no header (fragile).
5. **Evaluation** (`evaluate(model, check)`, pure) returns `{ status: 'pass'|'fail'|'pending', message, failures: up to 5 × {row, column, expected, actual} }`.
6. **Numbers and sorting:** parsed with the locale captured when recording (`documentElement.lang`, else
   `navigator.language`) via `Intl.NumberFormat.formatToParts`; currency symbols and `%` removed; `−` and `(1,234)`
   negative. Text sorted with `Intl.Collator(locale, {numeric: true, sensitivity: 'base'})`. Dates only when ISO or
   `Date.parse` can read them. Empty cells are ignored when sorting.
7. **Virtualised and paginated grids.** A table is "partial" when `aria-rowcount` exceeds the rows read, a scroll container
   inside holds more than 1.5 screens, or a paginator sits next to it. Row exists / missing / cell checks scroll the
   grid's own container top to bottom in replay (80% of a screen per step, at most 200 steps or 10 s, position restored).
   Row count uses `aria-rowcount` minus header rows when given. Otherwise row count, column rule and sorted run on the
   rows on the page only, are stored with `scope: 'rendered'`, and the panel, export comment and report say
   "rows on the page only". Pagination is never clicked.
8. **Export:** `checkpointLines` writes `await checkTable(<root locator>, <JSON spec>, <timeout>)` for `kind === 'table'`,
   and the helper once per spec. On failure the runtime scrolls the failing cell into view and outlines it with the
   system colour `Highlight` (not a hex literal, so `lint:design` stays green).
9. **Console:** `TableCheckEditor` edits `step.table` using the stored column list. **Add table check** creates a step
   with no action, built on a table from the recording; `planTestCase` places it in order like If steps.

Playwright shape:

```ts
type TableResult = { status: 'pass' | 'fail' | 'pending'; message: string };
// Generated from Bhramastra src/tables/runtime.ts. Runs inside the page; do not edit.
const BHRAMASTRA_TABLE = (root, spec) => (/* tableRuntime.toString() */)().run(root, spec);
async function checkTable(table: Locator, spec: object, timeout = 5000): Promise<void> { /* count === 1, poll evaluate until pass */ }
await checkTable(page.getByRole('grid', { name: 'Invoices' }), { /* spec JSON */ });
```

## Alternatives considered

| Option | Why not |
| --- | --- |
| Several kinds (`table_row_count`, `table_cell`, …) | Every element dropdown fills with kinds needing different inputs; the DB and companion lists change per kind. One kind with a payload is one change. |
| JSON in `assertValue` under an existing kind | Old code would run it as a text check and give wrong results. A new kind makes old code refuse it. |
| Read the table in the page, evaluate in Node | The spec is standalone and cannot import Bhramastra code; whole tables would cross CDP. |
| Hand-written helper strings in `exportService` | Two copies of a complex reader drift. One function plus a self-containment test is safer. |
| Generated source file with a freshness test | Readable panel exports, but another build step. Fallback if minified exports are a problem. |
| The locator engine's `row` step | Matches text in any cell; scoping the key to a column is exact and lets the message name the column. |
| Framework adapters (AG Grid API, MUI apiRef) | Depend on internals and versions. ARIA plus structure covers the listed libraries. |
| Click through pagination | Changes app state; no generic safe "next" control. Deferred, labelled "current page only". |

## Data and interfaces

`src/tables/types.ts` (DOM-free):

```ts
export interface ColumnRef { name: string; key?: string; index?: number /* hint only */ }
export type RowRef =
  | { by: 'cell'; column: ColumnRef; value: string }
  | { by: 'attr'; attr: 'data-row-id' | 'row-id' | 'data-row-key' | 'data-id'; value: string }
  | { by: 'index'; value: number }; // fragile
export type Cmp = 'eq' | 'gt' | 'gte' | 'lt' | 'lte';
export type TableMatch =
  | { op: 'equals' | 'contains'; value: string; ignoreCase?: boolean }
  | { op: 'matches'; pattern: string; ignoreCase?: boolean } // at most 200 chars, must compile
  | { op: 'number'; cmp: Cmp; value: number }
  | { op: 'empty' | 'notEmpty' };
export type TableCheck =
  | { type: 'rowCount'; cmp: Cmp; value: number }
  | { type: 'row'; row: RowRef; present: boolean }
  | { type: 'cell'; row: RowRef; column: ColumnRef; match: TableMatch }
  | { type: 'column'; column: ColumnRef; quantifier: 'every' | 'some' | 'none'; match: TableMatch }
  | { type: 'sorted'; column: ColumnRef; direction: 'asc' | 'desc'; as: 'text' | 'number' | 'date' };
export interface TableSpec {
  version: 1;
  source: 'native' | 'aria' | 'structural' | 'manual';
  layout?: { rowSelector: string; cellSelector: string; headerSelector?: string; chunk?: number };
  columns: ColumnRef[];   // header names and keys at record time: no cell data
  locale?: string;
  scope: 'all' | 'rendered';
  fragile?: boolean;
  check: TableCheck;
}
```

- `CheckpointKind` gains `'table'` (label "Table check"). New `ELEMENT_CHECKPOINT_KINDS` (all kinds except `'table'`) feeds the generic dropdowns; `kindNeedsValue('table')` stays false.
- `CheckpointItem.table?` and `NewCheckpointInput.table?`; the table's own locator goes in the existing `locator`/`selector`. `TestCaseStep.table?`; `target` holds the root selector, `assertValue = describeTableCheck(spec)`.
- Invariant: `table` is read only when `assertion === 'table'`; `withAssertion(step, kind)` drops it when the kind changes.
- `isAutomatedCheck(step)` (`src/testcase/checks.ts`) replaces the inline `!kindNeedsValue || value` tests in `planTestCase`, `coverage.ts` and `submitBlocker`.
- Messages: `BHRAMASTRA_ENTER_TABLE_PICKER` (optional `{ manual: true }`), `BHRAMASTRA_TABLE_PICKED` (selector, locator, source, layout, columns, samples held in memory only, partial flags, locale, warnings, or `{ error }`), and `BHRAMASTRA_EVALUATE_CHECKPOINT` gains `table?`.
- Companion: `/v1/health` adds `capabilities: ['table-checks']`; `server/scan/suite/validate.ts` accepts `'table'` only with a valid payload of at most 20,000 characters of JSON.
- **Database:** a migration is needed. `private.validate_case_for_submit` lists the allowed check kinds by name. New `supabase/migrations/20261224090000_table_checks.sql` (`create or replace`): allow `'table'`; for it require `jsonb_typeof(v_step->'table') = 'object'`, a `check.type` in (`rowCount`,`row`,`cell`,`column`,`sorted`), and `length((v_step->'table')::text) <= 20000`. No RLS change, no new table.
- Old data has no field and behaves as before. Old code opening a new case sees an unknown kind (blocked by `validateTestCase`); old companions refuse suite runs.

## Failure modes

- Worker restarts while picking: nothing lost; 15 s panel timeout says "No table picked" (never falls back to mock data).
- Companion missing: the live check works; replay and runs show the existing message.
- Old companion without `table-checks`: the panel refuses a replay or suite run containing a table check ("Update the companion to run table checks"). The `checkpointLines` branch for unknown kinds changes from a comment to `throw`, so unknown kinds fail and are not silently skipped.
- Existing bug found: `planTestCase` only emits checks for steps with an `actionId` (plus If steps), so a console-added check not tied to a recorded action never runs. Fixed for steps with a valid table check; the same gap exists for every kind.
- Single replays (`/v1/replays`) do not check kinds: an old companion would write `// UNSUPPORTED checkpoint kind` and skip. The capability guard covers it from the panel; a CI runner on an older copy would still skip.
- No table where clicked: manual two-click mode. Several tables match on replay: fail "matched N elements".
- Header changed: "Column "Status" not found. Columns now: …". Row missing: "No row where Invoice = "INV-001" (12 rows read; on the page only)". Duplicate key: "2 rows have Invoice = INV-001; choose a column that names one row".
- Loading or empty: `pending` until the time limit (5 s or the step's `timeoutSec`); a placeholder row counts as 0 rows.
- Numbers and text: whitespace/NBSP normalised, case optionally ignored; a non-number cell fails a number match with "not a number".
- Huge table: reading stops at 5,000 rows; row count, column rule and sorted then fail "more than 5,000 rows; narrow the table".
- Malformed or huge payload (sync, console): `validateTableSpec` (pattern length and compile, number limits, enums) runs in `validateTestCase`, the content script, the companion and the database. A bad pattern is a review blocker, not a crash.
- Concurrent console edits: the existing revision conflict handling.

## Security and privacy

- Not stored: the table's data. Sample cell values travel content → panel on this computer and stay in component state.
- Stored: column names, the row key value, expected values or patterns, the locale, the result message (at most 300 characters).
- Row key values pass the `rowKey.ts` sensitivity filter: emails, phones, tokens, dates, amounts and short numbers are refused as keys and the next column is suggested.
- An expected value that looks personal shows a warning: kept on this computer, replaced on team upload (so the shared check fails); prefer a pattern or another column.
- Team upload: `redactForUpload.ts` gets `redactTableSpec` for `step.table` and `checkpoint.table` (row value, match value/pattern, column names).
- The spec reaches `evaluate` as data and the file only through `JSON.stringify`: never as code. No new permissions or network calls. Same RLS on `test_cases`.
- `docs/privacy-policy.md` gets a line: table checks keep the values the tester chose; table contents read while choosing are not stored.

## Testing

- Runtime unit tests, one jsdom fixture per DOM shape: native (thead, colspan/rowspan, nested table, placeholder row),
  Ant/PrimeNG split header, Bootstrap, AG Grid (pinned containers sharing `aria-rowindex`, `col-id`, `row-id`),
  MUI DataGrid (`data-field`, `data-id`, `aria-rowcount`), mat-table (native and CDK flex), ngx-datatable, TanStack
  div markup, a flat CSS-grid table. Evaluator tests for every check type and operator, number parsing for en-US,
  de-DE and en-IN, sorting, empty/pending, duplicate keys, missing columns, truncation.
- Self-containment: `new Function('return (' + tableRuntime.toString() + ')')()` gives identical results; the source has no `import`, `__name` or `require`.
- Detection, suggest, form, validate, describe, checks (`withAssertion`, `isAutomatedCheck`), generate, `planTestCase`, export golden tests (helper written once, exact `checkTable` call, `scope: 'rendered'` comment, unknown kinds throw), redaction, companion validate.
- Console: `tableChecks.test.ts`, `TableCheckEditor.test.tsx`, a StepList integration test; `architecture.test.ts` stays green.
- Panel: `CheckpointComposer` Table mode with a mocked `pickTable`; the ReviewTab editor.
- Database (PGlite): `supabase/tests/tableChecks.test.ts`; `expandBundle.test.ts` passes after `pnpm functions:build`.
- E2E: `e2e/table-checks-live.spec.ts` (native, ARIA, div-grid, simulated-virtualised fixtures; panel evaluation and exported `checkTable` must agree). This covers the `innerText` path jsdom lacks.
- Manual: record on the real demo pages of AG Grid, MUI DataGrid, mat-table and Ant Design; one check of each type; replay; sort the grid and replay; share and edit in the console; run from Test runs.

## Rollout and rollback

1. Apply `20261224090000_table_checks.sql` before merging (the pull request says so).
2. `pnpm functions:build`, then redeploy `ci-suites` (only the kind list changes).
3. Ship the extension and the companion together (`pnpm run build:server`).

No feature switch: the kind is reachable only through the new UI. Rollback is a revert. Stored table checks stay in
JSONB and read as an unsupported kind in reverted code (a review blocker; refused by companion suite runs). The
migration can stay: accepting `'table'` is harmless.

## Files

Add: `src/tables/{types,runtime,detect,suggest,describe,validate,form,redact,playwright}.ts`, `src/testcase/checks.ts`,
`src/features/overview/TableCheckForm.tsx`, `web/src/domain/tableChecks.ts`,
`web/src/features/test-cases/TableCheckEditor.tsx`, the migration and its PGlite test, `e2e/table-checks-live.spec.ts`, and a test next to each module.

Change: `src/types/session.ts`, `src/testcase/{types,generate,export,validate}.ts`, `src/shared/checkpointKinds.ts`,
`src/entrypoints/content.ts`, `src/services/{liveSessionService,mockSessionService,sessionService,exportService,regressionService,replayService}.ts`,
`src/store/{useSessionStore,useTestCaseStore}.ts`, `src/features/overview/CheckpointComposer.tsx`,
`src/features/review/{ReviewTab,DataSetsSection}.tsx`, `src/features/repository/BlocksPanel.tsx`, `src/regression/coverage.ts`,
`src/blocks/model.ts`, `web/src/domain/stepLibrary.ts`, `src/backend/redactForUpload.ts`, `server/scan/suite/validate.ts`,
`server/scan/companion.ts`, `web/src/shared-kernel/testCases.ts`, `web/src/features/test-cases/{StepList,StepInspector}.tsx`,
`supabase/functions/_shared/expandBlocks.js` (regenerated), `src/services/__tests__/exportCheckpoints.test.ts`, and the docs
(`recorder-capture-and-replay`, `test-cases`, `sidepanel-ui`, `automation-failure-scenarios`, `privacy-policy`, `supabase-backend`).

## Slices (each 50–200 lines, build stays green)

1. **Model:** `src/tables/{types,describe,validate}.ts`, the `'table'` kind and label, `ELEMENT_CHECKPOINT_KINDS` in every dropdown, `table?` fields, `src/testcase/checks.ts`, validate rules, `pnpm functions:build`. Nothing reaches the kind from the UI yet.
2. **Server side:** the migration and PGlite test; `server/scan/suite/validate.ts`; companion `capabilities`.
3. **Runtime, native tables:** `runtime.ts` reading `<table>`, normalising, evaluating rowCount, row, cell, column; the self-containment test.
4. **Runtime, ARIA:** colindex/rowindex merging, column keys, placeholder rows, busy; AG Grid, MUI, mat-table, PrimeNG fixtures.
5. **Runtime, structural:** structural and manual layouts, CSS-grid split, locale number parsing, the sorted check; ngx-datatable and TanStack fixtures.
6. **Export:** `src/tables/playwright.ts`, the `exportService` branch and throwing on unknown kinds, `generate.ts`, the `planTestCase` change; golden tests.
7. **Content script:** `detect.ts`, picker and evaluation in `content.ts`, `liveSessionService.pickTable`, the mock service.
8. **Panel authoring:** `suggest.ts`, `form.ts`, `TableCheckForm`, Table mode in `CheckpointComposer`, the capability guard before replay and runs.
9. **Panel review and sharing:** ReviewTab editing, `StepPatch`, `blocks/model` and `stepLibrary` copying, `redactTableSpec`, the privacy doc.
10. **Console:** shared-kernel exports, `domain/tableChecks.ts`, `TableCheckEditor` in StepList and StepInspector, **Add table check**.
11. **Virtualisation:** partial detection, `scope: 'rendered'` labels, scrolling in replay; tests with a simulated virtual list.
12. **E2E and docs.**

## Deviations from the design

What the implementation did differently from the text above:

- `runAsync` is the entry point for the live check and for exports; `run` is synchronous and does not scroll. The exported helper calls `runAsync`.
- The two-click manual pick relies on a heuristic to find the lowest common ancestor of the clicked header and row. It can choose a wrapper that is too wide or too narrow on unusual markup. The form's column lists show the columns it found, so the tester can spot a wrong pick, but nothing warns about it.
- `src/tables/form.ts` has its own `looksPersonal` (email, phone, card, token) for expected values, instead of reusing the `rowKey.ts` filter.
- `src/locators/rowKey.ts` now exports `VOLATILE` and `looksLikeIdentifier`, which `suggest.ts` reuses.
- `redactSensitiveText` alone misses bare phone digits (`9876543210`), `98765 43210` and `030-123456`. `redactTableSpec` therefore also replaces anything `looksPersonal` flags (any number of six or more digits, so a long numeric row key is replaced on upload too and the shared check then fails).
- The check's time limit is the step's wait (`timeoutSec`, else 5 s). The scroll search is given what is left of it, so the search ends before the poll does; a longer grid needs a longer step wait.
- A column rule or sort order on a partly shown grid is always `scope: 'rendered'`, even with `aria-rowcount`. The spec records `partial.declaredRows`, so the scope follows the check type when it is changed.
- Empty tables stay pending for column, sorted and row-missing checks; busy tables stay pending whatever the result. A row-missing check fails when the scroll search stopped at its limit.
- Patterns that repeat a repeated group are refused when saved and again when run (`src/tables/safePattern.ts`, with a copy inside the runtime that a test keeps in step). `layout.chunk` must be a whole number from 2 to 100.
- The capability guard also starts a companion that is not running and asks again; if it still does not answer, a table replay is refused.
- The table picker switches the recorder's hover and click capture off while it is active and is cancelled when the wait times out.
- Left for later: the console editor (`TableCheckEditor.tsx`) repeats about 150 lines of the panel form (`TableCheckForm.tsx`); `ColumnSelect` matches columns by name, so two columns with the same header collapse into the first.
- A native or ARIA table that the page gives no test id, id or label is found by its columns, not by the recorded position (`TableSpec.locate: 'columns'`, `locateNth` when several tables share the columns). Found by checking the public demos of four grid libraries: none of their tables has a stable locator, so the recorded path was always the fragile fallback. The exported call uses the page body as the search root. Div tables and the manual pick keep the recorded locator.
- **Add table check** in the console shows only when the draft already has a table step (a table recorded in the extension), as decision 3 said, and the control is a button above the step list.

## Decisions for the user

1. **Virtualised and paginated grids.** Aggregate checks (row count without `aria-rowcount`, column rule, sorted) see only the rows on the page and are labelled so. Row and cell checks scroll the grid during replay. Pagination is never clicked. *Recommendation: accept for v1.*
2. **Personal-looking expected values.** Allowed with a warning, stored only on this computer, replaced on team upload (so the shared check fails); always refused as row keys. *Recommendation: allow with the warning.*
3. **Console authoring scope.** The console edits recorded table checks and adds new ones only on tables whose columns a recording captured (v1: at least one table checkpoint recorded in the extension). *Recommendation: accept; capturing columns whenever the tester acts inside a table can follow.*
4. **Last-resort row position.** Allow "row number N", flagged fragile like positional locators. *Recommendation: allow.*

## What could not be verified

- Checked on 2026-12-18 against the public demo pages of AG Grid, MUI Data Grid, Angular Material and Ant Design (`e2e/table-checks-demo-sites.spec.ts`, run by hand). That found two bugs, now fixed: AG Grid's floating filter row was read as data, and a selection checkbox header was named "false". The real recording flow (pick with the picker, save, export, stop) was also run in the built extension on a local page and, by hand, on the AG Grid and Ant Design demo pages (`e2e/table-checks-recording.spec.ts`). When the clicked cell is in the key column, the pre-filled check keys the row on that same cell (AG Grid: Name = Andrew Connell, Name equals Andrew Connell), which says little; the tester picks another key or cell. Other demos of the same libraries (grouping, tree data, editable cells, server-side rows) were not tried.
- Playwright serialising a function whose source is minified (panel exports) and the `innerText` path: both are covered by the E2E slice.
- Who consumes the `ci-suites` JSON in customer CI; a runner built from an older Bhramastra copy would skip the check.
- Whether an old extension with an old companion could still replay a synced case holding a table check (single replays do not check kinds).
- The limits (5 s, 200 scroll steps, 5,000 rows) are judgement calls, not measurements.
