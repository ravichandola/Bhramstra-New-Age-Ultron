import { describe, expect, it } from 'vitest';
import { INVOICES, mount, rowsOf, rt, specFor } from './fixtures';

describe('readTable: native <table>', () => {
  it('reads header names and body rows', () => {
    mount(INVOICES);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['Invoice', 'Customer', 'Status', 'Amount']);
    expect(t.cells).toHaveLength(3);
    expect(t.cells[0]).toEqual(['INV-001', 'Acme', 'Paid', '$1,200.50']);
    expect(t.model.rows[1]?.attrs).toEqual({ 'data-row-id': 'r2' });
    expect(t.model.headerless).toBe(false);
  });

  it('uses a leading all-th row as the header when there is no thead', () => {
    mount('<table id="t"><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>');
    const t = rowsOf('#t');
    expect(t.names).toEqual(['A', 'B']);
    expect(t.cells).toEqual([['1', '2']]);
  });

  it('is headerless when no header row exists', () => {
    mount('<table id="t"><tr><td>1</td><td>2</td></tr></table>');
    const t = rowsOf('#t');
    expect(t.model.headerless).toBe(true);
    expect(t.cells).toEqual([['1', '2']]);
  });

  it('expands colspan, fills rowspan down and uses the bottom header row for names', () => {
    mount(`<table id="t"><thead>
      <tr><th rowspan="2">Name</th><th colspan="2">Totals</th></tr>
      <tr><th>Net</th><th>Gross</th></tr></thead>
      <tbody><tr><td rowspan="2">Ann</td><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr>
      <tr><td colspan="2">wide</td><td>9</td></tr></tbody></table>`);
    const t = rowsOf('#t');
    expect(t.names).toEqual(['Name', 'Net', 'Gross']);
    expect(t.cells).toEqual([['Ann', '1', '2'], ['Ann', '3', '4'], ['wide', 'wide', '9']]);
  });

  it('keeps nested tables out of the outer rows', () => {
    mount(`<table id="t"><thead><tr><th>A</th><th>B</th></tr></thead><tbody>
      <tr><td>x</td><td><table><tr><td>inner1</td><td>inner2</td></tr></table></td></tr>
      <tr><td>y</td><td>z</td></tr></tbody></table>`);
    const t = rowsOf('#t');
    expect(t.cells).toHaveLength(2);
    expect(t.cells[1]).toEqual(['y', 'z']);
  });

  it('does not count a single-cell placeholder row', () => {
    mount('<table id="t"><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td colspan="2">No data</td></tr></tbody></table>');
    expect(rowsOf('#t').cells).toEqual([]);
  });

  it('leaves out tfoot rows', () => {
    mount('<table id="t"><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody><tfoot><tr><td>total</td></tr></tfoot></table>');
    expect(rowsOf('#t').cells).toEqual([['1']]);
  });

  it('normalises text, uses form control values and icon labels', () => {
    mount(`<table id="t"><thead><tr><th>Name ▲</th><th>On</th><th>Role</th><th>Edit</th><th>Note</th></tr></thead><tbody><tr>
      <td>  Ann  ​Lee \n x </td>
      <td><input type="checkbox" checked></td>
      <td><select><option>One</option><option selected>Two</option></select></td>
      <td><button aria-label="Edit row"><svg></svg></button></td>
      <td><input value="typed"></td></tr></tbody></table>`);
    const t = rowsOf('#t');
    expect(t.names[0]).toBe('Name');
    expect(t.cells[0]).toEqual(['Ann Lee x', 'true', 'Two', 'Edit row', 'typed']);
  });

  it('caps a cell at 500 characters and rows at 5,000', () => {
    mount(`<table id="t"><thead><tr><th>A</th></tr></thead><tbody><tr><td>${'a'.repeat(700)}</td></tr></tbody></table>`);
    expect(rowsOf('#t').cells[0]?.[0]).toHaveLength(500);
    const rows = Array.from({ length: 5002 }, (_, i) => `<tr><td>${i}</td></tr>`).join('');
    mount(`<table id="t"><thead><tr><th>A</th></tr></thead><tbody>${rows}</tbody></table>`);
    const t = rowsOf('#t');
    expect(t.model.rows).toHaveLength(5000);
    expect(t.model.truncated).toBe(true);
    const r = rt.evaluate(t.model, specFor({ type: 'rowCount', cmp: 'eq', value: 5002 }));
    expect(r.message).toBe('more than 5,000 rows; narrow the table');
  }, 60_000);

  it('refuses an element that is not a table', () => {
    mount('<div id="t"></div>');
    const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'eq', value: 0 }));
    expect(r.status).toBe('fail');
  });

  it('adds keys from mat-column and col-id classes and attributes', () => {
    mount(`<table id="t"><thead><tr><th class="mat-column-id">ID</th><th col-id="nm">Name</th></tr></thead>
      <tbody><tr><td class="mat-column-id">1</td><td data-field="nm">a</td></tr></tbody></table>`);
    expect(rowsOf('#t').keys).toEqual(['id', 'nm']);
  });
});

