import { tableRuntime } from '../runtime';
import type { TableCheck, TableSpec } from '../types';

export const rt = tableRuntime();

export function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

export function specFor(check: TableCheck, extra: Partial<TableSpec> = {}): TableSpec {
  return { version: 1, source: 'native', columns: [], scope: 'all', check, ...extra };
}

/** Read the first element matching `selector` and return its rows as plain arrays. */
export function rowsOf(selector: string, extra: Partial<TableSpec> = {}) {
  const root = document.querySelector(selector) as Element;
  const model = rt.readTable(root, specFor({ type: 'rowCount', cmp: 'gte', value: 0 }, extra));
  return { model, cells: model.rows.map((r) => r.cells), names: model.columns.map((c) => c.name), keys: model.columns.map((c) => c.key) };
}

export const INVOICES = `
<table id="t">
  <thead><tr><th>Invoice</th><th>Customer</th><th>Status</th><th>Amount</th></tr></thead>
  <tbody>
    <tr data-row-id="r1"><td>INV-001</td><td>Acme</td><td>Paid</td><td>$1,200.50</td></tr>
    <tr data-row-id="r2"><td>INV-002</td><td>Globex</td><td>Open</td><td>$80.00</td></tr>
    <tr data-row-id="r3"><td>INV-003</td><td>Initech</td><td>Paid</td><td>$15.25</td></tr>
  </tbody>
</table>`;
