import { describe, expect, it } from 'vitest';
import { describeTableCheck } from '../describe';
import type { TableCheck, TableSpec } from '../types';
import { validateTableSpec } from '../validate';

const col = (name: string, key?: string) => ({ name, ...(key ? { key } : {}) });
const spec = (check: TableCheck, over: Partial<TableSpec> = {}): TableSpec => ({
  version: 1, source: 'aria', columns: [col('Invoice', 'invoice'), col('Status', 'status')], scope: 'all', check, ...over,
});

const valid: Record<string, TableCheck> = {
  rowCount: { type: 'rowCount', cmp: 'gte', value: 5 },
  rowCountZero: { type: 'rowCount', cmp: 'eq', value: 0 },
  rowPresent: { type: 'row', row: { by: 'cell', column: col('Invoice'), value: 'INV-001' }, present: true },
  rowMissingByAttr: { type: 'row', row: { by: 'attr', attr: 'data-row-id', value: '42' }, present: false },
  cellEquals: { type: 'cell', row: { by: 'cell', column: col('Invoice'), value: 'INV-001' }, column: col('Status'), match: { op: 'equals', value: 'Paid' } },
  cellByIndex: { type: 'cell', row: { by: 'index', value: 2 }, column: col('Status'), match: { op: 'notEmpty' } },
  columnEvery: { type: 'column', column: col('Status'), quantifier: 'every', match: { op: 'matches', pattern: '^(Paid|Due)$', ignoreCase: true } },
  columnNone: { type: 'column', column: col('Amount'), quantifier: 'none', match: { op: 'number', cmp: 'lt', value: 0 } },
  sorted: { type: 'sorted', column: col('Amount'), direction: 'desc', as: 'number' },
};

