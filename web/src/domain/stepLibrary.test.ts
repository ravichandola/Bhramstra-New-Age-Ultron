import { describe, expect, it } from 'vitest';
import { blockStepFor } from '../shared-kernel/testCases';
import { buildStepLibrary, stepFromLibrary, type LibraryCase } from './stepLibrary';
import type { SharedTestCaseStep } from './testCase';

const table = { version: 1, source: 'native', columns: [], scope: 'all', check: { type: 'rowCount', cmp: 'eq', value: 2 } } as any;
const base = { id: 's1', step: 1, action: 'Check invoices', expected: '', assertion: null, assertValue: '', target: '#t', observed: '', validation: 'inferred', included: true, edited: false } as SharedTestCaseStep;
const from = (steps: SharedTestCaseStep[]): LibraryCase => ({ id: 'c1', title: 'T', steps, recording: null, dataSets: [] });

describe('step library with table checks', () => {
  it('lists steps with different table checks separately and keeps old keys unchanged', () => {
    const plain = buildStepLibrary([from([base])]);
    expect(plain[0]!.key).toBe(JSON.stringify(['No page', 'check invoices', '', '', '#t']));
    const other = { ...base, id: 's2', assertion: 'table', assertValue: 'Row count is 2', table } as SharedTestCaseStep;
    const two = buildStepLibrary([from([{ ...other }, { ...other, id: 's3', table: { ...table, check: { type: 'rowCount', cmp: 'eq', value: 3 } } }])]);
    expect(two).toHaveLength(2);
  });

  it('copies the table onto a step that runs a block', () => {
    const entry = { key: 'k', page: 'p', usedIn: 1, step: { ...base, assertion: 'table', assertValue: 'Row count is 2', table } as SharedTestCaseStep };
    const block = { id: 'lib-k', name: 'n', steps: [base] } as any;
    expect(stepFromLibrary(entry, block, 'new').table).toEqual(table);
    expect(blockStepFor(block, 'x').table).toBeUndefined();
  });
});
