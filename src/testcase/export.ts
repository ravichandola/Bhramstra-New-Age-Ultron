import { buildPlaywrightSpec, type SpecOptions } from '../services/exportService';
import { CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../shared/checkpointKinds';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';
import type { TestCase, TestCaseStep } from './types';

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function approvalLine(tc: TestCase): string {
  const when = tc.decidedAt ? new Date(tc.decidedAt).toISOString() : '';
  return `Authorized by ${tc.reviewer} on ${when}`;
}

/** Test-case document for people: steps, expected results and who signed it off. */
export function buildTestCaseMarkdown(tc: TestCase): string {
  const lines = [
    `# ${tc.title}`,
    '',
    `**Status:** ${tc.status === 'approved' ? approvalLine(tc) : tc.status}`,
    '',
    `**Objective:** ${tc.objective}`,
    '',
    `**Preconditions:** ${tc.preconditions}`,
    '',
    '| # | Action | Expected result | Automated check | Basis |',
    '|---|--------|-----------------|-----------------|-------|',
  ];
  for (const s of tc.steps) {
    const check = s.assertion
      ? `${CHECKPOINT_KIND_LABELS[s.assertion]}${s.assertValue ? `: ${oneLine(s.assertValue)}` : ''}`
      : 'manual';
    const basis = s.validation === 'passed' || s.validation === 'failed'
      ? `checkpoint ${s.validation}`
      : s.validation === 'observed' ? 'behavior when recorded' : 'written by hand';
    lines.push(`| ${s.step} | ${oneLine(s.action)} | ${oneLine(s.expected)} | ${check} | ${basis} |`);
  }
  if (tc.reviewComment) lines.push('', `**Comment:** ${tc.reviewComment}`);
  return lines.join('\n');
}

/**
 * Playwright spec for the authorized test case. Only kept steps are replayed, with the reviewer's
 * edited assertions. Steps that have no automated check are listed in the header so nobody
 * assumes they are covered.
 */
export function buildTestCasePlaywright(
  tc: TestCase,
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[],
  options: SpecOptions = {}
): string {
  const plan = planTestCase(tc, actions, checkpoints);
  const { outActions, outChecks, manual, fragile } = plan;
  const header = [
    `// Test case: ${oneLine(tc.title)}`,
    `// ${tc.status === 'approved' ? approvalLine(tc) : `NOT AUTHORIZED (status: ${tc.status})`}`,
    '// Expected results were captured from the behavior seen while recording; they were reviewed by a person.',
    ...(manual.length
      ? ['// No automated check for these steps; verify by hand:', ...manual.map((m) => `//   Step ${m.step}: ${oneLine(m.expected)}`)]
      : []),
    ...(fragile.length
      ? [
          '// These checks use a position-based selector (the element has no test id, stable id or label).',
          '// Add a data-testid in the app, then update the selector, or they may break on layout changes:',
          ...fragile.map((f) => `//   Step ${f.step}: ${f.target}`),
        ]
      : []),
    '',
  ];
  return [...header, buildPlaywrightSpec(session, outActions, outChecks, options)].join('\n');
}

export interface TestCasePlan {
  outActions: ActionItem[];
  outChecks: CheckpointItem[];
  manual: TestCaseStep[];
  fragile: TestCaseStep[];
}

/** The replayed actions and assertions of an authorized test case: kept steps only, with the reviewer's edits. */
export function planTestCase(tc: TestCase, actions: ActionItem[], checkpoints: CheckpointItem[]): TestCasePlan {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const outActions: ActionItem[] = [];
  const outChecks: CheckpointItem[] = [];
  const manual: TestCaseStep[] = [];
  const fragile: TestCaseStep[] = [];
  let step = 0;

  for (const s of tc.steps.filter((x) => x.included)) {
    const action = s.actionId ? byId.get(s.actionId) : undefined;
    const automated = !!s.assertion && (!kindNeedsValue(s.assertion) || !!s.assertValue.trim());
    if (!automated) manual.push(s);
    if (automated && s.fragile) fragile.push(s);

    if (action?.kind === 'checkpoint') {
      const cp = checkpoints.find((c) => c.createdAt === action.timestamp && c.selector === action.selector);
      if (cp && s.assertion) {
        step += 1;
        outActions.push({ ...action, step });
        outChecks.push({ ...cp, kind: s.assertion, expectedValue: s.assertValue || cp.expectedValue, selector: s.target || cp.selector });
      }
      continue;
    }
    if (action) {
      step += 1;
      outActions.push({ ...action, step });
    }
    if (action && automated && s.assertion) {
      // Place the assertion right after its action as a checkpoint step.
      const createdAt = action.timestamp + 1;
      const selector = s.target || action.selector;
      step += 1;
      outActions.push({
        ...action,
        id: `${action.id}-assert`,
        step,
        kind: 'checkpoint',
        label: `${CHECKPOINT_KIND_LABELS[s.assertion]}: ${s.assertValue || s.expected}`,
        selector,
        locator: undefined,
        timestamp: createdAt,
        result: 'Passed',
      });
      outChecks.push({
        id: `${action.id}-assert`,
        sessionId: tc.sessionId,
        kind: s.assertion,
        pageName: action.pageName,
        selector,
        ...(s.frameSelector ? { frameSelector: s.frameSelector } : {}),
        expectedValue: s.assertValue,
        actualValue: s.assertValue,
        status: 'pass',
        createdAt,
      });
    }
  }

  return { outActions, outChecks, manual, fragile };
}
