/**
 * The test case model and rules the web app shares with the extension. This folder is the only place in the
 * web app that imports from outside it: when the extension moves a file, only these re-exports change.
 */
export { blockStepFor, createBlockFromSteps, isBlockStep } from '../../../src/blocks/model';
export {
  branchLabel, conditionText, hasBranching, insertStep, moveToPlace, newDecisionStep, toTree, withCondition,
  type BranchNode, type BranchRef, type Condition, type Place,
} from '../../../src/testcase/branches';
export type { ReusableBlock } from '../../../src/blocks/types';
export { CHECKPOINT_KINDS, CHECKPOINT_KIND_LABELS, ELEMENT_CHECKPOINT_KINDS, kindNeedsValue, selectableKinds } from '../../../src/shared/checkpointKinds';
export { deleteStep, duplicateStep, moveStep, renumber } from '../../../src/testcase/steps';
export type { TestCaseRecording, TestCaseStep, TestDataRow } from '../../../src/testcase/types';
export { validateTestCase, type ValidationIssue, type ValidationSummary } from '../../../src/testcase/validate';
export { stepWait, waitChoices, waitText, type StepWait } from '../../../src/testcase/waits';
export type { CheckpointKind } from '../../../src/types/session';
export { withAssertion, isAutomatedCheck } from '../../../src/testcase/checks';
export { describeGesture } from '../../../src/gestures/describe';
export { validateGesture } from '../../../src/gestures/validate';
export { describeTableCheck } from '../../../src/tables/describe';
export { validateTableSpec } from '../../../src/tables/validate';
export {
  applyChange, blankCheck, blankMatch, blankRow, isEditable, looksPersonal, problems as tableProblems, typedValues,
  CHECK_TYPE_OPTIONS, CMP_OPTIONS, DIRECTION_OPTIONS, MATCH_OPTIONS, QUANTIFIER_OPTIONS, ROW_ATTRIBUTE_OPTIONS, SORT_AS_OPTIONS,
  type CheckType, type MatchOp,
} from '../../../src/tables/form';
export type { Cmp, ColumnRef, RowRef, TableCheck, TableMatch, TableSpec } from '../../../src/tables/types';
export { describePdfCheck } from '../../../src/pdf/describe';
export { validatePdfSpec } from '../../../src/pdf/validate';
export {
  blankPdfSpec, withPdfType, PDF_COUNT_OPTIONS, PDF_NAME_OPTIONS, PDF_TEXT_OPTIONS, PDF_TYPE_OPTIONS, type PdfCheckType,
} from '../../../src/pdf/form';
export type { PdfSpec } from '../../../src/pdf/types';
