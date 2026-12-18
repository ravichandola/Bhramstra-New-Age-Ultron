import { isBlockStep } from '../blocks/model';
import type { ReusableBlock } from '../blocks/types';
import { MAX_RUN_STEPS, tooManyStepsMessage } from '../regression/limits';
import { CHECKPOINT_KINDS, kindNeedsValue } from '../shared/checkpointKinds';
import { validatePdfSpec } from '../pdf/validate';
import { validateTableSpec } from '../tables/validate';
import { pageProblems } from './pages';
import type { TestCase, TestCaseRecording, TestCaseStep, TestDataRow } from './types';

export type ValidationSeverity = 'blocker' | 'readiness' | 'warning';

export type ValidationTarget =
  | { kind: 'title' }
  | { kind: 'steps' }
  | { kind: 'step'; stepId: string }
  | { kind: 'dataSet'; rowId: string };

export interface ValidationIssue {
  id: string;
  severity: ValidationSeverity;
  message: string;
  target: ValidationTarget;
}

export interface ValidationSummary {
  issues: ValidationIssue[];
  blockers: ValidationIssue[];
  readiness: ValidationIssue[];
  warnings: ValidationIssue[];
  /** True when the case has no review blockers (manual-only cases can still be reviewed). */
  canSubmitForReview: boolean;
  /** True when all included steps have execution/assertion data and no readiness gaps. */
  automationReady: boolean;
}

const VALID_KINDS = new Set<string>(CHECKPOINT_KINDS);

function validateStep(
  step: TestCaseStep,
  index: number,
  opts: {
    blockIds: Set<string> | null;
    actionIds: Set<string> | null;
    hasRecording: boolean;
  },
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const stepNum = step.step || index + 1;
  const target: ValidationTarget = { kind: 'step', stepId: step.id };

  if (!step.included) return issues;

  if (!step.action.trim()) {
    issues.push({
      id: `step-action-${step.id}`,
      severity: 'blocker',
      message: `Step ${stepNum} needs an action description.`,
      target,
    });
  }

  if (!step.expected.trim() && !step.assertion) {
    issues.push({
      id: `step-expected-${step.id}`,
      severity: 'blocker',
      message: `Step ${stepNum} is missing an expected result.`,
      target,
    });
  }

  if (step.assertion !== null) {
    if (!VALID_KINDS.has(step.assertion)) {
      issues.push({
        id: `step-assertion-kind-${step.id}`,
        severity: 'blocker',
        message: `Step ${stepNum} has an unsupported automated check "${String(step.assertion)}".`,
        target,
      });
    } else if (step.assertion === 'table') {
      const problems = validateTableSpec(step.table);
      if (problems.length) {
        issues.push({
          id: `step-assertion-table-${step.id}`,
          severity: 'blocker',
          message: `Step ${stepNum} table check: ${problems[0]}`,
          target,
        });
      }
    } else if (step.assertion === 'pdf') {
      const problems = validatePdfSpec(step.pdf);
      if (problems.length) {
        issues.push({
          id: `step-assertion-pdf-${step.id}`,
          severity: 'blocker',
          message: `Step ${stepNum} PDF check: ${problems[0]}`,
          target,
        });
      }
    } else if (kindNeedsValue(step.assertion)) {
      const val = step.assertValue.trim();
      if (!val) {
        issues.push({
          id: `step-assertion-val-${step.id}`,
          severity: 'blocker',
          message: `Step ${stepNum} needs a value for its "${step.assertion}" check.`,
          target,
        });
      } else if (step.assertion === 'count' && (!/^\d+$/.test(val) || Number(val) < 0)) {
        issues.push({
          id: `step-assertion-count-${step.id}`,
          severity: 'blocker',
          message: `Step ${stepNum} item count must be a non-negative whole number.`,
          target,
        });
      }
    }
  }

  if (isBlockStep(step)) {
    if (opts.blockIds && !opts.blockIds.has(step.blockId)) {
      issues.push({
        id: `step-block-${step.id}`,
        severity: 'blocker',
        message: `Step ${stepNum} references a reusable Block that is no longer available.`,
        target,
      });
    }
    return issues;
  }

  if (step.decision) {
    if (step.assertion && step.assertion !== 'url_matches' && !step.target.trim()) {
      issues.push({
        id: `step-condition-target-${step.id}`,
        severity: 'blocker',
        message: `Step ${stepNum} is an If: choose the element it checks.`,
        target,
      });
    }
    if (!step.assertion) {
      issues.push({ id: `step-condition-${step.id}`, severity: 'blocker', message: `Step ${stepNum} is an If: choose its condition.`, target });
    }
    return issues;
  }

  if (step.actionId) {
    if (opts.actionIds && !opts.actionIds.has(step.actionId)) {
      issues.push({
        id: `step-action-ref-${step.id}`,
        severity: 'blocker',
        message: `Step ${stepNum} references a recorded action that is missing from the recording.`,
        target,
      });
    }
  } else if (!step.assertion) {
    issues.push({
      id: `step-manual-only-${step.id}`,
      severity: 'readiness',
      message: `Step ${stepNum} is a manual-only instruction; record or link an action to run it in automation.`,
      target,
    });
  } else if (!opts.hasRecording && !step.target.trim()) {
    issues.push({
      id: `step-target-missing-${step.id}`,
      severity: 'readiness',
      message: `Step ${stepNum} has an automated check without a target selector or recording.`,
      target,
    });
  }

  return issues;
}

