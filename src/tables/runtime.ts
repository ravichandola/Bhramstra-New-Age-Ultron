import type { Cmp, ColumnRef, RowRef, TableMatch, TableSpec } from './types';

/**
 * The table reader and evaluator (docs/plans/2026-12-18-table-data-checks.md).
 *
 * `tableRuntime()` is ONE self-contained function: it uses no import, no module variable and no helper outside its
 * body, so `tableRuntime.toString()` can be evaluated inside a page or a generated Playwright spec. Keep it that way
 * (the self-containment test fails on an import, `require` or `__name`). Types below are erased at build time.
 */

export interface ModelColumn { name: string; key?: string }
export interface ModelRow {
  cells: string[];
  /** `data-row-id`, `row-id`, `data-row-key`, `data-id` found on the row. */
  attrs: Record<string, string>;
  el?: Element;
  cellEls?: Array<Element | undefined>;
}
export interface TableModel {
  columns: ModelColumn[];
  rows: ModelRow[];
  /** No header was found: columns are matched by position (fragile). */
  headerless: boolean;
  /** The table says it holds more rows than were read. */
  partial: boolean;
  /** Reading stopped at the row limit. */
  truncated: boolean;
  /** `aria-busy` or a progress bar: the data is still loading. */
  pending: boolean;
  /** The table could not be read at all. */
  error?: string;
}
export interface TableFailure { row: string; column: string; expected: string; actual: string }
export interface TableResult { status: 'pass' | 'fail' | 'pending'; message: string; failures: TableFailure[] }

