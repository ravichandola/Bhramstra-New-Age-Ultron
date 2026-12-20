# Test maintenance: shared elements, reusable blocks, data sets, step editing and self-healing

All five parts are built.

## The problem

Every test case owns a private copy of everything it replays: each step's selector, each sub-flow (sign in, add to
cart), each typed value. When one element changes, every test that touches it breaks and has to be recorded
again. A 50-step journey that has to run with 15 sets of values becomes 15 recordings to maintain.

The fix is one rule: **reference, don't copy.** A test case points at a shared element, a shared block and a
table of values. Changing the shared thing once changes every test that points at it.

## Goals

- One element changed: fixed in one place, or healed automatically and accepted with one click.
- One journey, many values: recorded once, run once per data row, each row its own result.
- Zero configuration for the customer: matching, de-duplication and column detection happen on their own;
  the person only confirms.
- Nothing about the companion runner, the spec generator or the CI export changes per feature (see the seam).

## The seam: prepare before build

`src/testcase/prepare.ts` defines a `TestCaseTransform` (`TestCase -> TestCase | TestCase[]`, pure) and
`pipeline(...stages)`. A stored test case goes through the stages before a spec is built:

```
stored TestCase ─▶ expandBlocks(blocks) ─▶ resolveElements(library) ─▶ applyDataRows ─▶ buildRegressionSpec
```

`buildSuiteRequest(…, { prepare })` (companion runs) and `buildCiProject(suite, cases, prepare)` (CI export) take
the composed preparer. They do not know what the stages are. The composed preparer is built in one place in the
panel (`src/features/regression/preparer.ts`) from the stores. Each stage:

- is a pure function in `src/testcase/` with unit tests, and never mutates its input;
- returns the input unchanged when it has nothing to do (old test cases keep working without a migration);
- produces a test case `buildRegressionSpec` already understands: plain `recording.actions`, `steps` and checkpoints.

The companion server therefore needs no change for elements, blocks or data rows.

## 1. Step editing

Steps run in array order (`planTestCase` walks `tc.steps`), so reordering is a store operation.

- `moveStep(tcId, stepId, toIndex)`, `duplicateStep`, `deleteStep` in `useTestCaseStore`, built on pure helpers
  in `src/testcase/steps.ts` (renumbering included).
- Review tab: drag handle plus Move up / Move down buttons (keyboard and screen-reader accessible), and a
  "Re-pick element" action for one step where the recorder's element picker can be reused.
- Across test cases: "Copy or move to another test case" on a step (or a drag onto another card, which moves).
  `src/testcase/transfer.ts` copies the recorded action, its check and test variable into the target's recording
  under a new id, so it replays there. Both must be drafts of the same app.
- Wrong page: `src/testcase/pages.ts` follows a draft step by step and warns where a step would run on another page
  than it was recorded on (after a copy, move or delete). "Open that page first" adds the navigation; it is never
  added on its own, because loading a page drops open dialogs and typed values.
- The existing editing rules apply unchanged: an edit to an authorized test case follows whatever the store does
  today for edits after approval.

## 2. Self-healing locators

Each recorded action already keeps several `LocatorPlan.candidates`. Today the spec uses only the selected one.

- Regression specs resolve a step's element through a small runtime helper that tries the selected candidate,
  then the others in order. A step passes when a candidate matches exactly one element.
- When a fallback was used, the spec records it as a Playwright annotation (`bhramastra-heal`, JSON with the
  action id and the candidate id). The companion's result parser carries it into `RegressionResult.healed`.
- The result is still `passed`, shown with a "Healed" badge. The person can **Accept** (the selected candidate
  becomes the one that worked; with the element library, the library entry is updated so every test benefits) or
  **Dismiss**.
- Healing never picks a candidate that matches zero or several elements, and never runs for a check's target
  when the check would then compare a different element's text.

## 3. Data sets (one journey, many values)

`TestCase.dataSets?: TestDataRow[]`.

