import { describe, expect, it } from 'vitest';
import { INVOICES, mount, rt, specFor } from './fixtures';
import type { TableCheck, TableSpec } from '../types';

const columns = [{ name: 'Invoice' }, { name: 'Status' }];
const paid: TableCheck = { type: 'cell', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-001' }, column: { name: 'Status' }, match: { op: 'equals', value: 'Paid' } };
const byColumns = (check: TableCheck = paid, extra: Partial<TableSpec> = {}) => specFor(check, { locate: 'columns', columns, ...extra });
const run = (spec: TableSpec) => rt.run(document.body, spec);

describe('a check that finds its table by its columns', () => {
  it('finds the table among other tables and runs the check on it', () => {
    mount(`<table id="other"><thead><tr><th>Name</th><th>Age</th></tr></thead><tbody><tr><td>Ann</td><td>3</td></tr></tbody></table>${INVOICES}`);
    expect(run(byColumns()).status).toBe('pass');
    expect(run(byColumns({ ...paid, match: { op: 'equals', value: 'Open' } } as TableCheck)).status).toBe('fail');
  });

  it('still finds it after the page layout changes around it', () => {
    mount(`<main><section><div class="a"><div class="b">${INVOICES}</div></div></section></main>`);
    expect(run(byColumns()).status).toBe('pass');
    mount(`<aside><nav>menu</nav></aside><div>${INVOICES}</div><footer><table><thead><tr><th>Name</th></tr></thead></table></footer>`);
    expect(run(byColumns()).status).toBe('pass');
  });

  it('finds an ARIA grid by its columns, and by a column key', () => {
    mount(`<div role="grid"><div role="row"><div role="columnheader" col-id="inv">Invoice</div><div role="columnheader" col-id="st">Status</div></div>
      <div role="row"><div role="gridcell" col-id="inv">INV-001</div><div role="gridcell" col-id="st">Paid</div></div></div>`);
    expect(run(byColumns(paid, { source: 'aria' })).status).toBe('pass');
    const renamed = byColumns({ ...paid, row: { by: 'cell', column: { name: 'Number', key: 'inv' }, value: 'INV-001' } } as TableCheck, { source: 'aria', columns: [{ name: 'Number', key: 'inv' }, { name: 'Status', key: 'st' }] });
    expect(run(renamed).status).toBe('pass');
  });

  it('takes the innermost of tables nested in each other, as the picker does', () => {
    mount(`<div role="grid"><div role="row"><div role="columnheader">Invoice</div><div role="columnheader">Status</div></div><div role="row"><div role="gridcell">x</div><div role="gridcell">y</div></div>${INVOICES}</div>`);
    expect(run(byColumns()).status).toBe('pass');
  });

  it('fails, and says why, when two separate tables have the same columns', () => {
    mount(INVOICES + INVOICES.replace('id="t"', 'id="t2"'));
    const r = run(byColumns());
    expect(r.status).toBe('fail');
    expect(r.message).toMatch(/2 tables on the page have the columns Invoice, Status/);
  });

  it('reports the missing column when the table is there but a column was renamed', () => {
    mount(INVOICES.replace('<th>Status</th>', '<th>State</th>'));
    const r = run(byColumns());
    expect(r.status).toBe('fail');
    expect(r.message).toContain('Column "Status" not found. Columns now: Invoice, Customer, State, Amount');
  });

  it('waits (pending) when no table has the columns yet, and does not fail at once', () => {
    mount('<p>loading</p>');
    const r = run(byColumns());
    expect(r.status).toBe('pending');
    expect(r.message).toContain('No table on the page has the columns Invoice, Status');
  });

  it('does not search when a check has no column to look for', () => {
    mount(INVOICES);
    const r = run(byColumns(paid, { columns: [{ name: '' }] }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('no column names');
  });

  it('works through runAsync, and leaves a check without `locate` on the table it is given', async () => {
    mount(INVOICES);
    expect((await rt.runAsync(document.body, byColumns())).status).toBe('pass');
    expect(rt.run(document.getElementById('t') as Element, specFor(paid, { columns })).status).toBe('pass');
  });

  it('takes the recorded nth of several tables with the same columns, in page order', () => {
    mount(`<h2>Open</h2>${INVOICES.replace('id="t"', 'id="t1"')}<h2>Closed</h2>${INVOICES.replace('id="t"', 'id="t2"').replace('Paid', 'Void').replace('Paid', 'Void')}`);
    // INV-001 is Paid in the first table and Void in the second.
    expect(run(byColumns(paid, { locateNth: 1 })).status).toBe('pass');
    expect(run(byColumns(paid, { locateNth: 2 })).status).toBe('fail');
    const second = run(byColumns({ ...paid, match: { op: 'equals', value: 'Void' } } as TableCheck, { locateNth: 2 }));
    expect(second.status).toBe('pass');
  });

  it('still finds the right one of the same-column tables when other content moves around', () => {
    mount(`<div><p>new banner</p></div>${INVOICES.replace('id="t"', 'id="t1"')}<div>${INVOICES.replace('id="t"', 'id="t2"').replace('Paid', 'Void').replace('Paid', 'Void')}</div>`);
    expect(run(byColumns({ ...paid, match: { op: 'equals', value: 'Void' } } as TableCheck, { locateNth: 2 })).status).toBe('pass');
  });

  it('says so when the recorded nth is no longer there', () => {
    mount(INVOICES + INVOICES.replace('id="t"', 'id="t2"'));
    const r = run(byColumns(paid, { locateNth: 3 }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('table number 3 is not there');
  });

  it('lists the tables with the same columns, in page order, for the picker', () => {
    mount(INVOICES + INVOICES.replace('id="t"', 'id="t2"'));
    const { whole } = rt.tablesWithColumns(document.body, columns);
    expect(whole.map((t) => t.id)).toEqual(['t', 't2']);
  });
});
