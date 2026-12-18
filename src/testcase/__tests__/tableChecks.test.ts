import { describe, expect, it } from 'vitest';
import { specFor } from '../../tables/__tests__/fixtures';
import { describeTableCheck } from '../../tables/describe';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import { buildTestCaseMarkdown, buildTestCasePlaywright, planTestCase } from '../export';
import { generateTestCase } from '../generate';
import type { TestCase, TestCaseStep } from '../types';

const session = {
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped',
  startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as RecordingSession;
const act = (o: Partial<ActionItem>): ActionItem => ({
  id: 'a', sessionId: 's1', step: 1, kind: 'click', label: 'button "Save"', timestamp: 1, selector: '#save', durationMs: 0, result: 'Clicked', ...o,
});
const table = specFor({ type: 'rowCount', cmp: 'eq', value: 3 }, { columns: [{ name: 'Invoice' }] });
const cp = { id: 'c1', sessionId: 's1', kind: 'table', selector: '#grid', expectedValue: '', actualValue: '', status: 'pass', createdAt: 5, table } as CheckpointItem;

describe('generateTestCase with a table check', () => {
  const tc = generateTestCase(session, [act({ id: 'a1', timestamp: 1 }), act({ id: 'a2', step: 2, kind: 'checkpoint', timestamp: 5, selector: '#grid' })], [cp]);
  it('becomes a step that carries the table, a summary and the root selector', () => {
    expect(tc.steps[1]).toMatchObject({ assertion: 'table', table, assertValue: describeTableCheck(table), target: '#grid' });
  });
});

const step = (o: Partial<TestCaseStep>): TestCaseStep => ({
  id: 'x', step: 1, action: 'Do', expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false, ...o,
});
const caseOf = (steps: TestCaseStep[]): TestCase => ({
  id: 's1', sessionId: 's1', title: 'T', objective: 'o', preconditions: 'p', steps, status: 'approved', generatedAt: 0, reviewer: 'r', decidedAt: 1,
} as unknown as TestCase);

describe('planTestCase with table checks', () => {
  const actions = [act({ id: 'a1', timestamp: 10, step: 1 }), act({ id: 'a2', timestamp: 20, step: 2 })];
  const tableStep = (o: Partial<TestCaseStep> = {}) => step({ id: 't1', action: 'Verify table', assertion: 'table', assertValue: 'x', target: '#grid', table, ...o });

  it('places a step with no action and a valid table check in order', () => {
    const plan = planTestCase(caseOf([step({ id: 's1', actionId: 'a1' }), tableStep(), step({ id: 's2', actionId: 'a2', step: 3 })]), actions, []);
    expect(plan.outActions.map((a) => a.id)).toEqual(['a1', 'check-t1', 'a2']);
    expect(plan.outChecks).toHaveLength(1);
    expect(plan.outChecks[0]).toMatchObject({ kind: 'table', selector: '#grid', table });
    expect(plan.outActions[1]!.step).toBe(2);
    expect(plan.outActions[2]!.step).toBe(3);
  });

  it('runs the exported check in that order', () => {
    const out = buildTestCasePlaywright(caseOf([step({ id: 's1', actionId: 'a1' }), tableStep()]), session, actions, []);
    expect(out).toContain('await checkTable(page.locator("#grid")');
    expect(out.indexOf('#save')).toBeLessThan(out.indexOf('await checkTable(page'));
  });

  it('does not run a table step whose details are missing or invalid', () => {
    const plan = planTestCase(caseOf([tableStep({ table: undefined }), tableStep({ id: 't2', table: { ...table, version: 2 } as any })]), actions, []);
    expect(plan.outActions).toEqual([]);
    expect(plan.manual).toHaveLength(2);
  });

  it('still does not run other assertion-only steps without an action', () => {
    const plan = planTestCase(caseOf([step({ id: 'v', assertion: 'visible', assertValue: '', target: '#x' })]), actions, []);
    expect(plan.outActions).toEqual([]);
    expect(plan.outChecks).toEqual([]);
  });

  it('carries the reviewer\'s edited table into a recorded checkpoint', () => {
    const edited = { ...table, check: { type: 'rowCount', cmp: 'eq', value: 9 } } as typeof table;
    const recorded = [act({ id: 'a1', step: 1, kind: 'checkpoint', timestamp: 5, selector: '#grid' })];
    const plan = planTestCase(caseOf([tableStep({ id: 'tcs-a1', actionId: 'a1', table: edited })]), recorded, [cp]);
    expect(plan.outChecks[0]!.table).toEqual(edited);
  });

  it('shows the summary line in Markdown', () => {
    const md = buildTestCaseMarkdown(caseOf([tableStep({ assertValue: describeTableCheck(table) })]));
    expect(md).toContain('Table check: Row count is 3');
  });
});