describe('validateTableSpec', () => {
  it.each(Object.entries(valid))('accepts %s', (_name, check) => expect(validateTableSpec(spec(check))).toEqual([]));

  it('accepts empty headers in the column list, and finds such a column by position', () => {
    const cols = [col('Invoice'), col(''), col('')];
    expect(validateTableSpec(spec(valid.rowCount!, { columns: cols }))).toEqual([]);
    expect(validateTableSpec(spec({ type: 'sorted', column: { name: '', index: 2 }, direction: 'asc', as: 'text' }, { columns: cols }))).toEqual([]);
  });

  it('accepts patterns that repeat a group without repeating inside it', () => {
    for (const pattern of ['^(Paid|Due)$', '^(\\d{3})+$', '(?:INV-)?\\d+', '[a-z]+ [0-9]+']) {
      expect(validateTableSpec(spec({ type: 'column', column: col('Status'), quantifier: 'every', match: { op: 'matches', pattern } }))).toEqual([]);
    }
  });

  it('accepts a table that is found by its columns', () => {
    expect(validateTableSpec(spec(valid.rowCount!, { locate: 'columns' }))).toEqual([]);
  });

  it('accepts a structural table with its layout', () => {
    expect(validateTableSpec(spec(valid.rowCount!, { source: 'structural', layout: { rowSelector: ':scope > .row', cellSelector: ':scope > .cell' }, fragile: true }))).toEqual([]);
  });

  it.each([
    ['nothing', undefined],
    ['text', 'table'],
    ['a list', []],
    ['a newer version', { ...spec(valid.rowCount!), version: 2 }],
    ['an unknown source', { ...spec(valid.rowCount!), source: 'canvas' }],
    ['no scope', { ...spec(valid.rowCount!), scope: undefined }],
    ['columns that are not a list', { ...spec(valid.rowCount!), columns: 'a' }],
    ['a column with no name text', { ...spec(valid.rowCount!), columns: [{}] }],
    ['a position among tables that is not a whole number', { ...spec(valid.rowCount!), locate: 'columns', locateNth: 1.5 }],
    ['a position among tables below 1', { ...spec(valid.rowCount!), locate: 'columns', locateNth: 0 }],
    ['an unknown way to find the table', { ...spec(valid.rowCount!), locate: 'xpath' }],
    ['a fractional column count', { ...spec(valid.rowCount!, { layout: { rowSelector: 'x', cellSelector: 'y', chunk: 0.5 } }) }],
    ['a nested repeat in a pattern', { ...spec({ type: 'column', column: col('Status'), quantifier: 'every', match: { op: 'matches', pattern: '^(a+)+$' } }) }],
    ['a nested repeat inside a group', { ...spec({ type: 'column', column: col('Status'), quantifier: 'every', match: { op: 'matches', pattern: '((\\w+\\s?)+)x' } }) }],
    ['a check on a column with no name, key or position', { ...spec({ type: 'sorted', column: col(' '), direction: 'asc', as: 'text' }) }],
    ['a broken layout', { ...spec(valid.rowCount!), layout: { rowSelector: 'x' } }],
    ['an unknown check', { ...spec(valid.rowCount!), check: { type: 'sum' } }],
  ])('refuses %s', (_name, value) => expect(validateTableSpec(value).length).toBeGreaterThan(0));

  it.each([
    ['a negative row count', { type: 'rowCount', cmp: 'eq', value: -1 }],
    ['a fractional row count', { type: 'rowCount', cmp: 'eq', value: 1.5 }],
    ['an unknown comparison', { type: 'rowCount', cmp: 'near', value: 1 }],
    ['a row without presence', { type: 'row', row: { by: 'index', value: 1 } }],
    ['row zero', { type: 'row', row: { by: 'index', value: 0 }, present: true }],
    ['an unknown row attribute', { type: 'row', row: { by: 'attr', attr: 'id', value: '1' }, present: true }],
    ['a row key with no value', { type: 'row', row: { by: 'cell', column: col('Invoice') }, present: true }],
    ['a cell with no comparison', { type: 'cell', row: { by: 'index', value: 1 }, column: col('A') }],
    ['an unknown quantifier', { type: 'column', column: col('A'), quantifier: 'most', match: { op: 'empty' } }],
    ['a number that is not finite', { type: 'column', column: col('A'), quantifier: 'every', match: { op: 'number', cmp: 'eq', value: Infinity } }],
    ['a pattern that does not compile', { type: 'column', column: col('A'), quantifier: 'every', match: { op: 'matches', pattern: '(' } }],
    ['a pattern that is too long', { type: 'column', column: col('A'), quantifier: 'every', match: { op: 'matches', pattern: 'a'.repeat(201) } }],
    ['a sort with no direction', { type: 'sorted', column: col('A'), as: 'text' }],
    ['a sort with no order type', { type: 'sorted', column: col('A'), direction: 'asc', as: 'colour' }],
  ])('refuses %s', (_name, check) => expect(validateTableSpec(spec(check as TableCheck)).length).toBeGreaterThan(0));

  it('refuses a payload that is too large', () => {
    const big = spec(valid.rowCount!, { columns: Array.from({ length: 100 }, (_, i) => col(`Column ${i}`.padEnd(200, 'x'))) });
    expect(validateTableSpec(big)).toContain('The table check is too large.');
  });

  it('refuses more than 100 columns', () => {
    expect(validateTableSpec(spec(valid.rowCount!, { columns: Array.from({ length: 101 }, (_, i) => col(`C${i}`)) })).length).toBeGreaterThan(0);
  });
});

describe('describeTableCheck', () => {
  it.each([
    [valid.rowCount!, 'Row count is at least 5'],
    [valid.rowCountZero!, 'Row count is 0'],
    [valid.rowPresent!, 'The row where Invoice = "INV-001" exists'],
    [valid.rowMissingByAttr!, 'The row with data-row-id "42" does not exist'],
    [valid.cellEquals!, 'In the row where Invoice = "INV-001", Status equals "Paid"'],
    [valid.cellByIndex!, 'In row 2, Status is not empty'],
    [valid.columnEvery!, 'Every row has Status that matches ^(Paid|Due)$'],
    [valid.columnNone!, 'No row has Amount that is less than 0'],
    [valid.sorted!, 'Amount is sorted high to low (number)'],
  ])('%j', (check, words) => expect(describeTableCheck(spec(check))).toBe(words));

  it('says when only the rows on the page are seen', () => {
    expect(describeTableCheck(spec(valid.rowCount!, { scope: 'rendered' }))).toBe('Row count is at least 5 (rows on the page only)');
  });
});
