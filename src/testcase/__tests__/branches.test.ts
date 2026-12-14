import { describe, expect, it } from 'vitest';
import type { ActionItem, RecordingSession } from '../../types/session';
import { activeSteps, insertStep, moveToPlace, newDecisionStep, normalizeBranches, withCondition } from '../branches';
import { buildTestCasePlaywright, planTestCase } from '../export';
import { deleteStep, moveStep } from '../steps';
import type { TestCase, TestCaseStep } from '../types';

const step = (id: string, extra: Partial<TestCaseStep> = {}): TestCaseStep => ({
  id, actionId: `a-${id}`, step: 0, action: `Click ${id}`, expected: '', assertion: null, assertValue: '', target: '', observed: '',
  validation: 'observed', included: true, edited: false, ...extra,
});
const action = (id: string, at: number): ActionItem => ({
  id: `a-${id}`, sessionId: 's', step: at, kind: 'click', label: `button "${id}"`, selector: `#${id}`, timestamp: at, durationMs: 0, result: 'ok',
});

const yes = (decisionId: string) => ({ decisionId, path: 'then' as const });
const no = (decisionId: string) => ({ decisionId, path: 'else' as const });
const condition = withCondition(newDecisionStep('if'), { assertValue: 'Welcome back' });
/** open, If { member | join }, pay */
const flow = [step('open'), condition, step('member', { branch: yes('if') }), step('join', { branch: no('if') }), step('pay')];
const ids = (steps: readonly TestCaseStep[]) => steps.map((s) => `${s.id}${s.branch ? `:${s.branch.path}` : ''}`);

describe('branches', () => {
  it('keeps the list in reading order and drops references to no earlier If', () => {
    const jumbled = [step('open'), condition, step('join', { branch: no('if') }), step('pay'), step('member', { branch: yes('if') }), step('lost', { branch: yes('gone') })];
    expect(ids(normalizeBranches(jumbled))).toEqual(['open', 'if', 'member:then', 'join:else', 'pay', 'lost']);
  });

  it('adds to a side and moves between sides, but never an If inside itself', () => {
    const added = insertStep(flow, step('more'), { ref: yes('if') });
    expect(ids(added)).toEqual(['open', 'if', 'member:then', 'more:then', 'join:else', 'pay']);
    expect(ids(moveToPlace(added, 'pay', { ref: no('if'), beforeId: 'join' }))).toEqual(['open', 'if', 'member:then', 'more:then', 'pay:else', 'join:else']);
    expect(ids(moveToPlace(flow, 'if', { ref: yes('if') }))).toEqual(ids(flow));
  });

  it('moves an If with everything under it, and a step takes the side it moves onto', () => {
    expect(ids(moveStep(flow, 'if', 0))).toEqual(['if', 'member:then', 'join:else', 'open', 'pay']);
    expect(ids(moveStep(flow, 'pay', 3))).toEqual(['open', 'if', 'member:then', 'pay:else', 'join:else']);
  });

  it('keeps the steps of a removed If, and leaves out both sides of an excluded one', () => {
    expect(ids(deleteStep(flow, 'if'))).toEqual(['open', 'member', 'join', 'pay']);
    expect(ids(activeSteps(flow.map((s) => (s.id === 'if' ? { ...s, included: false } : s))))).toEqual(['open', 'pay']);
  });
});

describe('branches in the spec', () => {
  const tc: TestCase = { id: 's', sessionId: 's', title: 'Checkout', objective: '', preconditions: '', status: 'approved', generatedAt: 0, steps: flow };
  const actions = ['open', 'member', 'join', 'pay'].map((id, i) => action(id, i + 1));
  const session = { id: 's', origin: 'shop.test', baseUrl: 'https://shop.test', entryRoute: '/', startedAt: 0, targetLabel: 'Shop', segments: [], gaps: [] } as unknown as RecordingSession;

  it('guards each side with how the condition came out', () => {
    const plan = planTestCase(tc, actions, []);
    expect(plan.outActions.map((a) => a.branch?.map((b) => `${b.flag}=${b.is}`).join() ?? '')).toEqual(['', '', 'branch1=true', 'branch1=false', '']);

    const spec = buildTestCasePlaywright(tc, session, actions, []);
    expect(spec).toContain('let branch1 = false;');
    expect(spec).toContain('branch1 = true;');
    expect(spec).toMatch(/if \(branch1\) await test\.step\("Step 3: /);
    expect(spec).toMatch(/if \(!branch1\) await test\.step\("Step 4: /);
    expect(spec).toMatch(/^  await test\.step\("Step 5: /m);
  });

  it('asks for every outer condition of a nested If', () => {
    const inner = { ...withCondition(newDecisionStep('inner'), { assertValue: 'Gold' }), branch: yes('if') };
    const nested = { ...tc, steps: [condition, inner, step('member', { branch: no('inner') })] };
    const guard = planTestCase(nested, actions, []).outActions.at(-1)!.branch;
    expect(guard).toEqual([{ flag: 'branch1', is: true }, { flag: 'branch2', is: false }]);
  });
});
