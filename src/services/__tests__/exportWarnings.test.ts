import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec, buildTestStepsMarkdown } from '../exportService';

const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
const plan = (matchCount: number, fragile = false, unsupported?: string): any => ({
  version: 1,
  selector: '',
  selectedId: 'c0',
  frames: [],
  documentId: 'd',
  unsupported,
  candidates: [{ id: 'c0', steps: [{ kind: 'testId', value: 'go' }], matchCount, fragile, reason: '' }],
});
const act = (step: number, locator?: any): any => ({
  id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click ${step}`, timestamp: 0,
  selector: '#x', durationMs: 0, result: 'Clicked', locator,
});

describe('export warnings', () => {
  const actions = [act(1, plan(3)), act(2, plan(1, true)), act(3, plan(1))];

  it('keeps the spec runnable and marks risky steps instead of throwing', () => {
    const pw = buildPlaywrightSpec(session, actions, []);
    expect(pw).not.toContain('throw new Error');
    expect(pw).toContain('test.step("⚠ Step 1: Click 1"');
    expect(pw).toContain('// WARNING: Locator matched 3 elements');
    expect(pw).toContain('test.step("⚠ Step 2: Click 2"');
    expect(pw).toContain('// WARNING: Positional CSS locator');
    expect(pw).toContain('test.step("Step 3: Click 3"');
    expect(pw).toContain('page.getByTestId("go").click()');
  });

  it('marks the same steps in the Markdown export', () => {
    const md = buildTestStepsMarkdown(session, actions, []);
    expect(md).toContain('⚠ Click 1');
    expect(md).toContain('⚠ Click 2');
    expect(md).not.toContain('⚠ Click 3');
  });
});
