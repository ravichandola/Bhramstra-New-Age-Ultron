import { describe, expect, it } from 'vitest';
import type { PickedTable } from '../types/session';
import { specFromPicked } from './fromPicked';
import { applyChange } from './form';

const picked = (over: Partial<PickedTable> = {}): PickedTable => ({
  selector: '#t',
  source: 'native',
  columns: [{ name: 'Invoice' }, { name: 'Customer' }, { name: 'Status' }],
  samples: [['INV-001', 'Acme', 'Paid'], ['INV-002', 'Globex', 'Open']],
  partial: { virtualized: false, paginated: false },
  locale: 'en-US',
  warnings: [],
  ...over,
});

describe('specFromPicked', () => {
  it('turns a clicked cell into a cell check keyed on a unique column', () => {
    const spec = specFromPicked(picked({ clicked: { row: 1, col: 2 } }));
    expect(spec.check).toEqual({
      type: 'cell',
      row: { by: 'cell', column: expect.objectContaining({ name: 'Invoice' }), value: 'INV-002' },
      column: expect.objectContaining({ name: 'Status' }),
      match: { op: 'equals', value: 'Open' },
    });
    expect(spec.scope).toBe('all');
    expect(spec.fragile).toBeUndefined();
  });

  it('starts a personal-looking cell as "is not empty" so the value is not copied', () => {
    const spec = specFromPicked(picked({ samples: [['INV-001', 'a@b.com', 'Paid'], ['INV-002', 'c@d.com', 'Open']], clicked: { row: 0, col: 1 } }));
    expect(spec.check).toMatchObject({ type: 'cell', match: { op: 'notEmpty' } });
    expect(JSON.stringify(spec)).not.toContain('a@b.com');
  });

  it('is a row count when no cell was clicked', () => {
    expect(specFromPicked(picked()).check).toEqual({ type: 'rowCount', cmp: 'eq', value: 2 });
  });

  it('falls back to the row number, flagged fragile, when no column is a safe key', () => {
    const spec = specFromPicked(picked({ samples: [['x', 'x', 'x']], clicked: { row: 0, col: 1 } }));
    expect(spec.check).toMatchObject({ type: 'cell', row: { by: 'index', value: 1 } });
    expect(spec.fragile).toBe(true);
  });

  it('marks virtualised or paged tables as rendered unless the grid declares its row count', () => {
    expect(specFromPicked(picked({ partial: { virtualized: true, paginated: false } })).scope).toBe('rendered');
    expect(specFromPicked(picked({ partial: { virtualized: false, paginated: true } })).scope).toBe('rendered');
    expect(specFromPicked(picked({ partial: { virtualized: true, paginated: false, ariaRowCount: 500 } })).scope).toBe('all');
  });

  it('keeps layout and locale, and indexes columns', () => {
    const layout = { rowSelector: '.r', cellSelector: '.c' };
    const spec = specFromPicked(picked({ source: 'structural', layout }));
    expect(spec).toMatchObject({ source: 'structural', layout, locale: 'en-US' });
    expect(spec.columns.map((c) => c.index)).toEqual([0, 1, 2]);
  });

  it('follows the check type on a grid that declares its size: a column rule only sees the rendered rows', () => {
    const spec = specFromPicked(picked({ partial: { virtualized: true, paginated: false, ariaRowCount: 10000 } }));
    expect(spec.scope).toBe('all');
    const column = applyChange(spec, { type: 'column' });
    expect(column.scope).toBe('rendered');
    expect(applyChange(column, { type: 'rowCount' }).scope).toBe('all');
    expect(applyChange(spec, { type: 'sorted' }).scope).toBe('rendered');
  });

  it('keeps a table that is not partial, and a scope set by hand, as they are', () => {
    const plain = specFromPicked(picked());
    expect(applyChange(plain, { type: 'column' }).scope).toBe('all');
    expect(applyChange({ ...plain, scope: 'rendered' }, { type: 'column' }).scope).toBe('rendered');
  });

  const plan = (fragile: boolean, matchCount = 1) => ({ version: 1 as const, selector: '#g', candidates: [{ id: 'c0', steps: [{ kind: 'css' as const, value: '#g' }], matchCount, fragile, reason: '' }], selectedId: 'c0', frames: [], documentId: 'd' });

  it('finds the table by its columns when the locator holds only a position in the page', () => {
    expect(specFromPicked(picked({ locator: plan(true) })).locate).toBe('columns');
    expect(specFromPicked(picked({ locator: plan(false, 2) })).locate).toBe('columns');
  });

  it('keeps the locator when the page gives the table something stable to find it by', () => {
    expect(specFromPicked(picked({ locator: plan(false) })).locate).toBeUndefined();
  });

  it('never finds a div or manual table by columns, nor a table without a named column', () => {
    expect(specFromPicked(picked({ source: 'structural', locator: plan(true) })).locate).toBeUndefined();
    expect(specFromPicked(picked({ source: 'manual', locator: plan(true) })).locate).toBeUndefined();
    expect(specFromPicked(picked({ columns: [{ name: '' }, { name: ' ' }], samples: [['a', 'b']], locator: plan(true) })).locate).toBeUndefined();
  });

  it('records which of several same-column tables it is', () => {
    const spec = specFromPicked(picked({ locator: plan(true), sameColumns: { nth: 2, of: 3 } }));
    expect(spec).toMatchObject({ locate: 'columns', locateNth: 2 });
    expect(specFromPicked(picked({ locator: plan(true) })).locateNth).toBeUndefined();
    expect(specFromPicked(picked({ locator: plan(false), sameColumns: { nth: 2, of: 3 } })).locateNth).toBeUndefined();
  });
});