function validateDataSets(
  rows: readonly TestDataRow[],
  stepIds: Set<string>,
  actionIds: Set<string> | null,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const row of rows) {
    if (!row.enabled) continue;
    const target: ValidationTarget = { kind: 'dataSet', rowId: row.id };
    if (row.outcome && !stepIds.has(row.outcome.stepId)) {
      issues.push({
        id: `dataset-outcome-${row.id}`,
        severity: 'blocker',
        message: `Data row "${row.name || row.id}" references a step that no longer exists.`,
        target,
      });
    }
    if (actionIds) {
      for (const actionId of Object.keys(row.values)) {
        if (!actionIds.has(actionId)) {
          issues.push({
            id: `dataset-action-${row.id}-${actionId}`,
            severity: 'blocker',
            message: `Data row "${row.name || row.id}" maps a value to a recorded action that no longer exists.`,
            target,
          });
          break;
        }
      }
    }
  }
  return issues;
}

/**
 * Shared validation for test cases across the extension and web editor.
 * Separates review blockers (missing title, no included steps, missing expected results, invalid assertions,
 * broken references) from automation readiness (manual-only steps, missing recording) and page context warnings.
 */
export function validateTestCase(
  tc: Pick<TestCase, 'id' | 'title' | 'steps' | 'dataSets'> & Partial<TestCase>,
  opts: {
    recording?: TestCaseRecording | null;
    blocks?: readonly ReusableBlock[];
  } = {},
): ValidationSummary {
  const issues: ValidationIssue[] = [];
  const recording = opts.recording ?? tc.recording ?? null;
  const blocks = opts.blocks;

  if (!tc.title.trim()) {
    issues.push({
      id: 'case-title',
      severity: 'blocker',
      message: 'Write a title summarizing what is being tested.',
      target: { kind: 'title' },
    });
  }

  const includedSteps = tc.steps.filter((s) => s.included);
  if (includedSteps.length === 0) {
    issues.push({
      id: 'case-no-steps',
      severity: 'blocker',
      message: 'Include at least one step before submitting for review.',
      target: { kind: 'steps' },
    });
  }

  const blockIds = blocks ? new Set(blocks.map((b) => b.id)) : null;
  const actionIds = recording ? new Set(recording.actions.map((a) => a.id)) : null;

  for (let i = 0; i < tc.steps.length; i++) {
    issues.push(
      ...validateStep(tc.steps[i]!, i, {
        blockIds,
        actionIds,
        hasRecording: Boolean(recording || tc.recordingPath),
      }),
    );
  }

  for (const [i, s] of tc.steps.entries()) {
    if (s.decision && s.included && !tc.steps.some((x) => x.included && x.branch?.decisionId === s.id)) {
      issues.push({ id: `step-condition-empty-${s.id}`, severity: 'blocker', message: `Step ${i + 1} is an If with no steps on either side.`, target: { kind: 'step', stepId: s.id } });
    }
  }
  // A run expects a new tab exactly where it was recorded, so that step cannot be one that is sometimes skipped.
  for (const [i, s] of tc.steps.entries()) {
    if (!s.branch || !s.included || !s.actionId) continue;
    if (/\(opens in new tab\)$/.test(recording?.actions.find((a) => a.id === s.actionId)?.result ?? '')) {
      issues.push({ id: `step-branch-tab-${s.id}`, severity: 'blocker', message: `Step ${i + 1} opens a new tab, so it cannot be inside an If. Move it to the main path.`, target: { kind: 'step', stepId: s.id } });
    }
  }

  const stepIds = new Set(tc.steps.map((s) => s.id));
  if (tc.dataSets?.length) {
    issues.push(...validateDataSets(tc.dataSets, stepIds, actionIds));
  }

  // The companion counts steps after reusable blocks are inlined, so count them the same way.
  const runSteps = includedSteps.reduce((sum, s) => {
    const block = isBlockStep(s) ? blocks?.find((b) => b.id === s.blockId) : undefined;
    return sum + (block ? block.steps.filter((x) => x.included).length : 1);
  }, 0);
  if (runSteps > MAX_RUN_STEPS) {
    issues.push({
      id: 'case-too-long',
      severity: 'readiness',
      message: tooManyStepsMessage(tc.title || 'This test case', runSteps),
      target: { kind: 'steps' },
    });
  }

  const needsRecording = includedSteps.some((s) => Boolean(s.actionId) || isBlockStep(s));
  if (needsRecording && !recording && !tc.recordingPath) {
    issues.push({
      id: 'case-missing-recording',
      severity: 'readiness',
      message: 'No recording is attached; re-attach or record in the extension to run in Playwright.',
      target: { kind: 'steps' },
    });
  }

  if (recording) {
    const pageWarns = pageProblems(tc as TestCase, recording, blocks ?? []);
    for (const [stepId, prob] of pageWarns) {
      issues.push({
        id: `page-mismatch-${stepId}`,
        severity: 'warning',
        message: `Page context mismatch: recorded on ${prob.recorded}, currently ${prob.current}. Inspect ${prob.recorded} before changing the sequence.`,
        target: { kind: 'step', stepId },
      });
    }
  }

  const blockers = issues.filter((i) => i.severity === 'blocker');
  const readiness = issues.filter((i) => i.severity === 'readiness');
  const warnings = issues.filter((i) => i.severity === 'warning');

  return {
    issues,
    blockers,
    readiness,
    warnings,
    canSubmitForReview: blockers.length === 0,
    automationReady: blockers.length === 0 && readiness.length === 0,
  };
}
