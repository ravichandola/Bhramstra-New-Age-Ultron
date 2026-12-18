import { describe, expect, it } from 'vitest';
import { isAutomatedCheck, type TableSpec, type TestCaseStep } from '../shared-kernel/testCases';
import { newTableCheckStep, tablesFromRecording } from './tableChecks';

const spec = (cols = ['Invoice', 'Status']): TableSpec => ({
  version: 1, source: 'native', scope: 'all', columns: cols.map((name) => ({ name })),
  check: { type: 'row', row: { by: 'cell', column: { name: cols[0]! }, value: 'INV-1' }, present: true },
});
const step = (over: Partial<TestCaseStep>): TestCaseStep => ({
  id: 's', step: 1, action: 'a', expected: '', assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false, ...over,
});

describe('tablesFromRecording', () => {
  it('finds nothing without a table step', () => {
    expect(tablesFromRecording({ steps: [step({ assertion: 'visible' })] })).toEqual([]);
  });
  it('lists each table once, with frame and a blank check', () => {
    const steps = [
      step({ id: 'a', assertion: 'table', table: spec(), target: '#inv' }),
      step({ id: 'b', assertion: 'table', table: spec(), target: '#inv' }),
      step({ id: 'c', assertion: 'table', table: spec(['Name']), target: '#users', frameSelector: 'iframe#f' }),
      step({ id: 'd', assertion: 'visible', table: spec(), target: '#x' }),
    ];
    const tables = tablesFromRecording({ steps });
    expect(tables.map((t) => t.target)).toEqual(['#inv', '#users']);
    expect(tables[1]!.frameSelector).toBe('iframe#f');
    expect(tables[0]!.table.check.type).toBe('rowCount');
  });
});

describe('newTableCheckStep', () => {
  it('builds a check with no action that can be run', () => {
    const [choice] = tablesFromRecording({ steps: [step({ assertion: 'table', table: spec(), target: '#inv', frameSelector: 'iframe' })] });
    const s = newTableCheckStep({ steps: [step({}), step({})] }, choice!);
    expect(s).toMatchObject({ step: 3, assertion: 'table', target: '#inv', frameSelector: 'iframe', included: true, edited: true, validation: 'inferred' });
    expect(s.actionId).toBeUndefined();
    expect(s.assertValue).toBe(s.expected);
    expect(s.assertValue).toMatch(/^Row count/);
    expect(isAutomatedCheck(s)).toBe(true);
  });
});
