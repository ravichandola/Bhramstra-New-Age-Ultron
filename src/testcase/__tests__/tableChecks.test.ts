import { describe, expect, it } from 'vitest';
import { ELEMENT_CHECKPOINT_KINDS, CHECKPOINT_KINDS, kindNeedsValue, selectableKinds } from '../../shared/checkpointKinds';
import type { TableSpec } from '../../tables/types';
import { isAutomatedCheck, withAssertion } from '../checks';
import { submitBlocker } from '../generate';
import type { TestCase, TestCaseStep } from '../types';
import { validateTestCase } from '../validate';

const table: TableSpec = { version: 1, source: 'native', columns: [{ name: 'Status' }], scope: 'all', check: { type: 'rowCount', cmp: 'eq', value: 3 } };
const step = (over: Partial<TestCaseStep> = {}): TestCaseStep => ({
  id: 's1', step: 1, action: 'Check the invoices', expected: 'Three invoices', assertion: 'table', assertValue: 'Row count is 3', table,
  target: 'table#invoices', observed: '', validation: 'observed', included: true, edited: false, ...over,
});
const testCase = (steps: TestCaseStep[]): TestCase => ({
  id: 'tc', sessionId: 's', title: 'Invoices', objective: '', preconditions: '', steps, status: 'draft', generatedAt: 1, authorChecked: true,
} as TestCase);

describe('check kinds', () => {
  it('has a table kind that is kept out of the generic element lists', () => {
    expect(CHECKPOINT_KINDS).toContain('table');
    expect(ELEMENT_CHECKPOINT_KINDS).not.toContain('table');
    expect(kindNeedsValue('table')).toBe(false);
  });
  it('offers the table kind only to a step that already has it', () => {
    expect(selectableKinds(null)).not.toContain('table');
    expect(selectableKinds('visible')).not.toContain('table');
    expect(selectableKinds('table')).toContain('table');
  });
});

describe('isAutomatedCheck', () => {
  it('needs a valid table payload for a table check, whatever the summary says', () => {
    expect(isAutomatedCheck(step())).toBe(true);
    expect(isAutomatedCheck(step({ table: undefined }))).toBe(false);
    expect(isAutomatedCheck(step({ table: { ...table, check: { type: 'rowCount', cmp: 'eq', value: -1 } } }))).toBe(false);
  });
  it('keeps the rules for the other kinds', () => {
    expect(isAutomatedCheck(step({ assertion: null }))).toBe(false);
    expect(isAutomatedCheck(step({ assertion: 'visible', assertValue: '', table: undefined }))).toBe(true);
    expect(isAutomatedCheck(step({ assertion: 'text_equals', assertValue: ' ', table: undefined }))).toBe(false);
    expect(isAutomatedCheck(step({ assertion: 'text_equals', assertValue: 'Paid', table: undefined }))).toBe(true);
  });
});

describe('withAssertion', () => {
  it('drops the table when the kind changes', () => {
    const next = withAssertion(step(), 'visible');
    expect(next.assertion).toBe('visible');
    expect('table' in next).toBe(false);
    expect(withAssertion(step(), null).assertion).toBeNull();
  });
  it('keeps the table when it stays a table check', () => {
    expect(withAssertion(step(), 'table').table).toBe(table);
  });
});

describe('a case with a table check', () => {
  it('has no blocker when the check is complete', () => {
    expect(validateTestCase(testCase([step({ actionId: 'a1' })])).blockers).toHaveLength(0);
    expect(submitBlocker(testCase([step()]))).toBeNull();
  });
  it('is blocked, with the reason, when the check is incomplete', () => {
    const broken = step({ table: { ...table, check: { type: 'row', row: { by: 'index', value: 0 }, present: true } } });
    const res = validateTestCase(testCase([broken]));
    expect(res.blockers.map((b) => b.message)).toEqual(expect.arrayContaining([expect.stringContaining('table check: The row number must be 1 or more.')]));
    expect(submitBlocker(testCase([broken]))).toBe('Step 1: the table check is incomplete, or set the check to None.');
  });
  it('is blocked when the table is missing', () => {
    expect(validateTestCase(testCase([step({ table: undefined })])).blockers.length).toBeGreaterThan(0);
  });
});

describe('leaving the table kind', () => {
  it('drops the summary kept as the step value, and keeps a value on other changes', async () => {
    const { withAssertion } = await import('../checks');
    const step = { assertion: 'table', assertValue: 'In the row where Invoice = "INV-1", Status equals "Paid"', table: { version: 1 } } as never;
    expect(withAssertion(step, 'text_equals')).toMatchObject({ assertion: 'text_equals', assertValue: '' });
    expect(withAssertion(step, 'text_equals')).not.toHaveProperty('table');
    expect(withAssertion({ assertion: 'text_equals', assertValue: 'Hello' } as never, 'visible')).toMatchObject({ assertValue: 'Hello' });
  });
});
