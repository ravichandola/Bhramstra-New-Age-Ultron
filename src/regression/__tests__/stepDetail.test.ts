import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec } from '../../services/exportService';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import { clampDetail, MAX_STEP_DETAILS, parseStepDetails, STEP_DETAILS_ANNOTATION } from '../stepDetail';

const session = {
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', baseUrl: 'http://127.0.0.1:9', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as RecordingSession;
const act = (o: Partial<ActionItem>): ActionItem => ({
  id: 'a', sessionId: 's1', step: 1, kind: 'click', label: 'button "Load"', timestamp: 1, selector: '[data-testid="load"]', durationMs: 0, result: 'Clicked', ...o,
});

/** The step plan a regression spec carries, read back out of its source. */
function planOf(spec: string) {
  const line = spec.split('\n').find((l) => l.includes(`type: "${STEP_DETAILS_ANNOTATION}"`));
  if (!line) return null;
  const text = /description: (".*") \}\);$/.exec(line)![1]!;
  return parseStepDetails(JSON.parse(text) as string);
}

describe('the step plan in a regression spec', () => {
  const actions = [
    act({ id: 'e', step: 1, kind: 'input', label: 'Enter the email', elementType: 'text', inputValue: 'alice@example.com', selector: '#email' }),
    act({ id: 'p', step: 2, kind: 'input', label: 'Enter the password in the "Password" field', elementType: 'password', inputValue: 'hunter2-secret', selector: '#pw' }),
    act({ id: 'b', step: 3, kind: 'click', label: 'Click the "Sign in" button', selector: '#go' }),
    act({ id: 'c', step: 4, kind: 'checkpoint', label: 'Text equals: Welcome back', selector: '#hello', timestamp: 5 }),
  ];
  const checks = [{ id: 'c1', sessionId: 's1', kind: 'text_equals', selector: '#hello', expectedValue: 'Welcome back', actualValue: 'Welcome back', status: 'pass', createdAt: 5 } as CheckpointItem];

  it('lists every step in order with its action, data and the checks, and ends with the safety net', () => {
    const plan = planOf(buildPlaywrightSpec(session, actions, checks, { regression: true, stepExpected: { 4: 'The greeting names the user' } }))!;
    expect(plan.map((p) => p.type)).toEqual(['action', 'action', 'action', 'check', 'safety']);
    expect(plan[0]).toMatchObject({ title: 'Step 1: Enter the email', action: 'Enter the email', data: '[email]' });
    expect(JSON.stringify(plan)).not.toContain('alice@example.com');
    expect(plan[2]).toMatchObject({ action: 'Click the "Sign in" button' });
    expect(plan[2]).not.toHaveProperty('data');
    expect(plan[3]).toMatchObject({ action: 'Check the page', verify: 'Text equals: Welcome back', expected: 'The greeting names the user' });
    expect(plan[4]!.title).toBe('Safety checks: no page error, no 5xx, no console error');
  });

  it('uses the same title as the test.step, so a result can be joined to it', () => {
    const spec = buildPlaywrightSpec(session, actions, checks, { regression: true });
    for (const p of planOf(spec)!) expect(spec).toContain(`test.step(${JSON.stringify(p.title)}`);
  });

  it('never puts a typed password or a secret value in the plan, or anywhere else in the spec data', () => {
    const spec = buildPlaywrightSpec({ ...session, testData: [{ name: 'otp', envName: 'TEST_OTP', kind: 'otp', secret: true, fieldLabel: 'Code', defaultValue: '' }] }, [...actions, act({ id: 'o', step: 5, kind: 'input', label: 'Enter the code', dataRef: 'otp', inputValue: '123456', selector: '#otp' })], checks, { regression: true });
    const plan = planOf(spec)!;
    expect(plan[1]!.data).toBe('(hidden)');
    expect(plan.find((p) => p.title.includes('Enter the code'))!.data).toBe('(secret, set when the test runs)');
    expect(JSON.stringify(plan)).not.toContain('123456');
    expect(JSON.stringify(plan)).not.toContain('hunter2');
  });

  it('is left out of a plain export', () => {
    expect(planOf(buildPlaywrightSpec(session, actions, checks))).toBeNull();
  });
});

describe('parseStepDetails and clampDetail', () => {
  it('reads a well-formed plan, keeps one line per field and drops what is not a step', () => {
    const text = JSON.stringify([{ title: 'Step 1', type: 'check', action: 'Check\nthe   page', verify: 'x'.repeat(900) }, { nope: 1 }, 7, { title: 't', action: 'a', type: 'weird' }]);
    const parsed = parseStepDetails(text);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ type: 'check', action: 'Check the page' });
    expect(parsed[0]!.verify).toHaveLength(300);
    expect(parsed[1]!.type).toBe('action');
  });

  it('gives an empty plan for anything that is not a JSON list', () => {
    for (const bad of [undefined, '', 'not json', '{}', '"x"']) expect(parseStepDetails(bad)).toEqual([]);
  });

  it('caps the number of steps and omits empty optional fields', () => {
    const many = Array.from({ length: MAX_STEP_DETAILS + 20 }, (_, i) => ({ title: `Step ${i}`, type: 'action', action: 'a' }));
    expect(parseStepDetails(JSON.stringify(many))).toHaveLength(MAX_STEP_DETAILS);
    expect(clampDetail({ title: 't', type: 'action', action: 'a', data: '', expected: '' })).toEqual({ title: 't', type: 'action', action: 'a' });
  });
});
