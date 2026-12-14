import { describe, expect, it } from 'vitest';
import { expandBlocks } from '../../blocks/expand';
import { buildPlaywrightSpec } from '../../services/exportService';
import type { ActionItem, RecordingSession } from '../../types/session';
import { planTestCase } from '../export';
import type { TestCase, TestCaseStep } from '../types';
import { cleanStepWait, stepWait, waitChoices } from '../waits';

const session = { id: 's', origin: 'http://app.test', entryRoute: '/', startedAt: 0, segments: [], gaps: [] } as unknown as RecordingSession;
const click = (id: string, timestamp: number): ActionItem => ({ id, sessionId: 's', step: 1, kind: 'click', elementType: 'button', label: `Click ${id}`, selector: `#${id}`, timestamp, durationMs: 0, result: '' });
const step = (id: string, extra: Partial<TestCaseStep> = {}): TestCaseStep => ({ id, actionId: id, step: 1, action: `Click ${id}`, expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'passed', included: true, edited: false, ...extra });
const spec = (steps: TestCaseStep[]) => {
  const actions = [click('pay', 1), click('next', 10)];
  const plan = planTestCase({ id: 't', sessionId: 's', steps } as TestCase, actions, []);
  return buildPlaywrightSpec(session, plan.outActions, plan.outChecks, { regression: true });
};

describe('a step that may take longer', () => {
  it('gives its actions, page loads and checks that long, then puts the usual timeouts back', () => {
    const out = spec([step('pay', { timeoutSec: 45, assertion: 'visible', target: '#done' }), step('next')]);
    expect(out).toContain('page.context().setDefaultTimeout(45000);');
    expect(out).toContain('page.context().setDefaultNavigationTimeout(45000);');
    expect(out).toContain('await expect.configure({ timeout: 45000 })(');
    expect(out).toContain('page.context().setDefaultTimeout(15000);');
    expect(out).toContain('page.goto(`${BASE_URL}/`, { timeout: 45000 });');
    // The step and its check both get the time, and the whole test has room for them.
    expect(out).toContain('test.setTimeout(150000);');
    const second = out.slice(out.indexOf('await test.step("Step 3'), out.indexOf('Safety checks', out.indexOf('await test.step("Step 3')));
    expect(second).not.toContain('45000');
  });

  it('changes nothing for a case without one', () => {
    const out = spec([step('pay'), step('next')]);
    expect(out).not.toContain('setDefaultTimeout');
    expect(out).not.toContain('test.setTimeout');
  });

  it('set on a block step, covers the steps the block runs', () => {
    const block = { id: 'b', name: 'Pay', updatedAt: 0, steps: [step('pay')], recording: { session, actions: [click('pay', 1)], checkpoints: [] } };
    const uses = step('use', { actionId: undefined, blockId: 'b', timeoutSec: 90 });
    const out = expandBlocks([block])({ id: 't', sessionId: 's', steps: [uses] } as TestCase) as TestCase;
    expect(out.steps.map((s) => s.timeoutSec)).toEqual([90]);
  });

  it('accepts only whole seconds from 1 to 600', () => {
    expect([cleanStepWait('45'), cleanStepWait(30.9), cleanStepWait(9000), cleanStepWait(0), cleanStepWait(''), cleanStepWait('abc')]).toEqual([45, 30, 600, undefined, undefined, undefined]);
  });
});

describe('changes made to a library step in a test', () => {
  const inner = step('pay', { expected: 'Paid', assertion: 'visible', target: '#done' });
  const block = { id: 'lib-1', name: 'Pay', updatedAt: 0, steps: [inner], recording: { session, actions: [click('pay', 1)], checkpoints: [] } };
  const run = (use: Partial<TestCaseStep>) =>
    (expandBlocks([block])({ id: 't', sessionId: 's', steps: [step('use', { actionId: undefined, blockId: 'lib-1', ...use })] } as TestCase) as TestCase).steps[0];

  it('are what runs: its check, expected result and optional replace the block step’s own', () => {
    expect(run({ ownCheck: true, expected: 'Receipt', assertion: 'text_contains', assertValue: 'Thanks', target: '#msg', optional: true }))
      .toMatchObject({ expected: 'Receipt', assertion: 'text_contains', assertValue: 'Thanks', target: '#msg', optional: true, actionId: 'pay~use' });
    // Removing the check removes it from the run.
    expect(run({ ownCheck: true, assertion: null, target: '' })!.assertion).toBeNull();
  });

  it('keep the block’s check for a step added before checks travelled with it', () => {
    expect(run({})).toMatchObject({ assertion: 'visible', target: '#done' });
  });

  it('do not apply to a saved flow, which runs as the flow says', () => {
    const flow = { ...block, id: 'flow-1' };
    const out = expandBlocks([flow])({ id: 't', sessionId: 's', steps: [step('use', { actionId: undefined, blockId: 'flow-1', ownCheck: true, expected: 'Other', assertion: null })] } as TestCase) as TestCase;
    expect(out.steps[0]).toMatchObject({ expected: 'Paid', assertion: 'visible' });
  });
});

describe('a pause before a step', () => {
  it('waits that long once, before the step, without raising the step’s own limits', () => {
    const out = spec([step('pay', { timeoutSec: 60, waitFixed: true, assertion: 'visible', target: '#done' }), step('next')]);
    expect(out.match(/await page\.waitForTimeout\(60000\);/g)).toHaveLength(1);
    expect(out).not.toContain('setDefaultTimeout');
    expect(out).toContain('test.setTimeout(120000);');
    expect(out.indexOf('waitForTimeout(60000)')).toBeLessThan(out.indexOf('.click()'));
  });

  it('is not moved to the next step when its own step runs nothing', () => {
    expect(spec([step('note', { actionId: undefined, timeoutSec: 30, waitFixed: true }), step('next')])).not.toContain('waitForTimeout(30000)');
  });

  it('set on a saved flow happens before its first step only', () => {
    const block = { id: 'b', name: 'Pay', updatedAt: 0, steps: [step('pay'), step('next')], recording: { session, actions: [click('pay', 1), click('next', 10)], checkpoints: [] } };
    const uses = step('use', { actionId: undefined, blockId: 'b', timeoutSec: 90, waitFixed: true });
    const out = expandBlocks([block])({ id: 't', sessionId: 's', steps: [uses] } as TestCase) as TestCase;
    expect(out.steps.map((s) => [s.timeoutSec, s.waitFixed])).toEqual([[90, true], [undefined, undefined]]);
  });

  it('is chosen from the usual times, keeping another one already saved', () => {
    expect(waitChoices(undefined)).toEqual([30, 60, 90, 180]);
    expect(waitChoices(45)).toEqual([30, 45, 60, 90, 180]);
    expect(stepWait('', true)).toEqual({ timeoutSec: undefined, waitFixed: undefined });
  });
});
