import { describe, expect, it } from 'vitest';
import type { ReusableBlock } from '../../blocks/types';
import type { TestCase, TestCaseStep } from '../types';
import { validateTestCase } from '../validate';

const step = (over: Partial<TestCaseStep> = {}): TestCaseStep => ({
  id: 's1',
  step: 1,
  action: 'Click Sign in',
  expected: 'Login form opens',
  assertion: null,
  assertValue: '',
  target: '#sign-in',
  observed: '',
  validation: 'observed',
  included: true,
  edited: false,
  ...over,
});

const baseCase = (over: Partial<TestCase> = {}): TestCase => ({
  id: 'tc-1',
  sessionId: 'sess-1',
  title: 'User signs in',
  objective: '',
  preconditions: '',
  steps: [step({ actionId: 'a1' })],
  status: 'draft',
  generatedAt: 1000,
  ...over,
});

describe('validateTestCase', () => {
  it('allows a valid manual-only case to be submitted for review while flagging automation readiness', () => {
    const tc = baseCase({ steps: [step({ actionId: undefined, target: '' })] });
    const res = validateTestCase(tc);
    expect(res.canSubmitForReview).toBe(true);
    expect(res.blockers).toHaveLength(0);
    expect(res.automationReady).toBe(false);
    expect(res.readiness.some((r) => r.target.kind === 'step' && r.target.stepId === 's1')).toBe(true);
  });

  it('reports missing title, no included steps, missing expected result, and invalid assertion inputs', () => {
    const tc = baseCase({
      title: '   ',
      steps: [
        step({ id: 's1', expected: '', assertion: 'count', assertValue: 'abc' }),
      ],
    });
    const res = validateTestCase(tc);
    expect(res.canSubmitForReview).toBe(false);
    expect(res.blockers.map((b) => b.target)).toEqual(
      expect.arrayContaining([
        { kind: 'title' },
        { kind: 'step', stepId: 's1' },
      ]),
    );
    expect(res.blockers.some((b) => b.message.includes('non-negative whole number'))).toBe(true);

    const noSteps = validateTestCase(baseCase({ steps: [step({ included: false })] }));
    expect(noSteps.canSubmitForReview).toBe(false);
    expect(noSteps.blockers.some((b) => b.target.kind === 'steps')).toBe(true);
  });

  it('reports unresolved Block references and broken data set references', () => {
    const blocks: ReusableBlock[] = [];
    const tc = baseCase({
      steps: [step({ id: 's1', blockId: 'blk-missing' })],
      dataSets: [
        {
          id: 'row-1',
          name: 'Bad row',
          enabled: true,
          values: {},
          outcome: { stepId: 'deleted-step', assertion: 'visible', value: '', stopAfter: true },
        },
      ],
    });
    const res = validateTestCase(tc, { blocks });
    expect(res.canSubmitForReview).toBe(false);
    expect(res.blockers.some((b) => b.target.kind === 'step' && b.target.stepId === 's1')).toBe(true);
    expect(res.blockers.some((b) => b.target.kind === 'dataSet' && b.target.rowId === 'row-1')).toBe(true);
  });
});

describe('validateTestCase length', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => step({ id: `s${i}`, step: i + 1, actionId: `a${i}` }));
  const longIssue = (tc: TestCase, blocks?: ReusableBlock[]) => validateTestCase(tc, { blocks }).readiness.find((r) => r.id === 'case-too-long');

  it('is fine at exactly 2,000 included steps and a readiness issue at 2,001', () => {
    expect(longIssue(baseCase({ steps: many(2000) }))).toBeUndefined();
    expect(longIssue(baseCase({ steps: many(2001) }))?.message).toContain('2001 steps');
  });

  it('does not count steps that are left out', () => {
    expect(longIssue(baseCase({ steps: [...many(2000), step({ id: 'x', included: false })] }))).toBeUndefined();
  });

  it('counts the steps of a reusable block after it is inlined', () => {
    const block = { id: 'b', name: 'Pay', updatedAt: 0, steps: many(1500), recording: { session: {}, actions: [], checkpoints: [] } } as unknown as ReusableBlock;
    const uses = (id: string) => step({ id, actionId: undefined, blockId: 'b' });
    expect(longIssue(baseCase({ steps: [uses('u1')] }), [block])).toBeUndefined();
    expect(longIssue(baseCase({ steps: [uses('u1'), uses('u2')] }), [block])?.message).toContain('3000 steps');
  });
});
