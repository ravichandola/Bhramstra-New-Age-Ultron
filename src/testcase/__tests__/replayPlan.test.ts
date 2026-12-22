import { describe, expect, it } from 'vitest';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import { caseRecording, replayPlan, reviewedChecksOnly } from '../export';
import type { TestCase, TestCaseRecording, TestCaseStep } from '../types';

const session = { id: 's', origin: 'http://app.test', entryRoute: '/', startedAt: 0, segments: [], gaps: [] } as unknown as RecordingSession;
const click = (id: string, timestamp: number): ActionItem => ({ id, sessionId: 's', step: timestamp, kind: 'click', elementType: 'button', label: `Click ${id}`, selector: `#${id}`, timestamp, durationMs: 0, result: '' });
const recording: TestCaseRecording = { session, actions: [click('draft', 1), click('submit', 2), click('cart', 3)], checkpoints: [] };
const step = (id: string, extra: Partial<TestCaseStep> = {}): TestCaseStep => ({ id: `tcs-${id}`, actionId: id, step: 1, action: id, expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false, ...extra });
const testCase = (steps: TestCaseStep[], extra: Partial<TestCase> = {}): TestCase => ({ id: 's', sessionId: 's', title: 't', status: 'draft', steps, ...extra } as TestCase);
const guessed = { assertion: 'text_contains' as const, assertValue: 'Order saved', target: '#outcome', validation: 'observed' as const };
const clicked = (plan: ReturnType<typeof replayPlan>) => plan.actions.filter((a) => a.kind !== 'checkpoint').map((a) => a.id);

describe('replayPlan', () => {
  it('follows the order and the deletions made in Review', () => {
    const plan = replayPlan(testCase([step('submit'), step('draft'), step('cart', { included: false })]), recording);
    expect(plan.source).toBe('test-case');
    expect(clicked(plan)).toEqual(['submit', 'draft']);
    expect(plan.steps).toBe(2);
  });

  it('numbers the steps it runs from one, so a failure names the step that ran', () => {
    const plan = replayPlan(testCase([step('cart'), step('submit')]), recording);
    expect(plan.actions.map((a) => a.step)).toEqual([1, 2]);
  });

  it('replays the recording when the session has no test case', () => {
    expect(replayPlan(null, recording)).toEqual({ source: 'recording', actions: recording.actions, checkpoints: [], steps: 3, skippedChecks: 0 });
  });

  it('replays the recording when no step of the test case can run', () => {
    const plan = replayPlan(testCase([step('gone')]), recording);
    expect(plan.source).toBe('recording');
    expect(plan.actions).toBe(recording.actions);
  });

  it('leaves out a check of a draft that was only guessed from the recording', () => {
    const plan = replayPlan(testCase([step('submit', guessed)]), recording);
    expect(plan.checkpoints).toEqual([]);
    expect(plan.skippedChecks).toBe(1);
  });

  it('counts only skipped checks on steps that run', () => {
    const steps = [step('submit', guessed), step('draft', { ...guessed, validation: 'passed' }), step('cart', { ...guessed, included: false })];
    expect(replayPlan(testCase(steps), recording).skippedChecks).toBe(1);
    expect(replayPlan(testCase(steps, { status: 'approved' }), recording).skippedChecks).toBe(0);
  });

  it('runs every check of an authorized test case, as a suite does', () => {
    const plan = replayPlan(testCase([step('submit', guessed)], { status: 'approved' }), recording);
    expect(plan.checkpoints).toHaveLength(1);
    expect(plan.checkpoints[0]).toMatchObject({ kind: 'text_contains', expectedValue: 'Order saved', selector: '#outcome' });
  });
});

describe('reviewedChecksOnly', () => {
  const kept = (s: TestCaseStep, extra: Partial<TestCase> = {}) => reviewedChecksOnly(testCase([s], extra)).steps[0]!.assertion;

  it('keeps checkpoints evaluated in the page and checks on steps the reviewer edited', () => {
    expect(kept(step('submit', { ...guessed, validation: 'passed' }))).toBe('text_contains');
    expect(kept(step('submit', { ...guessed, validation: 'failed' }))).toBe('text_contains');
    expect(kept(step('submit', { ...guessed, edited: true }))).toBe('text_contains');
  });

  it('keeps the condition of an If step', () => {
    expect(kept(step('submit', { ...guessed, decision: true }))).toBe('text_contains');
  });

  it('keeps a check an earlier authorized revision had, unchanged, in a new draft', () => {
    const before = step('submit', guessed);
    expect(kept(before, { publishedSnapshot: { steps: [before] } as TestCase['publishedSnapshot'] })).toBe('text_contains');
    const changed = step('submit', { ...guessed, assertValue: 'Order refused' });
    expect(kept(changed, { publishedSnapshot: { steps: [before] } as TestCase['publishedSnapshot'] })).toBeNull();
  });

  it('drops guessed checks in a submitted or rejected case too, and changes nothing else', () => {
    const out = reviewedChecksOnly(testCase([step('submit', guessed)], { status: 'submitted' })).steps[0]!;
    expect(out).toMatchObject({ assertion: null, assertValue: 'Order saved', target: '#outcome', action: 'submit' });
  });
});

describe('caseRecording', () => {
  const own: TestCaseRecording = { session, actions: [click('own', 9)], checkpoints: [] as CheckpointItem[] };

  it('uses the case recording when blocks were inlined into it', () => {
    const stored = testCase([{ ...step('x'), actionId: undefined, blockId: 'b1' }]);
    expect(caseRecording(stored, { ...stored, recording: own }, recording)).toBe(own);
  });

  it('uses the session recording, with steps copied from other test cases', () => {
    const copied = { ...click('copied', 5), id: 'copied+copy-1' };
    const stored = testCase([step('submit')]);
    const out = caseRecording(stored, { ...stored, recording: { session, actions: [copied], checkpoints: [] } }, recording)!;
    expect(out.actions.map((a) => a.id)).toEqual(['draft', 'submit', 'cart', 'copied+copy-1']);
  });

  it('falls back to the case recording when the session recording is gone', () => {
    const stored = testCase([step('submit')]);
    expect(caseRecording(stored, { ...stored, recording: own }, null)).toBe(own);
    expect(caseRecording(stored, stored, null)).toBeNull();
  });
});
