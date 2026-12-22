import { activeSteps, branchChain, branchLabel, conditionText } from './branches';
import { buildPlaywrightSpec, type SpecOptions } from '../services/exportService';
import { CHECKPOINT_KIND_LABELS, kindNeedsValue } from '../shared/checkpointKinds';
import { isAutomatedCheck } from './checks';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';
import type { TestCase, TestCaseRecording, TestCaseStep } from './types';
import { withCopied } from './transfer';
import { cleanStepWait } from './waits';

/** A recorded table check takes the reviewer's edits of its details; other kinds never carry any. */
const withTable = (cp: CheckpointItem, s: TestCaseStep): CheckpointItem => {
  const { table: _old, pdf: _oldPdf, ...rest } = cp;
  return { ...rest, ...detailsOf(s) };
};

/** The details a table or PDF step carries into its check; other kinds carry none. */
const detailsOf = (s: TestCaseStep): Pick<CheckpointItem, 'table' | 'pdf'> =>
  s.assertion === 'table' && s.table ? { table: s.table } : s.assertion === 'pdf' && s.pdf ? { pdf: s.pdf } : {};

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
    const side = branchLabel(tc.steps, s);
    lines.push(`| ${s.step} | ${side ? `_${side}:_ ` : ''}${oneLine(s.action)} | ${oneLine(s.expected)} | ${check} | ${basis} |`);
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
  const { outActions, outChecks, manual, fragile, expected } = plan;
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
  return [...header, buildPlaywrightSpec(session, outActions, outChecks, { ...options, stepExpected: expected })].join('\n');
}

export interface TestCasePlan {
  /** What the reviewer expects after a step, by the step number in `outActions`. Only steps that have a sentence. */
  expected: Record<number, string>;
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
  const expected: Record<number, string> = {};
  let step = 0;

  const steps = activeSteps(tc.steps);
  /** If step id -> the spec variable holding how its condition came out. */
  const flags = new Map(steps.filter((s) => s.decision).map((s, i) => [s.id, `branch${i + 1}`]));
  const guardOf = (s: TestCaseStep) => {
    const chain = branchChain(steps, s).map((ref) => ({ flag: flags.get(ref.decisionId)!, is: ref.path === 'then' }));
    const wait = cleanStepWait(s.timeoutSec);
    return { ...(chain.length ? { branch: chain } : {}), ...(wait && !s.waitFixed ? { timeoutSec: wait } : {}) };
  };
  let lastAt = actions[0] ? actions[0].timestamp - 1 : 0;

  /** Where each pausing step's actions start: the pause goes on the first of them only. */
  const pauses: { at: number; step: TestCaseStep }[] = [];
  const starts: number[] = [];

  for (const s of steps) {
    const action = s.actionId ? byId.get(s.actionId) : undefined;
    const guard = guardOf(s);
    starts.push(outActions.length);
    if (s.waitFixed && cleanStepWait(s.timeoutSec)) pauses.push({ at: starts.length - 1, step: s });
    if (s.decision) {
      if (!s.assertion) continue;
      step += 1;
      const id = `if-${s.id}`;
      // Just after the step before it, and unlike any recorded time, so the check pairs with this action only.
      lastAt += 0.0001;
      const selector = s.assertion === 'url_matches' ? 'window.location' : s.target;
      outActions.push({
        id, sessionId: tc.sessionId, step, kind: 'checkpoint', elementType: 'checkpoint', label: `If ${conditionText(s)}`,
        selector, timestamp: lastAt, durationMs: 0, result: 'Passed', decides: flags.get(s.id)!, ...guard,
      });
      outChecks.push({
        id, sessionId: tc.sessionId, kind: s.assertion, selector, ...(s.frameSelector ? { frameSelector: s.frameSelector } : {}),
        expectedValue: s.assertValue, actualValue: s.assertValue, status: 'pass', createdAt: lastAt,
        // "Hidden" as a condition is also true when the element is not there at all.
        requireExists: false,
      });
      continue;
    }
    const automated = isAutomatedCheck(s);
    if (!automated) manual.push(s);
    if (automated && s.fragile) fragile.push(s);

    if (action?.kind === 'checkpoint') {
      const cp = checkpoints.find((c) => c.createdAt === action.timestamp && c.selector === action.selector);
      if (cp && s.assertion) {
        step += 1;
        lastAt = action.timestamp;
        // A target the reviewer changed replaces the recorded one, locator included. The step and its check keep the
        // same selector, which is how the spec pairs them; otherwise the check would run at the end of the test.
        const retargeted = !!s.target && s.target !== cp.selector;
        const selector = retargeted ? s.target : cp.selector;
        const { locator: _recorded, ...checkWithoutLocator } = withTable(cp, s);
        outActions.push({ ...action, step, selector, ...(retargeted ? { locator: undefined } : {}), ...(s.optional ? { optional: true } : {}), ...guard });
        if (s.expected.trim()) expected[step] = s.expected.trim();
        outChecks.push({ ...(retargeted ? checkWithoutLocator : withTable(cp, s)), kind: s.assertion, expectedValue: s.assertValue || cp.expectedValue, selector });
      }
      continue;
    }
    if (action) {
      step += 1;
      lastAt = action.timestamp;
      outActions.push({ ...action, step, ...(s.optional ? { optional: true } : {}), ...guard });
      // A step with no automatic check keeps its expectation on the action itself; with one, the check carries it.
      if (!automated && s.expected.trim()) expected[step] = s.expected.trim();
    }
    if (action && automated && s.assertion) {
      // Place the assertion right after its action as a checkpoint step.
      const createdAt = action.timestamp + 1;
      const selector = s.target || action.selector;
      step += 1;
      if (s.expected.trim()) expected[step] = s.expected.trim();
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
        // The check of an optional step runs only when the step itself did.
        ...(s.optional ? { optional: true } : {}),
        ...guard,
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
        ...detailsOf(s),
      });
    }
    if (!action && !s.actionId && (s.assertion === 'table' || s.assertion === 'pdf') && automated) {
      // A table or PDF check added in the console is not tied to a recorded action: it runs at its place in the order.
      step += 1;
      lastAt += 0.0001;
      const id = `check-${s.id}`;
      const selector = s.target;
      if (s.expected.trim()) expected[step] = s.expected.trim();
      outActions.push({
        id, sessionId: tc.sessionId, step, kind: 'checkpoint', elementType: 'checkpoint', label: `${CHECKPOINT_KIND_LABELS[s.assertion]}: ${s.assertValue}`,
        selector, timestamp: lastAt, durationMs: 0, result: 'Passed', ...(s.frameSelector ? { frameSelector: s.frameSelector } : {}),
        ...(s.optional ? { optional: true } : {}), ...guard,
      });
      outChecks.push({
        id, sessionId: tc.sessionId, kind: s.assertion, selector, ...(s.frameSelector ? { frameSelector: s.frameSelector } : {}),
        expectedValue: s.assertValue, actualValue: s.assertValue, status: 'pass', createdAt: lastAt, ...detailsOf(s),
      });
    }
  }
  for (const { at, step: paused } of pauses) {
    const first = starts[at]!;
    // A step that nothing is run for has no place to pause.
    if (first < (starts[at + 1] ?? outActions.length)) outActions[first] = { ...outActions[first]!, pauseSec: cleanStepWait(paused.timeoutSec)! };
  }

  return { outActions, outChecks, manual, fragile, expected };
}

