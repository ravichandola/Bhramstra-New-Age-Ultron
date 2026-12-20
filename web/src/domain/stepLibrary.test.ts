import { describe, expect, it } from 'vitest';
import { blockStepFor } from '../shared-kernel/testCases';
import { buildStepLibrary, libraryBlock, stepFromLibrary, type LibraryCase } from './stepLibrary';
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

describe('libraryBlock with data rows', () => {
  it('still makes a block of a step a data row sets a value in', () => {
    const typed = { ...base, id: 's-email', actionId: 'a-email', action: 'Type the email' } as SharedTestCaseStep;
    const recording = {
      session: { id: 'rec', entryRoute: '/login' },
      actions: [{ id: 'a-email', kind: 'input', label: 'Email', step: 1, timestamp: 1, selector: '#email', pageName: 'Login' }],
      checkpoints: [],
    } as any;
    const rows = [{ id: 'r1', name: 'Other email', enabled: true, values: { 'a-email': 'x@y.co' } }];
    const source: LibraryCase = { id: 'c1', title: 'T', steps: [typed], recording, dataSets: rows };
    const block = libraryBlock({ key: 'k', page: 'p', usedIn: 1, step: typed, source }, 5);
    expect(block).toMatchObject({ steps: [{ id: 's-email' }], recording: { actions: [{ id: 'a-email' }] } });
    // The case the block was taken from is not changed.
    expect(rows[0]!.values).toEqual({ 'a-email': 'x@y.co' });
  });
});
