import { describe, expect, it } from 'vitest';
import type { ModelRow, TableModel } from '../runtime';
import { isSafeKeyValue, suggestKeyColumn } from '../suggest';

const model = (names: string[], rows: string[][], attrs: Array<Record<string, string>> = []): TableModel => ({
  columns: names.map((name) => ({ name })),
  rows: rows.map((cells, i): ModelRow => ({ cells, attrs: attrs[i] ?? {} })),
  headerless: false, partial: false, truncated: false, pending: false,
});

describe('suggestKeyColumn', () => {
  it('picks a unique identifier-like column', () => {
    const m = model(['Customer', 'Invoice'], [['Acme', 'INV-001'], ['Globex', 'INV-002'], ['Acme Two', 'INV-003']]);
    expect(suggestKeyColumn(m)).toMatchObject({ by: 'column', index: 1, column: { name: 'Invoice' } });
  });

  it('refuses volatile and personal values', () => {
    const m = model(['No', 'Date', 'Amount', 'Mail', 'Phone'], [
      ['1', '2024-01-02', '$5', 'a@b.com', '+1 555 123 4567'],
      ['2', '2024-01-03', '$6', 'c@d.com', '+1 555 123 4568'],
    ]);
    expect(suggestKeyColumn(m)).toEqual({ by: 'index', fragile: true });
  });

  it('refuses a column with repeated values', () => {
    expect(suggestKeyColumn(model(['Status'], [['Paid'], ['Paid']]))).toEqual({ by: 'index', fragile: true });
  });

  it('falls back to a row attribute', () => {
    const m = model(['Status'], [['Paid'], ['Paid']], [{ 'data-row-id': 'r1' }, { 'data-row-id': 'r2' }]);
    expect(suggestKeyColumn(m)).toEqual({ by: 'attr', attr: 'data-row-id' });
  });

  it('does not take row-id that is a short number', () => {
    const m = model(['S'], [['P'], ['P']], [{ 'row-id': '1' }, { 'row-id': '2' }]);
    expect(suggestKeyColumn(m)).toEqual({ by: 'index', fragile: true });
  });

  it('flags the row position as fragile when nothing else names a row', () => {
    expect(suggestKeyColumn(model([], []))).toEqual({ by: 'index', fragile: true });
  });
});

describe('isSafeKeyValue', () => {
  it.each([['INV-001', true], ['ab', true], ['7', false], ['x', false], ['12/03/2024', false], ['a@b.co', false], ['x'.repeat(61), false]])('%s -> %s', (v, ok) => {
    expect(isSafeKeyValue(v)).toBe(ok);
  });
});