export function tableRuntime() {
  const MAX_ROWS = 5000;
  const MAX_COLS = 100;
  const MAX_CELL = 500;
  const ROW_ATTRS = ['data-row-id', 'row-id', 'data-row-key', 'data-id'];

  interface Slot { el: Element; text: string; left: number }
  interface Fail extends TableFailure { el?: Element }
  interface Outcome { status: 'pass' | 'fail' | 'pending'; message: string; failures: Fail[]; target?: Element }

  // ---- text -------------------------------------------------------------------------------------------------

  function squash(s: string): string {
    return s.replace(/[​-‍⁠﻿]/g, '').replace(/\s+/g, ' ').trim();
  }
  function stripSort(s: string): string {
    return s.replace(/[▲▼△▽▴▾↑↓↕⇅⇵]/g, '');
  }
  function norm(s: string): string {
    return squash(stripSort(s)).toLowerCase();
  }
  function textOf(el: Element): string {
    const inner = (el as HTMLElement).innerText;
    return squash(typeof inner === 'string' ? inner : el.textContent || '');
  }
  function cellText(el: Element): string {
    const controls = el.querySelectorAll('input:not([type=hidden]),select,textarea');
    let out = '';
    if (controls.length === 1) {
      const c = controls[0] as HTMLInputElement & HTMLSelectElement;
      const type = (c.getAttribute('type') || '').toLowerCase();
      if (type === 'checkbox' || type === 'radio') out = c.checked ? 'true' : 'false';
      else if (c.tagName === 'SELECT') out = c.selectedOptions && c.selectedOptions[0] ? squash(c.selectedOptions[0].textContent || '') : '';
      else out = squash(c.value || '');
    } else {
      out = textOf(el);
    }
    if (!out) {
      const own = el.getAttribute('aria-label') || el.getAttribute('title');
      const inner = el.querySelector('[aria-label],[title]');
      const label = own || (inner && (inner.getAttribute('aria-label') || inner.getAttribute('title'))) || '';
      out = squash(label);
    }
    return out.length > MAX_CELL ? out.slice(0, MAX_CELL) : out;
  }
  function headerText(el: Element): string {
    return squash(stripSort(cellText(el)));
  }
  function keyOf(el: Element | undefined): string | undefined {
    if (!el) return undefined;
    const direct = el.getAttribute('col-id') || el.getAttribute('data-field') || el.getAttribute('data-col');
    if (direct) return direct;
    const m = /(?:^|\s)(?:mat|cdk)-column-([^\s]+)/.exec(el.getAttribute('class') || '');
    return m ? m[1] : undefined;
  }
  function attrsOf(el: Element): Record<string, string> {
    const out: Record<string, string> = {};
    for (const a of ROW_ATTRS) {
      const v = el.getAttribute(a);
      if (v) out[a] = v;
    }
    return out;
  }
  function isBusy(root: Element): boolean {
    return root.getAttribute('aria-busy') === 'true' || !!root.querySelector('[role=progressbar]');
  }

  // ---- numbers ----------------------------------------------------------------------------------------------

  function parseNumber(text: string, _locale?: string): number | null {
    let s = squash(text);
    let negative = false;
    if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
    s = s.replace(/[−‒–]/g, '-');
    if (/^-/.test(s)) { negative = !negative; s = s.slice(1); }
    s = s.replace(/[^0-9.,]/g, '').replace(/,/g, '');
    if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
    const n = parseFloat(s);
    return negative ? -n : n;
  }
  function compare(a: number, cmp: Cmp, b: number): boolean {
    if (cmp === 'eq') return a === b;
    if (cmp === 'gt') return a > b;
    if (cmp === 'gte') return a >= b;
    if (cmp === 'lt') return a < b;
    return a <= b;
  }
  const CMP_SYMBOL: Record<Cmp, string> = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' };

  // ---- reading: native <table> ------------------------------------------------------------------------------

  function expandRows(trs: HTMLTableRowElement[]): Slot[][] {
    const carry: Array<Slot | undefined> = [];
    return trs.map((tr) => {
      const out: Slot[] = [];
      let col = 0;
      const fillCarried = () => {
        for (;;) {
          const c = carry[col];
          if (c && c.left > 0 && col < MAX_COLS) {
            out[col] = { el: c.el, text: c.text, left: 0 };
            c.left -= 1;
            col += 1;
          } else break;
        }
      };
      for (const cell of Array.from(tr.cells)) {
        fillCarried();
        const cs = Math.max(1, Math.min(cell.colSpan || 1, MAX_COLS));
        const rs = Math.max(1, cell.rowSpan || 1);
        const text = cellText(cell);
        for (let i = 0; i < cs && col < MAX_COLS; i += 1) {
          out[col] = { el: cell, text, left: 0 };
          carry[col] = rs > 1 ? { el: cell, text, left: rs - 1 } : undefined;
          col += 1;
        }
      }
      fillCarried();
      return out;
    });
  }

  function emptyModel(error?: string): TableModel {
    return { columns: [], rows: [], headerless: true, partial: false, truncated: false, pending: false, error };
  }

  /** Header cells that carry no key borrow the key of the first body cell in the same column. */
  function fillKeys(model: TableModel): void {
    const first = model.rows[0];
    if (!first || !first.cellEls) return;
    model.columns.forEach((c, i) => {
      if (!c.key) {
        const k = keyOf(first.cellEls ? first.cellEls[i] : undefined);
        if (k) c.key = k;
      }
    });
  }

  /** Ant Design and PrimeNG keep the header in its own table next to the body table. */
  function splitHeader(table: HTMLTableElement, count: number): Slot[] | undefined {
    let scope = table.parentElement;
    for (let up = 0; scope && up < 3; up += 1, scope = scope.parentElement) {
      for (const t of Array.from(scope.querySelectorAll('table'))) {
        if (t === table || t.contains(table) || table.contains(t)) continue;
        if (t.querySelector('td') || !t.querySelector('th')) continue;
        const trs = Array.from(t.rows).filter((x) => x.closest('table') === t);
        const grid = expandRows(trs);
        const last = grid[grid.length - 1];
        if (last && last.length === count) return last;
      }
    }
    return undefined;
  }

  function readNative(table: HTMLTableElement): TableModel {
    const trs = Array.from(table.rows).filter((r) => r.closest('table') === table);
    const inHead = (r: HTMLTableRowElement) => !!r.parentElement && r.parentElement.tagName === 'THEAD';
    const inFoot = (r: HTMLTableRowElement) => !!r.parentElement && r.parentElement.tagName === 'TFOOT';
    let headCount = trs.filter(inHead).length;
    if (headCount === 0) {
      const first = trs[0];
      if (first && first.cells.length > 0 && Array.from(first.cells).every((c) => c.tagName === 'TH' && c.getAttribute('scope') !== 'row')) headCount = 1;
    }
    const grid = expandRows(trs);
    const headerRows = grid.slice(0, headCount);
    const bodyIdx: number[] = [];
    trs.forEach((r, i) => { if (i >= headCount && !inFoot(r) && r.getAttribute('aria-hidden') !== 'true') bodyIdx.push(i); });

    let headerSlots: Slot[] = headerRows[headerRows.length - 1] || [];
    let count = headerSlots.length;
    for (const i of bodyIdx) count = Math.max(count, (grid[i] || []).length);
    count = Math.min(count, MAX_COLS);
    let headerless = headerRows.length === 0;
    if (headerless) {
      const split = splitHeader(table, count);
      if (split) { headerSlots = split; headerless = false; }
    }

    const columns: ModelColumn[] = [];
    for (let i = 0; i < count; i += 1) {
      const slot = headerSlots[i];
      const col: ModelColumn = { name: slot ? squash(stripSort(slot.text)) : '' };
      const key = slot ? keyOf(slot.el) : undefined;
      if (key) col.key = key;
      columns.push(col);
    }

    const rows: ModelRow[] = [];
    let truncated = false;
    for (const i of bodyIdx) {
      const tr = trs[i];
      if (!tr) continue;
      // A single cell in a table with several columns is "No data" or a group heading, not a row.
      if (tr.cells.length === 1 && count > 1) continue;
      if (rows.length >= MAX_ROWS) { truncated = true; break; }
      const slots: Slot[] = grid[i] || [];
      const cells: string[] = [];
      const cellEls: Array<Element | undefined> = [];
      for (let c = 0; c < count; c += 1) {
        const slot = slots[c];
        cells.push(slot ? slot.text : '');
        cellEls.push(slot ? slot.el : undefined);
      }
      rows.push({ cells, attrs: attrsOf(tr), el: tr, cellEls });
    }
    const model: TableModel = { columns, rows, headerless, partial: false, truncated, pending: isBusy(table) };
    fillKeys(model);
    return model;
  }

  // ---- reading: ARIA table, grid and treegrid ---------------------------------------------------------------

  const GRID = '[role=table],[role=grid],[role=treegrid]';
  const CELLS = '[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]';

  function ariaCells(row: Element): Element[] {
    return Array.from(row.querySelectorAll(CELLS)).filter((c) => c.closest('[role=row]') === row);
  }
  function intAttr(el: Element, name: string): number {
    const n = parseInt(el.getAttribute(name) || '', 10);
    return isNaN(n) ? 0 : n;
  }
  /** Put each cell at its aria-colindex (1-based), else right after the previous one. */
  function placeCells(into: Array<Slot | undefined>, cells: Element[], start: number): void {
    let next = start;
    for (const cell of cells) {
      const ci = intAttr(cell, 'aria-colindex');
      const pos = ci > 0 ? ci - 1 : next;
      const span = Math.max(1, intAttr(cell, 'aria-colspan'));
      const text = cellText(cell);
      for (let i = 0; i < span && pos + i < MAX_COLS; i += 1) into[pos + i] = { el: cell, text, left: 0 };
      next = pos + span;
    }
  }

  function readAria(root: Element): TableModel {
    const rows = Array.from(root.querySelectorAll('[role=row]')).filter(
      (r) => r.closest(GRID) === root && (r.getAttribute('class') || '').indexOf('floating-filter') < 0,
    );
    // Rows that share an aria-rowindex are one row split over containers (AG Grid pinned columns).
    const groups: Array<{ index: number; rows: Element[]; header: boolean }> = [];
    const byIndex: Record<string, number> = {};
    for (const row of rows) {
      const cells = ariaCells(row);
      if (cells.length === 0) continue;
      const header = cells.some((c) => c.getAttribute('role') === 'columnheader') && !cells.some((c) => /^(grid)?cell$/.test(c.getAttribute('role') || ''));
      const idx = intAttr(row, 'aria-rowindex');
      const known = idx > 0 ? byIndex[String(idx)] : undefined;
      if (known !== undefined && groups[known]) { (groups[known] as { rows: Element[] }).rows.push(row); continue; }
      if (idx > 0) byIndex[String(idx)] = groups.length;
      groups.push({ index: idx, rows: [row], header });
    }
    if (groups.length > 1 && groups.every((g) => g.index > 0)) groups.sort((a, b) => a.index - b.index);

    const place = (g: { rows: Element[] }): Array<Slot | undefined> => {
      const out: Array<Slot | undefined> = [];
      for (const row of g.rows) placeCells(out, ariaCells(row), out.length);
      return out;
    };
    const headers = groups.filter((g) => g.header);
    const bodies = groups.filter((g) => !g.header);
    const headerSlots: Array<Slot | undefined> = headers.length ? place(headers[headers.length - 1] as { rows: Element[] }) : [];
    const placed = bodies.map((g) => ({ g, slots: place(g) }));
    let count = headerSlots.length;
    for (const b of placed) count = Math.max(count, b.slots.length);
    count = Math.min(count, MAX_COLS);

    const columns: ModelColumn[] = [];
    for (let i = 0; i < count; i += 1) {
      const slot = headerSlots[i];
      const col: ModelColumn = { name: slot ? squash(stripSort(slot.text)) : '' };
      const key = slot ? keyOf(slot.el) : undefined;
      if (key) col.key = key;
      columns.push(col);
    }

    const out: ModelRow[] = [];
    let truncated = false;
    for (const b of placed) {
      // One cell in a multi-column grid is "No rows" or a group heading, not a row.
      if (b.slots.filter(Boolean).length === 1 && count > 1 && b.g.rows.length === 1) continue;
      if (out.length >= MAX_ROWS) { truncated = true; break; }
      const cells: string[] = [];
      const cellEls: Array<Element | undefined> = [];
      for (let c = 0; c < count; c += 1) {
        const slot = b.slots[c];
        cells.push(slot ? slot.text : '');
        cellEls.push(slot ? slot.el : undefined);
      }
      let attrs: Record<string, string> = {};
      for (const row of b.g.rows) attrs = { ...attrsOf(row), ...attrs };
      out.push({ cells, attrs, el: b.g.rows[0], cellEls });
    }
    const declared = intAttr(root, 'aria-rowcount');
    const partial = declared > 0 && declared > out.length + headers.length;
    const model: TableModel = { columns, rows: out, headerless: headers.length === 0, partial, truncated, pending: isBusy(root) };
    fillKeys(model);
    return model;
  }

  function readTable(root: Element, _spec?: Pick<TableSpec, 'source' | 'layout' | 'locale'>): TableModel {
    if (root.tagName === 'TABLE') return readNative(root as HTMLTableElement);
    if (/^(table|grid|treegrid)$/.test(root.getAttribute('role') || '')) return readAria(root);
    return emptyModel('This is not a table the checker can read.');
  }

  // ---- finding things ---------------------------------------------------------------------------------------

  function findCol(model: TableModel, ref: ColumnRef): number {
    if (ref.key) {
      const i = model.columns.findIndex((c) => c.key === ref.key);
      if (i >= 0) return i;
    }
    const n = norm(ref.name);
    if (n) {
      const i = model.columns.findIndex((c) => norm(c.name) === n);
      if (i >= 0) return i;
    }
    if (model.headerless && typeof ref.index === 'number' && ref.index >= 0 && ref.index < model.columns.length) return ref.index;
    return -1;
  }
  function columnError(model: TableModel, ref: ColumnRef): string {
    const names = model.columns.map((c, i) => c.name || `column ${i + 1}`).join(', ');
    return `Column "${ref.name}" not found. Columns now: ${names || '(none)'}`;
  }
  function pageNote(spec: TableSpec): string {
    return spec.scope === 'rendered' ? ' (rows on the page only)' : '';
  }

  interface RowHit { rows: ModelRow[]; label: string; error?: string }
  function findRows(model: TableModel, ref: RowRef): RowHit {
    if (ref.by === 'index') {
      const row = model.rows[ref.value - 1];
      return { rows: row ? [row] : [], label: `row ${ref.value}` };
    }
    if (ref.by === 'attr') {
      return { rows: model.rows.filter((r) => r.attrs[ref.attr] === ref.value), label: `${ref.attr} = ${ref.value}` };
    }
    const idx = findCol(model, ref.column);
    if (idx < 0) return { rows: [], label: ref.value, error: columnError(model, ref.column) };
    const want = squash(ref.value);
    return { rows: model.rows.filter((r) => (r.cells[idx] ?? '') === want), label: ref.value };
  }
  function rowWhere(ref: RowRef): string {
    if (ref.by === 'cell') return `${ref.column.name} = "${ref.value}"`;
    if (ref.by === 'attr') return `${ref.attr} = "${ref.value}"`;
    return `row number ${ref.value}`;
  }
  function rowPlain(ref: RowRef): string {
    if (ref.by === 'cell') return `${ref.column.name} = ${ref.value}`;
    if (ref.by === 'attr') return `${ref.attr} = ${ref.value}`;
    return `row number ${ref.value}`;
  }

  // ---- matching ---------------------------------------------------------------------------------------------

  function expectedOf(m: TableMatch): string {
    switch (m.op) {
      case 'equals': return `"${m.value}"`;
      case 'contains': return `contains "${m.value}"`;
      case 'matches': return `matches ${m.pattern}`;
      case 'number': return `${CMP_SYMBOL[m.cmp]} ${m.value}`;
      case 'empty': return 'empty';
      default: return 'not empty';
    }
  }
  function matchWords(m: TableMatch): string {
    switch (m.op) {
      case 'equals': return `equals "${m.value}"`;
      case 'contains': return `contains "${m.value}"`;
      case 'matches': return `matches ${m.pattern}`;
      case 'number': return `is ${CMP_SYMBOL[m.cmp]} ${m.value}`;
      case 'empty': return 'is empty';
      default: return 'is not empty';
    }
  }
  function testCell(text: string, m: TableMatch, locale?: string): { ok: boolean; reason?: string } {
    const ic = (s: string) => ((m as { ignoreCase?: boolean }).ignoreCase ? s.toLowerCase() : s);
    switch (m.op) {
      case 'equals': return { ok: ic(text) === ic(squash(m.value)) };
      case 'contains': return { ok: ic(text).indexOf(ic(squash(m.value))) >= 0 };
      case 'matches': {
        let re: RegExp;
        try { re = new RegExp(m.pattern, m.ignoreCase ? 'i' : ''); } catch (e) { return { ok: false, reason: `invalid pattern: ${m.pattern}` }; }
        return { ok: re.test(text) };
      }
      case 'number': {
        const n = parseNumber(text, locale);
        if (n === null) return { ok: false, reason: `not a number: "${text}"` };
        return { ok: compare(n, m.cmp, m.value) };
      }
      case 'empty': return { ok: text === '' };
      default: return { ok: text !== '' };
    }
  }

  // ---- evaluating -------------------------------------------------------------------------------------------

  const pass = (message: string): Outcome => ({ status: 'pass', message, failures: [] });
  const fail = (message: string, failures: Fail[] = [], target?: Element): Outcome => ({ status: 'fail', message, failures, target });

  function checkOutcome(model: TableModel, spec: TableSpec, root?: Element): Outcome {
    if (model.error) return fail(model.error, [], root);
    const c = spec.check;
    const note = pageNote(spec);
    const tooMany = 'more than 5,000 rows; narrow the table';

    if (c.type === 'rowCount') {
      if (model.truncated) return fail(tooMany, [], root);
      const n = model.rows.length;
      if (compare(n, c.cmp, c.value)) return pass(`${n} rows${note}`);
      return fail(`Row count: expected ${CMP_SYMBOL[c.cmp]} ${c.value}, found ${n}${note}`, [{ row: '', column: '', expected: `${CMP_SYMBOL[c.cmp]} ${c.value}`, actual: String(n) }], root);
    }

    if (c.type === 'row') {
      const hit = findRows(model, c.row);
      if (hit.error) return fail(hit.error, [], root);
      const found = hit.rows.length > 0;
      if (found === c.present) return pass(c.present ? `Row where ${rowPlain(c.row)} found` : `No row where ${rowPlain(c.row)}`);
      if (c.present) {
        const read = spec.scope === 'rendered' ? `${model.rows.length} rows read; on the page only` : `${model.rows.length} rows read`;
        return fail(`No row where ${rowWhere(c.row)} (${read})`, [{ row: hit.label, column: '', expected: 'row present', actual: 'row missing' }], root);
      }
      return fail(`A row where ${rowWhere(c.row)} still exists${note}`, [{ row: hit.label, column: '', expected: 'row missing', actual: 'row present', el: hit.rows[0]?.el }], hit.rows[0]?.el);
    }

    if (c.type === 'cell') {
      const hit = findRows(model, c.row);
      if (hit.error) return fail(hit.error, [], root);
      const read = spec.scope === 'rendered' ? `${model.rows.length} rows read; on the page only` : `${model.rows.length} rows read`;
      if (hit.rows.length === 0) return fail(`No row where ${rowWhere(c.row)} (${read})`, [{ row: hit.label, column: c.column.name, expected: expectedOf(c.match), actual: 'row missing' }], root);
      if (hit.rows.length > 1) {
        const head = c.row.by === 'cell' ? `${c.row.column.name} = ${c.row.value}` : rowPlain(c.row);
        return fail(`${hit.rows.length} rows have ${head}; choose a column that names one row`, [], hit.rows[0]?.el);
      }
      const idx = findCol(model, c.column);
      if (idx < 0) return fail(columnError(model, c.column), [], root);
      const row = hit.rows[0] as ModelRow;
      const actual = row.cells[idx] ?? '';
      const t = testCell(actual, c.match, spec.locale);
      const el = (row.cellEls && row.cellEls[idx]) || row.el;
      if (t.ok) return pass(`${c.column.name} ${matchWords(c.match)}`);
      const why = t.reason ? t.reason : `expected ${expectedOf(c.match)}, found "${actual}"`;
      return fail(`${c.column.name} in the row where ${rowPlain(c.row)}: ${why}`, [{ row: hit.label, column: c.column.name, expected: expectedOf(c.match), actual, el }], el);
    }

    if (c.type === 'column') {
      if (model.truncated) return fail(tooMany, [], root);
      const idx = findCol(model, c.column);
      if (idx < 0) return fail(columnError(model, c.column), [], root);
      const bad: Fail[] = [];
      let badCount = 0;
      let good = 0;
      let firstReason = '';
      model.rows.forEach((row, i) => {
        const cellValue = row.cells[idx] ?? '';
        const t = testCell(cellValue, c.match, spec.locale);
        const want = c.quantifier === 'none' ? !t.ok : t.ok;
        if (t.ok) good += 1;
        if (!want) {
          badCount += 1;
          if (!firstReason && t.reason) firstReason = t.reason;
          if (bad.length < 5) bad.push({ row: `row ${i + 1}`, column: c.column.name, expected: (c.quantifier === 'none' ? 'not ' : '') + expectedOf(c.match), actual: cellValue, el: (row.cellEls && row.cellEls[idx]) || row.el });
        }
      });
      const total = model.rows.length;
      if (c.quantifier === 'every') {
        if (badCount === 0) return pass(`All ${total} rows: ${c.column.name} ${matchWords(c.match)}`);
        return fail(`${badCount} of ${total} rows: expected ${c.column.name} ${matchWords(c.match)}${firstReason ? ` (${firstReason})` : ''}${note}`, bad, bad[0]?.el);
      }
      if (c.quantifier === 'some') {
        if (good > 0) return pass(`${good} rows have ${c.column.name} ${matchWords(c.match)}`);
        return fail(`No row has ${c.column.name} ${matchWords(c.match)} (${total} rows read)${note}`, [{ row: '', column: c.column.name, expected: expectedOf(c.match), actual: 'none' }], root);
      }
      if (badCount === 0) return pass(`No row has ${c.column.name} ${matchWords(c.match)}`);
      return fail(`${badCount} of ${total} rows have ${c.column.name} ${matchWords(c.match)}${note}`, bad, bad[0]?.el);
    }

    return fail('This table check is not supported.', [], root);
  }

  function withPending(model: TableModel, o: Outcome): Outcome {
    if (o.status === 'fail' && !model.error && (model.pending || model.rows.length === 0)) return { ...o, status: 'pending' };
    return o;
  }
  function strip(o: Outcome): TableResult {
    return { status: o.status, message: o.message, failures: o.failures.slice(0, 5).map((f) => ({ row: f.row, column: f.column, expected: f.expected, actual: f.actual })) };
  }

  function evaluate(model: TableModel, spec: TableSpec): TableResult {
    return strip(withPending(model, checkOutcome(model, spec)));
  }

  function highlight(el: Element | undefined): void {
    if (!el) return;
    try {
      const h = el as HTMLElement;
      if (typeof h.scrollIntoView === 'function') h.scrollIntoView({ block: 'center', inline: 'nearest' });
      h.style.outline = '2px solid Highlight';
      h.style.outlineOffset = '-2px';
    } catch (e) { /* highlighting is a nicety; never fail the check for it */ }
  }

  function run(root: Element, spec: TableSpec): TableResult {
    const model = readTable(root, spec);
    const o = withPending(model, checkOutcome(model, spec, root));
    if (o.status === 'fail') highlight(o.target);
    return strip(o);
  }

  return { readTable, evaluate, run };
}
