import { describe, expect, it } from 'vitest';
import { tableRuntime } from '../runtime';
import type { TableCheck, TableSpec } from '../types';
import { INVOICES, mount, rt, specFor } from './fixtures';

const rebuilt = (new Function(`return (${tableRuntime.toString()})`)() as typeof tableRuntime)();

const SHAPES: Array<{ name: string; html: string; extra?: Partial<TableSpec> }> = [
  { name: 'native', html: INVOICES },
  { name: 'aria', html: `<div id="t" role="grid"><div role="row"><span role="columnheader" col-id="a">Invoice</span><span role="columnheader">Status</span></div><div role="row"><span role="gridcell">INV-001</span><span role="gridcell">Paid</span></div></div>` },
  {
    name: 'layout',
    html: `<div id="t"><b class="h">Invoice</b><b class="h">Status</b><i class="c">INV-001</i><i class="c">Paid</i></div>`,
    extra: { source: 'structural', layout: { rowSelector: '', cellSelector: '.c', headerSelector: '.h', chunk: 2 } },
  },
];
const CHECKS: TableCheck[] = [
  { type: 'rowCount', cmp: 'gte', value: 1 },
  { type: 'rowCount', cmp: 'eq', value: 99 },
  { type: 'row', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-001' }, present: true },
  { type: 'cell', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-001' }, column: { name: 'Status' }, match: { op: 'equals', value: 'Open' } },
  { type: 'column', column: { name: 'Status' }, quantifier: 'every', match: { op: 'notEmpty' } },
  { type: 'column', column: { name: 'Nope' }, quantifier: 'none', match: { op: 'empty' } },
  { type: 'sorted', column: { name: 'Invoice' }, direction: 'asc', as: 'text' },
];

describe('the rebuilt runtime gives identical results', () => {
  for (const shape of SHAPES) {
    it(shape.name, () => {
      for (const check of CHECKS) {
        mount(shape.html);
        const root = document.getElementById('t') as Element;
        const spec = specFor(check, shape.extra);
        const a = rt.run(root, spec);
        mount(shape.html);
        const b = rebuilt.run(document.getElementById('t') as Element, spec);
        expect(b).toEqual(a);
        expect(rebuilt.evaluate(rebuilt.readTable(root, spec), spec)).toEqual(rt.evaluate(rt.readTable(root, spec), spec));
      }
    });
  }
});