```ts
interface TestDataRow {
  id: string;
  name: string;                       // "Invalid PAN"
  enabled: boolean;
  values: Record<string, string>;     // keyed by actionId of the input step; missing = recorded value
  /** Negative paths: the expectation that replaces the step's own, and where the row ends. */
  outcome?: { stepId: string; assertion: CheckpointKind; value: string; stopAfter: boolean };
}
```

- Columns come from the inputs the recording already has (`dataColumns`). Secret columns cannot be filled in
  rows; they still come from the environment.
- `applyDataRows` fans a test case out to one per enabled row: `id = <tcId>::<rowId>`,
  `title = <title> · <row name>`. Without rows it returns the test case unchanged. `baseTestCaseId(id)` maps a
  result back to its stored test case, so the run view groups rows under their test case.
- Rows are edited in a table in the test case view and can be pasted from a spreadsheet (TSV/CSV).
- CI export: each row becomes its own spec through the same preparer.
- Workspace sync: a `data_sets jsonb` column on `test_cases`, uploaded through the existing redaction, since a
  row can hold personal data.

## 4. Shared element library

```ts
interface SharedElement {
  id: string;
  name: string;            // "Login button", from the recorded label
  origin: string;          // the app it belongs to
  locator: LocatorPlan;
  selector: string;
  frameSelector?: string;
  updatedAt: number;
  workspaceId?: string;
}
```

- `ActionItem.elementId?` and `CheckpointItem.elementId?` point at it.
- Matching is automatic (`matchElement`): same origin, and the same stable locator (test id, role and name,
  label, placeholder). Position-only CSS never matches; a new entry is made instead. It runs when a test case is
  authorized, so every authorized test case links its elements with no extra step.
- `resolveElements(library)` replaces each linked action's `locator`/`selector` with the library's current one.
- A library view lists elements with "Used in N test cases", lets a person rename an element or choose another
  locator candidate, and shows the impact before saving.
- Storage: Dexie table `elements` (Dexie version 10), workspace sync table `shared_elements`.

## 5. Reusable blocks

```ts
interface ReusableBlock {
  id: string;
  name: string;           // "Sign in"
  steps: TestCaseStep[];  // its own reviewed steps
  recording: TestCaseRecording;
  updatedAt: number;
  workspaceId?: string;
}
```

- A test case step with `blockId` stands for the whole block; it has no `actionId`.
- "Save as block" on a run of selected steps of a test case creates a block from them and replaces those steps
  with one block step. "Insert block" adds a block step anywhere.
- A block's steps run the same for every data row. When a row sets a value in, or ends at, a picked step, the form
  says which rows and the button becomes "Clear row values and save as block": the values are dropped, and a row
  that ended inside the block is switched off (it would otherwise replay the happy path and pass). Nothing is
  cleared unless the user saves that way.
- `expandBlocks(blocks)` inlines a block's steps and actions (ids made unique per use) where its step stands.
  Blocks do not contain blocks (v1); a missing block fails the test case with a clear message instead of silently
  skipping steps.
- A block shows "Used in N test cases" and its edits apply to all of them, which is the point; the edit screen
  says so before saving.
- This is also the answer to dependent journeys (the unused `serial` suite mode): a test that needs a signed-in,
  prepared state starts with a setup block instead of depending on another test having run first.
- Storage: Dexie table `blocks` (Dexie version 11), workspace sync table `reusable_blocks`.

## Storage

| Part | Dexie version | Migration |
| --- | --- | --- |
| Data rows | none | `20261215090000_test_case_data_sets.sql` |
| Element library | 10 | `20261215100000_shared_elements.sql` |
| Reusable blocks | 11 | `20261215110000_reusable_blocks.sql` |

## Design rules

- Single responsibility: pure model functions in `src/testcase/` or `src/regression/`, persistence in
  `src/storage` + stores, sync in `src/backend`, UI in `src/features`. No UI imports in model code.
- Open/closed: a new stage is added to the pipeline; nothing that builds or runs specs changes.
- Dependency inversion: run, export and heal-accept depend on small function types (`TestCasePreparer`,
  repositories passed in), not on Dexie or Supabase.
- Old data keeps working: every new field is optional.
- Every model function has unit tests; each feature has at least one store or component test.
