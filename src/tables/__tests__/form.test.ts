import { describe, expect, it } from 'vitest';
import { applyChange, blankCheck, blankMatch, blankRow, looksPersonal, problems, typedValues, CHECK_TYPE_OPTIONS } from '../form';
import { TABLE_CHECK_TYPES, type ColumnRef, type TableSpec } from '../types';

const columns: ColumnRef[] = [{ name: 'Invoice' }, { name: 'Status' }];
const spec = (check = blankCheck('rowCount', columns)): TableSpec => ({ version: 1, source: 'native', columns, scope: 'all', check });

describe('blankCheck', () => {
  it.each(TABLE_CHECK_TYPES)('%s: blank is the right shape', (type) => {
    expect(blankCheck(type, columns).type).toBe(type);
  });
  it('lists one option per type', () => expect(CHECK_TYPE_OPTIONS.map((o) => o.value)).toEqual([...TABLE_CHECK_TYPES]));
  it('works with no columns', () => expect(() => blankCheck('cell', [])).not.toThrow());
  it('uses the first two columns for a cell', () => {
    const c = blankCheck('cell', columns);
    expect(c.type === 'cell' && [c.row.by === 'cell' && c.row.column.name, c.column.name]).toEqual(['Invoice', 'Status']);
  });
});

describe('applyChange', () => {
  it('replaces the check type with a valid-shaped blank', () => {
    const next = applyChange(spec(), { type: 'sorted' });
    expect(next.check).toMatchObject({ type: 'sorted', direction: 'asc' });
    expect(problems(next)).toEqual([]);
  });
  it('edits fields in place', () => {
    expect(applyChange(spec(), { value: 5 } as never).check).toMatchObject({ type: 'rowCount', value: 5 });
  });
  it('marks a row by position fragile, and clears it when the row is found by a value', () => {
    const idx = applyChange(spec(blankCheck('row', columns)), { row: blankRow('index', columns) } as never);
    expect(idx.fragile).toBe(true);
    expect(applyChange(idx, { row: blankRow('cell', columns) } as never).fragile).toBeUndefined();
  });
  it('does not change the original', () => {
    const s = spec();
    applyChange(s, { type: 'row' });
    expect(s.check.type).toBe('rowCount');
  });
});

describe('problems', () => {
  it('is empty for a runnable check and names what is missing otherwise', () => {
    expect(problems(spec())).toEqual([]);
    expect(problems(spec(blankCheck('row', [])))).toContain('The row key needs a column name.');
  });
});

describe('blankMatch / blankRow', () => {
  it('keeps the typed text across equals and contains', () => {
    expect(blankMatch('contains', { op: 'equals', value: 'Paid' })).toEqual({ op: 'contains', value: 'Paid' });
    expect(blankMatch('empty')).toEqual({ op: 'empty' });
    expect(blankMatch('matches')).toEqual({ op: 'matches', pattern: '' });
  });
  it('builds each row kind', () => {
    expect(blankRow('attr', columns)).toMatchObject({ by: 'attr' });
    expect(blankRow('index', columns)).toEqual({ by: 'index', value: 1 });
  });
});

describe('looksPersonal', () => {
  it.each(['a.b@example.com', '+91 98765 43210', '4111 1111 1111 1111', 'eyJhbGciOi.eyJzdWIi.sig_n-ature', ['sk', 'live', 'abcdefghijklmnop1234'].join('_')])('flags %s', (v) => {
    expect(looksPersonal(v)).toBe(true);
  });
  it.each(['', 'Paid', 'INV-001', '1,234.50', '2026-12-18', 'Active'])('does not flag %j', (v) => {
    expect(looksPersonal(v)).toBe(false);
  });
});

describe('typedValues', () => {
  it('collects the row key and the expected text', () => {
    const c = blankCheck('cell', columns);
    if (c.type !== 'cell') throw new Error();
    expect(typedValues({ ...c, row: { by: 'cell', column: columns[0]!, value: 'INV-1' }, match: { op: 'equals', value: 'Paid' } })).toEqual(['INV-1', 'Paid']);
    expect(typedValues(blankCheck('rowCount', columns))).toEqual([]);
  });
});