describe('evaluate: every check type', () => {
  const run = (check: Parameters<typeof specFor>[0], extra = {}) => {
    mount(INVOICES);
    return rt.run(document.getElementById('t') as Element, specFor(check, extra));
  };
  const inv = { name: 'Invoice' };
  const byInv = (value: string) => ({ by: 'cell' as const, column: inv, value });

  it('rowCount, all comparisons', () => {
    for (const [cmp, v, ok] of [['eq', 3, true], ['eq', 2, false], ['gt', 2, true], ['gt', 3, false], ['gte', 3, true], ['lt', 4, true], ['lt', 3, false], ['lte', 3, true], ['lte', 2, false]] as const) {
      expect(run({ type: 'rowCount', cmp, value: v }).status).toBe(ok ? 'pass' : 'fail');
    }
    expect(run({ type: 'rowCount', cmp: 'eq', value: 5 }).message).toBe('Row count: expected = 5, found 3');
  });

  it('row present and absent, by cell, attr and index', () => {
    expect(run({ type: 'row', row: byInv('INV-001'), present: true }).status).toBe('pass');
    expect(run({ type: 'row', row: byInv('INV-009'), present: false }).status).toBe('pass');
    const missing = run({ type: 'row', row: byInv('INV-009'), present: true });
    expect(missing.message).toBe('No row where Invoice = "INV-009" (3 rows read)');
    const still = run({ type: 'row', row: byInv('INV-002'), present: false });
    expect(still.status).toBe('fail');
    expect(still.failures[0]?.expected).toBe('row missing');
    expect(run({ type: 'row', row: { by: 'attr', attr: 'data-row-id', value: 'r3' }, present: true }).status).toBe('pass');
    expect(run({ type: 'row', row: { by: 'index', value: 3 }, present: true }).status).toBe('pass');
    expect(run({ type: 'row', row: { by: 'index', value: 4 }, present: true }).status).toBe('fail');
  });

  it('says rows on the page only when the scope is rendered', () => {
    const r = run({ type: 'row', row: byInv('INV-009'), present: true }, { scope: 'rendered' });
    expect(r.message).toBe('No row where Invoice = "INV-009" (3 rows read; on the page only)');
    expect(run({ type: 'rowCount', cmp: 'eq', value: 9 }, { scope: 'rendered' }).message).toContain('(rows on the page only)');
  });

  it('cell: equals, contains, matches, number, empty, notEmpty and ignoreCase', () => {
    const cell = (column: string, match: Parameters<typeof specFor>[0] extends never ? never : object) =>
      run({ type: 'cell', row: byInv('INV-001'), column: { name: column }, match } as never);
    expect(cell('Status', { op: 'equals', value: 'Paid' }).status).toBe('pass');
    expect(cell('Status', { op: 'equals', value: 'paid' }).status).toBe('fail');
    expect(cell('Status', { op: 'equals', value: 'paid', ignoreCase: true }).status).toBe('pass');
    expect(cell('Customer', { op: 'contains', value: 'cm' }).status).toBe('pass');
    expect(cell('Customer', { op: 'contains', value: 'CM', ignoreCase: true }).status).toBe('pass');
    expect(cell('Customer', { op: 'matches', pattern: '^A.me$' }).status).toBe('pass');
    expect(cell('Customer', { op: 'matches', pattern: '^a', ignoreCase: true }).status).toBe('pass');
    expect(cell('Customer', { op: 'matches', pattern: '(' }).message).toContain('invalid pattern');
    expect(cell('Amount', { op: 'number', cmp: 'eq', value: 1200.5 }).status).toBe('pass');
    expect(cell('Amount', { op: 'number', cmp: 'gt', value: 2000 }).status).toBe('fail');
    expect(cell('Customer', { op: 'number', cmp: 'gt', value: 1 }).message).toContain('not a number: "Acme"');
    expect(cell('Status', { op: 'empty' }).status).toBe('fail');
    expect(cell('Status', { op: 'notEmpty' }).status).toBe('pass');
    const bad = cell('Status', { op: 'equals', value: 'Open' });
    expect(bad.failures[0]).toEqual({ row: 'INV-001', column: 'Status', expected: '"Open"', actual: 'Paid' });
    expect(bad.message).toBe('Status in the row where Invoice = INV-001: expected "Open", found "Paid"');
  });

  it('column: every, some, none', () => {
    const col = (quantifier: 'every' | 'some' | 'none', value: string) =>
      run({ type: 'column', column: { name: 'Status' }, quantifier, match: { op: 'equals', value } });
    expect(col('every', 'Paid').status).toBe('fail');
    expect(col('every', 'Paid').failures).toEqual([{ row: 'row 2', column: 'Status', expected: '"Paid"', actual: 'Open' }]);
    expect(col('some', 'Open').status).toBe('pass');
    expect(col('some', 'Void').status).toBe('fail');
    expect(col('none', 'Void').status).toBe('pass');
    const none = col('none', 'Paid');
    expect(none.status).toBe('fail');
    expect(none.failures).toHaveLength(2);
  });

  it('reports at most 5 failures', () => {
    mount(`<table id="t"><thead><tr><th>A</th></tr></thead><tbody>${'<tr><td>x</td></tr>'.repeat(9)}</tbody></table>`);
    const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'column', column: { name: 'A' }, quantifier: 'every', match: { op: 'equals', value: 'y' } }));
    expect(r.failures).toHaveLength(5);
    expect(r.message).toContain('9 of 9 rows');
  });

  it('errors: missing column, duplicate keys', () => {
    const r = run({ type: 'column', column: { name: 'State' }, quantifier: 'every', match: { op: 'notEmpty' } });
    expect(r.message).toBe('Column "State" not found. Columns now: Invoice, Customer, Status, Amount');
    mount(`<table id="t"><thead><tr><th>Invoice</th><th>S</th></tr></thead><tbody><tr><td>INV-001</td><td>a</td></tr><tr><td>INV-001</td><td>b</td></tr></tbody></table>`);
    const d = rt.run(document.getElementById('t') as Element, specFor({ type: 'cell', row: byInv('INV-001'), column: { name: 'S' }, match: { op: 'empty' } }));
    expect(d.message).toBe('2 rows have Invoice = INV-001; choose a column that names one row');
  });

  it('finds columns by key before name, ignoring case and sort arrows', () => {
    mount(`<table id="t"><thead><tr><th col-id="st">Status ▼</th></tr></thead><tbody><tr><td>Paid</td></tr></tbody></table>`);
    const root = document.getElementById('t') as Element;
    const ok = (column: { name: string; key?: string }) =>
      rt.run(root, specFor({ type: 'column', column, quantifier: 'every', match: { op: 'equals', value: 'Paid' } })).status;
    expect(ok({ name: 'Renamed', key: 'st' })).toBe('pass');
    expect(ok({ name: 'STATUS' })).toBe('pass');
    expect(ok({ name: 'Nope' })).toBe('fail');
  });

  it('headerless tables match by the recorded index only', () => {
    mount('<table id="t"><tr><td>a</td><td>b</td></tr></table>');
    const root = document.getElementById('t') as Element;
    const r = rt.run(root, specFor({ type: 'column', column: { name: '', index: 1 }, quantifier: 'every', match: { op: 'equals', value: 'b' } }));
    expect(r.status).toBe('pass');
  });

  it('empty and busy tables are pending, not failed, until they fill', () => {
    mount('<table id="t"><thead><tr><th>A</th></tr></thead><tbody></tbody></table>');
    const root = document.getElementById('t') as Element;
    expect(rt.run(root, specFor({ type: 'rowCount', cmp: 'gt', value: 0 })).status).toBe('pending');
    expect(rt.run(root, specFor({ type: 'rowCount', cmp: 'eq', value: 0 })).status).toBe('pass');
    mount(INVOICES.replace('<table id="t">', '<table id="t" aria-busy="true">'));
    expect(rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'eq', value: 9 })).status).toBe('pending');
  });

  it('an empty table does not pass a check that holds for "nothing there"', () => {
    mount('<table id="t"><thead><tr><th>A</th></tr></thead><tbody></tbody></table>');
    const root = document.getElementById('t') as Element;
    const column = (quantifier: 'every' | 'none') => specFor({ type: 'column', column: { name: 'A' }, quantifier, match: { op: 'equals', value: 'x' } });
    expect(rt.run(root, column('every')).status).toBe('pending');
    expect(rt.run(root, column('none')).status).toBe('pending');
    expect(rt.run(root, specFor({ type: 'sorted', column: { name: 'A' }, direction: 'asc', as: 'text' })).status).toBe('pending');
    expect(rt.run(root, specFor({ type: 'row', row: { by: 'cell', column: { name: 'A' }, value: 'x' }, present: false })).status).toBe('pending');
  });

  it('a busy table is pending even when the check would pass on its stale rows', () => {
    mount(INVOICES.replace('<table id="t">', '<table id="t" aria-busy="true">'));
    const present = specFor({ type: 'row', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-001' }, present: true });
    expect(rt.run(document.getElementById('t') as Element, present).status).toBe('pending');
  });

  it('refuses a pattern that repeats a repeated group instead of running it', () => {
    mount(INVOICES);
    const root = document.getElementById('t') as Element;
    const r = rt.run(root, specFor({ type: 'column', column: { name: 'Customer' }, quantifier: 'every', match: { op: 'matches', pattern: '^(a+)+$' } }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('pattern not allowed');
  });

  it('a fractional column count cannot hang the read', () => {
    mount('<div id="t"><div class="c">h1</div><div class="c">h2</div><div class="c">a</div><div class="c">b</div></div>');
    const model = rt.readTable(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'gte', value: 0 }, { source: 'structural', layout: { rowSelector: '.r', cellSelector: '.c', chunk: 0.5 } }));
    expect(model.rows.length).toBeLessThanOrEqual(4);
  });

  it('outlines the failing cell with the system Highlight colour', () => {
    mount(INVOICES);
    rt.run(document.getElementById('t') as Element, specFor({ type: 'cell', row: byInv('INV-001'), column: { name: 'Status' }, match: { op: 'equals', value: 'Open' } }));
    const td = document.querySelectorAll('tbody tr')[0]?.children[2] as HTMLElement;
    expect(td.style.outline).toContain('Highlight');
  });
});