/** Two versions of a step check the same thing. */
const sameCheck = (a: TestCaseStep | undefined, b: TestCaseStep) =>
  !!a && a.assertion === b.assertion && a.assertValue === b.assertValue && a.target === b.target;

/**
 * The test case with only the checks a person stands behind. An authorized case keeps all of them, as a suite runs
 * it. A draft keeps checkpoints evaluated in the page, checks on steps the reviewer edited, conditions, and checks
 * an earlier authorized revision already had; a check guessed from what the page did while recording is left out
 * until someone reviews it, so an unreviewed recording does not fail on a guess.
 */
export function reviewedChecksOnly(tc: TestCase): TestCase {
  if (tc.status === 'approved') return tc;
  const authorized = new Map((tc.publishedSnapshot?.steps ?? []).map((s) => [s.id, s]));
  const keeps = (s: TestCaseStep) =>
    !s.assertion || !!s.decision || s.edited || s.validation === 'passed' || s.validation === 'failed' || sameCheck(authorized.get(s.id), s);
  return { ...tc, steps: tc.steps.map((s) => (keeps(s) ? s : { ...s, assertion: null })) };
}

/**
 * Where a prepared test case finds its steps' actions: its own recording when blocks were inlined into it, else the
 * session's recording `base` with steps copied from other cases, else its own recording.
 */
export function caseRecording(stored: TestCase, prepared: TestCase, base: TestCaseRecording | null): TestCaseRecording | null {
  if (stored.steps.some((st) => st.blockId) && prepared.recording) return prepared.recording;
  if (base) return prepared.recording ? withCopied(base, prepared.recording) : base;
  return prepared.recording ?? null;
}

export interface ReplayPlan {
  /** `test-case`: the steps as reviewed. `recording`: the recording as captured (no test case, or none of its steps can run). */
  source: 'test-case' | 'recording';
  actions: ActionItem[];
  checkpoints: CheckpointItem[];
  /** Steps the test case replays; actions for a recording. */
  steps: number;
  /** Checks Review shows that this replay leaves out, because they were guessed and nobody has reviewed them yet. */
  skippedChecks: number;
}

/**
 * What a replay of this session runs. With a test case: its kept steps, in their order, with the reviewer's edits
 * and the checks of {@link reviewedChecksOnly}. Without one: the recording.
 */
export function replayPlan(prepared: TestCase | null, recording: TestCaseRecording): ReplayPlan {
  if (prepared) {
    const reviewed = reviewedChecksOnly(prepared);
    const plan = planTestCase(reviewed, recording.actions, recording.checkpoints);
    if (plan.outActions.some((a) => a.kind !== 'checkpoint')) {
      const kept = new Map(reviewed.steps.map((s) => [s.id, s]));
      const skippedChecks = activeSteps(prepared.steps).filter((s) => s.assertion && !kept.get(s.id)?.assertion).length;
      return { source: 'test-case', actions: plan.outActions, checkpoints: plan.outChecks, steps: activeSteps(reviewed.steps).length, skippedChecks };
    }
  }
  return { source: 'recording', actions: recording.actions, checkpoints: recording.checkpoints, steps: recording.actions.length, skippedChecks: 0 };
}
