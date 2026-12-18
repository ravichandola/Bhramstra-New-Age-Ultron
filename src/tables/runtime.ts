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
  /** A scroll container inside the table holds more than 1.5 screens: rows are rendered as they scroll into view. */
  virtualized?: boolean;
  /** A paginator sits next to the table: only the current page is rendered. Pages are never clicked. */
  paginated?: boolean;
  /** `aria-rowcount` as the grid declared it (header rows included), when it gave a usable number. */
  ariaRowCount?: number;
  /** How many of the declared rows are header rows. */
  headerRows?: number;
  /** The grid's own scroll container, when `virtualized`. */
  scroller?: Element;
  /** Rows collected by scrolling. */
  scanned?: number;
  /** The scroll scan stopped at its step or time limit before the end. */
  scanLimited?: boolean;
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
  /** A header's name: a selection checkbox has no name, so the "false" read from it is not one. */
  function headerName(slot: { el: Element; text: string }): string {
    if ((slot.text === 'true' || slot.text === 'false') && slot.el.querySelector('input[type=checkbox],input[type=radio]')) return '';
    return squash(stripSort(slot.text));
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

  function localeOf(locale?: string): string {
    try {
      if (locale) { Intl.NumberFormat(locale); return locale; }
    } catch (e) { /* an unknown locale falls back to en-US */ }
    return 'en-US';
  }
  function numberSeparators(locale?: string): { group: string; decimal: string } {
    let group = ',';
    let decimal = '.';
    for (const part of new Intl.NumberFormat(localeOf(locale)).formatToParts(12345.6)) {
      if (part.type === 'group') group = part.value;
      if (part.type === 'decimal') decimal = part.value;
    }
    return { group: /\s/.test(group) ? ' ' : group, decimal };
  }
  /** Reads a number the way the page showed it: currency, %, unicode minus, (1,234), de-DE and en-IN groups. */
  function parseNumber(text: string, locale?: string): number | null {
    let s = squash(text);
    let negative = false;
    if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
    s = s.replace(/[\u2212\u2012\u2013\u2014]/g, '-');
    s = s.replace(/\p{Sc}/gu, '').replace(/%/g, '').replace(/^[A-Za-z]{3}(?:\s+(?=[\d(.,+-])|(?=[\d(.,]))/, '').replace(/(\d)\s*[A-Za-z]{3}$/, '$1');
    s = s.replace(/\s+/g, '');
    if (/^-/.test(s)) { negative = !negative; s = s.slice(1); } else if (/-$/.test(s)) { negative = !negative; s = s.slice(0, -1); }
    s = s.replace(/^\+/, '');
    const sep = numberSeparators(locale);
    const gsep = sep.group === ' ' ? '' : sep.group;
    const parts = s.split(sep.decimal);
    if (parts.length > 2) return null;
    const intPart = parts[0] || '';
    const frac = parts.length === 2 ? parts[1] || '' : '';
    if (parts.length === 2 && !/^\d+$/.test(frac)) return null;
    let digits = intPart;
    if (gsep && intPart.indexOf(gsep) >= 0) {
      const groups = intPart.split(gsep);
      const [head, ...rest] = groups;
      if (!head || !/^\d{1,3}$/.test(head) || !rest.every((g) => /^\d{2,3}$/.test(g))) return null;
      digits = groups.join('');
    }
    if (!/^\d+$/.test(digits) && !(digits === '' && frac !== '')) return null;
    const n = parseFloat(`${digits || '0'}${frac ? `.${frac}` : ''}`);
    return negative ? -n : n;
  }
  /** A date only when ISO or the locale's day/month/year order can read it; otherwise Date.parse. */
  function parseDate(text: string, locale?: string): number | null {
    const s = squash(text);
    if (!/\d.*\d/.test(s)) return null;
    const m = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})$/.exec(s);
    if (m && !/^\d{4}-/.test(s)) {
      const order = new Intl.DateTimeFormat(localeOf(locale)).formatToParts(new Date(2031, 10, 25)).filter((p) => p.type === 'day' || p.type === 'month' || p.type === 'year').map((p) => p.type);
      const v: Record<string, number> = {};
      order.forEach((t, i) => { v[t] = parseInt(m[i + 1] || '0', 10); });
      if (v.year !== undefined && v.month !== undefined && v.day !== undefined) {
        const y = v.year < 100 ? 2000 + v.year : v.year;
        const t = Date.UTC(y, v.month - 1, v.day);
        return isNaN(t) ? null : t;
      }
    }
    const t = Date.parse(s);
    return isNaN(t) ? null : t;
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
      const col: ModelColumn = { name: slot ? headerName(slot) : '' };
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
    const model: TableModel = { columns, rows, headerless, partial: false, truncated, pending: isBusy(table), headerRows: headCount };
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
    // A row of filter inputs under the header (AG Grid's floating filters) is neither a header nor data.
    const isFilterRow = (r: Element) => /floating-filter|row-filter|column-filter/.test(r.getAttribute('class') || '') || !!r.querySelector('[class*="floating-filter"]');
    const inGrid = Array.from(root.querySelectorAll('[role=row]')).filter((r) => r.closest(GRID) === root);
    const filterRows = inGrid.filter(isFilterRow);
    const rows = inGrid.filter((r) => !isFilterRow(r));
    // Pinned containers split one filter row in several; they share an aria-rowindex.
    const filterRowCount = filterRows.length ? new Set(filterRows.map((r, i) => r.getAttribute('aria-rowindex') || 'f' + i)).size : 0;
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
      const col: ModelColumn = { name: slot ? headerName(slot) : '' };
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
    const partial = declared > 0 && declared > out.length + headers.length + filterRowCount;
    const model: TableModel = { columns, rows: out, headerless: headers.length === 0, partial, truncated, pending: isBusy(root), headerRows: headers.length + filterRowCount };
    fillKeys(model);
    return model;
  }

  // ---- reading: structural and manual layouts --------------------------------------------------------------

  /**
   * `rowSelector` picks the body rows and `cellSelector` the cells inside each row. With `chunk`, `cellSelector` picks
   * every body cell of a flat CSS grid and the cells are cut into rows of `chunk`. `headerSelector` picks the header cells.
   */
  function readLayout(root: Element, layout: NonNullable<TableSpec['layout']>): TableModel {
    let hdr: Element[] = [];
    let bodyRows: Array<{ el?: Element; cells: Element[] }> = [];
    try {
      if (layout.headerSelector) hdr = Array.from(root.querySelectorAll(layout.headerSelector));
      if (layout.chunk && layout.chunk > 0) {
        const chunk = Math.max(1, Math.min(Math.floor(layout.chunk), MAX_COLS));
        const all = Array.from(root.querySelectorAll(layout.cellSelector)).filter((c) => hdr.indexOf(c) < 0);
        for (let i = 0; i < all.length; i += chunk) bodyRows.push({ cells: all.slice(i, i + chunk) });
        hdr = hdr.slice(0, chunk);
      } else {
        const rows = Array.from(root.querySelectorAll(layout.rowSelector)).filter((row) => !hdr.some((h) => row.contains(h)));
        bodyRows = rows.map((row) => ({ el: row, cells: Array.from(row.querySelectorAll(layout.cellSelector)) })).filter((x) => x.cells.length > 0);
      }
    } catch (e) {
      return emptyModel('The recorded table layout is not a valid selector.');
    }
    let count = hdr.length;
    for (const b of bodyRows) count = Math.max(count, b.cells.length);
    if (layout.chunk && layout.chunk > 0) count = Math.max(count, Math.min(Math.floor(layout.chunk), MAX_COLS));
    count = Math.min(count, MAX_COLS);
    const columns: ModelColumn[] = [];
    for (let i = 0; i < count; i += 1) {
      const h = hdr[i];
      const col: ModelColumn = { name: h ? headerText(h) : '' };
      const key = keyOf(h);
      if (key) col.key = key;
      columns.push(col);
    }
    const rows: ModelRow[] = [];
    let truncated = false;
    for (const b of bodyRows) {
      if (b.cells.length === 1 && count > 1) continue;
      if (rows.length >= MAX_ROWS) { truncated = true; break; }
      const cells: string[] = [];
      const cellEls: Array<Element | undefined> = [];
      for (let i = 0; i < count; i += 1) {
        const c = b.cells[i];
        cells.push(c ? cellText(c) : '');
        cellEls.push(c);
      }
      rows.push({ cells, attrs: b.el ? attrsOf(b.el) : {}, el: b.el || b.cells[0], cellEls });
    }
    const model: TableModel = { columns, rows, headerless: hdr.length === 0, partial: false, truncated, pending: isBusy(root), headerRows: hdr.length > 0 ? 1 : 0 };
    fillKeys(model);
    return model;
  }

  function readRaw(root: Element, spec?: Pick<TableSpec, 'source' | 'layout' | 'locale'>): TableModel {
    if (spec && spec.layout) return readLayout(root, spec.layout);
    if (root.tagName === 'TABLE') return readNative(root as HTMLTableElement);
    if (/^(table|grid|treegrid)$/.test(root.getAttribute('role') || '')) return readAria(root);
    return emptyModel('This is not a table the checker can read.');
  }

  // ---- partial tables: virtualised and paginated grids ------------------------------------------------------

  const PAGER = '[aria-label*="pagination" i],.mat-paginator,.ant-pagination,.p-paginator,nav[aria-label*="page" i]';

  /** The grid's own vertical scroll container: more than 1.5 screens of content and overflow auto or scroll. */
  function findScroller(root: Element): Element | undefined {
    const candidates: Element[] = [root].concat(Array.from(root.querySelectorAll('*')).slice(0, 3000));
    let best: Element | undefined;
    for (const el of candidates) {
      const ch = el.clientHeight;
      if (!(ch > 0) || !(el.scrollHeight > 1.5 * ch)) continue;
      let oy = '';
      try { oy = getComputedStyle(el).overflowY; } catch (e) { /* no computed style: not a scroller */ }
      if (oy !== 'auto' && oy !== 'scroll') continue;
      if (!best || el.scrollHeight > best.scrollHeight) best = el;
    }
    return best;
  }
  function hasPaginator(root: Element): boolean {
    try {
      let scope: Element | null = root.parentElement;
      for (let up = 0; scope && up < 3; up += 1, scope = scope.parentElement) {
        for (const p of Array.from(scope.querySelectorAll(PAGER))) if (!p.contains(root)) return true;
      }
    } catch (e) { /* an unsupported selector means no paginator is found */ }
    return false;
  }
  /** Marks a model "partial" when it shows only some of the rows (aria-rowcount, scroll container, paginator). */
  function annotate(root: Element, model: TableModel): void {
    if (model.error) return;
    const declared = intAttr(root, 'aria-rowcount');
    if (declared > 0) {
      model.ariaRowCount = declared;
      if (declared > model.rows.length + (model.headerRows || 0)) model.partial = true;
    }
    const scroller = findScroller(root);
    if (scroller) { model.virtualized = true; model.scroller = scroller; model.partial = true; }
    if (hasPaginator(root)) { model.paginated = true; model.partial = true; }
  }

  function readTable(root: Element, spec?: Pick<TableSpec, 'source' | 'layout' | 'locale'>): TableModel {
    const model = readRaw(root, spec);
    annotate(root, model);
    return model;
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
  function onPageOnly(model: TableModel, spec: TableSpec): boolean {
    return spec.scope === 'rendered' || (model.partial && !model.scanned);
  }
  function pageNote(model: TableModel, spec: TableSpec): string {
    return onPageOnly(model, spec) ? ' (rows on the page only)' : '';
  }
  /** What was searched, for "not found" messages. */
  function readNote(model: TableModel, spec: TableSpec): string {
    if (model.scanned) return `searched ${model.scanned.toLocaleString('en-US')} rows by scrolling${model.scanLimited ? '; stopped at the scan limit' : ''}`;
    return onPageOnly(model, spec) ? `${model.rows.length} rows read; on the page only` : `${model.rows.length} rows read`;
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
  // Compiled once per pattern; the reason text for a pattern that cannot compile or could freeze the page.
  const patterns: Record<string, RegExp | string> = {};
  /** A group that repeats and itself holds a repeat, such as (a+)+. Kept in step with src/tables/safePattern.ts. */
  function unsafePattern(pattern: string): boolean {
    let s = pattern.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
    const quantifier = /[+*]|\{\d+,\d*\}/;
    for (let i = 0; i < 100; i++) {
      const g = /\(([^()]*)\)([+*]|\{\d+,\d*\})?/.exec(s);
      if (!g) break;
      const inner = g[1] as string;
      const holds = quantifier.test(inner) || inner.indexOf('\u0001') >= 0;
      if (holds && g[2]) return true;
      s = s.slice(0, g.index) + (holds || g[2] ? '\u0001' : 'x') + s.slice(g.index + g[0].length);
    }
    return false;
  }
  function testCell(text: string, m: TableMatch, locale?: string): { ok: boolean; reason?: string } {
    const ic = (s: string) => ((m as { ignoreCase?: boolean }).ignoreCase ? s.toLowerCase() : s);
    switch (m.op) {
      case 'equals': return { ok: ic(text) === ic(squash(m.value)) };
      case 'contains': return { ok: ic(text).indexOf(ic(squash(m.value))) >= 0 };
      case 'matches': {
        const key = (m.ignoreCase ? 'i/' : '/') + m.pattern;
        let re = patterns[key];
        if (re === undefined) {
          try { re = unsafePattern(m.pattern) ? `pattern not allowed: ${m.pattern}` : new RegExp(m.pattern, m.ignoreCase ? 'i' : ''); } catch (e) { re = `invalid pattern: ${m.pattern}`; }
          patterns[key] = re;
        }
        if (typeof re === 'string') return { ok: false, reason: re };
        return { ok: re.test(text.length > 1000 ? text.slice(0, 1000) : text) };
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
    const note = pageNote(model, spec);
    const tooMany = 'more than 5,000 rows; narrow the table';

    if (c.type === 'rowCount') {
      const declaredRows = model.ariaRowCount ? Math.max(0, model.ariaRowCount - (model.headerRows || 0)) : -1;
      if (model.truncated && declaredRows < 0) return fail(tooMany, [], root);
      const n = declaredRows >= 0 ? declaredRows : model.rows.length;
      const countNote = declaredRows >= 0 ? '' : note;
      if (compare(n, c.cmp, c.value)) return pass(`${n} rows${countNote}`);
      return fail(`Row count: expected ${CMP_SYMBOL[c.cmp]} ${c.value}, found ${n}${countNote}`, [{ row: '', column: '', expected: `${CMP_SYMBOL[c.cmp]} ${c.value}`, actual: String(n) }], root);
    }

    if (c.type === 'row') {
      const hit = findRows(model, c.row);
      if (hit.error) return fail(hit.error, [], root);
      const found = hit.rows.length > 0;
      if (!c.present && found === false && model.scanLimited) {
        return fail(`No row where ${rowPlain(c.row)} was seen, but only ${model.scanned ?? model.rows.length} rows were searched before the scan stopped. Raise the step's wait or check the row by another way.`, [], root);
      }
      if (found === c.present) return pass(c.present ? `Row where ${rowPlain(c.row)} found` : `No row where ${rowPlain(c.row)}`);
      if (c.present) {
        return fail(`No row where ${rowWhere(c.row)} (${readNote(model, spec)})`, [{ row: hit.label, column: '', expected: 'row present', actual: 'row missing' }], root);
      }
      return fail(`A row where ${rowWhere(c.row)} still exists${note}`, [{ row: hit.label, column: '', expected: 'row missing', actual: 'row present', el: hit.rows[0]?.el }], hit.rows[0]?.el);
    }

    if (c.type === 'cell') {
      const hit = findRows(model, c.row);
      if (hit.error) return fail(hit.error, [], root);
      if (hit.rows.length === 0) return fail(`No row where ${rowWhere(c.row)} (${readNote(model, spec)})`, [{ row: hit.label, column: c.column.name, expected: expectedOf(c.match), actual: 'row missing' }], root);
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
        if (badCount === 0) return pass(`All ${total} rows: ${c.column.name} ${matchWords(c.match)}${pageNote(model, spec)}`);
        return fail(`${badCount} of ${total} rows: expected ${c.column.name} ${matchWords(c.match)}${firstReason ? ` (${firstReason})` : ''}${note}`, bad, bad[0]?.el);
      }
      if (c.quantifier === 'some') {
        if (good > 0) return pass(`${good} rows have ${c.column.name} ${matchWords(c.match)}`);
        return fail(`No row has ${c.column.name} ${matchWords(c.match)} (${total} rows read)${note}`, [{ row: '', column: c.column.name, expected: expectedOf(c.match), actual: 'none' }], root);
      }
      if (badCount === 0) return pass(`No row has ${c.column.name} ${matchWords(c.match)}`);
      return fail(`${badCount} of ${total} rows have ${c.column.name} ${matchWords(c.match)}${note}`, bad, bad[0]?.el);
    }

    if (c.type === 'sorted') {
      if (model.truncated) return fail(tooMany, [], root);
      const idx = findCol(model, c.column);
      if (idx < 0) return fail(columnError(model, c.column), [], root);
      const collator = new Intl.Collator(localeOf(spec.locale), { numeric: true, sensitivity: 'base' });
      const items: Array<{ row: number; text: string; n: number }> = [];
      for (let i = 0; i < model.rows.length; i += 1) {
        const row = model.rows[i];
        const text = row ? row.cells[idx] ?? '' : '';
        if (!row || text === '') continue; // empty cells are ignored
        let n = 0;
        if (c.as !== 'text') {
          const parsed = c.as === 'number' ? parseNumber(text, spec.locale) : parseDate(text, spec.locale);
          if (parsed === null) {
            const el = (row.cellEls && row.cellEls[idx]) || row.el;
            return fail(`${c.column.name} in row ${i + 1}: not a ${c.as}: "${text}"`, [{ row: `row ${i + 1}`, column: c.column.name, expected: c.as, actual: text, el }], el);
          }
          n = parsed;
        }
        items.push({ row: i, text, n });
      }
      const order = (a: { text: string; n: number }, b: { text: string; n: number }) => (c.as === 'text' ? collator.compare(a.text, b.text) : a.n - b.n);
      const sign = c.direction === 'asc' ? 1 : -1;
      const bad: Fail[] = [];
      let badCount = 0;
      for (let i = 1; i < items.length; i += 1) {
        const prev = items[i - 1] as { row: number; text: string; n: number };
        const cur = items[i] as { row: number; text: string; n: number };
        if (order(prev, cur) * sign > 0) {
          badCount += 1;
          if (bad.length < 5) {
            const r = model.rows[cur.row];
            bad.push({ row: `row ${cur.row + 1}`, column: c.column.name, expected: `${c.direction === 'asc' ? '>=' : '<='} "${prev.text}"`, actual: cur.text, el: (r && r.cellEls && r.cellEls[idx]) || (r && r.el) });
          }
        }
      }
      const words = c.direction === 'asc' ? 'low to high' : 'high to low';
      if (badCount === 0) return pass(`${c.column.name} is sorted ${words}${note}`);
      const first = bad[0] as Fail;
      return fail(`${c.column.name} is not sorted ${words}: ${first.row} "${first.actual}" is out of order${note}`, bad, first.el);
    }

    return fail('This table check is not supported.', [], root);
  }

  function withPending(model: TableModel, spec: TableSpec, o: Outcome): Outcome {
    if (model.error || o.status === 'pending') return o;
    // A grid that is still loading, or that is empty because a filter is applying, has not shown its answer yet:
    // a check that would pass on "nothing there" must not pass on it. A count of zero is the one check that means it.
    const c = spec.check;
    const emptyProvesNothing = model.rows.length === 0 && (c.type === 'column' || c.type === 'sorted' || (c.type === 'row' && !c.present));
    if (model.pending || emptyProvesNothing || (o.status === 'fail' && model.rows.length === 0)) return { ...o, status: 'pending' };
    return o;
  }
  function strip(o: Outcome): TableResult {
    return { status: o.status, message: o.message, failures: o.failures.slice(0, 5).map((f) => ({ row: f.row, column: f.column, expected: f.expected, actual: f.actual })) };
  }

  function evaluate(model: TableModel, spec: TableSpec): TableResult {
    return strip(withPending(model, spec, checkOutcome(model, spec)));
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

  // ---- finding the table by its columns ---------------------------------------------------------------------

  const TABLE_ROOTS = 'table:not([role=presentation]):not([role=none]),[role=table],[role=grid],[role=treegrid]';
  const MAX_TABLES_SCANNED = 60;

  /** Every table in `scope` whose header has all of `wanted`, innermost of nested ones, in page order; and those with most of them. */
  function tablesWithColumns(scope: Element, wanted: ColumnRef[]): { whole: Element[]; closest: Element[] } {
    const found = (scope.matches(TABLE_ROOTS) ? [scope] : []).concat(Array.from(scope.querySelectorAll(TABLE_ROOTS)));
    const read: Array<{ el: Element; hits: number }> = [];
    for (const el of found.slice(0, MAX_TABLES_SCANNED)) {
      const model = readRaw(el, undefined);
      if (model.error) continue;
      read.push({ el, hits: wanted.filter((c) => findCol(model, c) >= 0).length });
    }
    const whole = read.filter((r) => r.hits === wanted.length).map((r) => r.el);
    const best = read.reduce((m, r) => Math.max(m, r.hits), 0);
    return {
      whole: whole.filter((el) => !whole.some((other) => other !== el && el.contains(other))),
      closest: best > 0 && best < wanted.length ? read.filter((r) => r.hits === best).map((r) => r.el) : [],
    };
  }
  /**
   * The table a check is about when the page gives it no id or label: the table or grid inside `scope` whose header
   * has every recorded column (by key, else by name). Of tables nested in each other the innermost is taken, as the
   * picker does. When several separate tables have the columns, the one recorded as the nth is taken; with no
   * position recorded that is ambiguous and fails. When none has them all, the one with most of them is returned,
   * so the check can say which column is missing.
   */
  function locateTable(scope: Element, spec: TableSpec): { root?: Element; error?: string; pending?: boolean } {
    const wanted = spec.columns.filter((c) => norm(c.name) || c.key);
    if (wanted.length === 0) return { error: 'This check has no column names to find its table by.' };
    const names = wanted.map((c) => c.name || c.key).join(', ');
    const { whole, closest } = tablesWithColumns(scope, wanted);
    if (whole.length === 1) return { root: whole[0] };
    if (whole.length > 1) {
      const nth = spec.locateNth;
      if (nth && whole[nth - 1]) return { root: whole[nth - 1] };
      return { error: `${whole.length} tables on the page have the columns ${names}${nth ? `, but table number ${nth} is not there` : ''}. Give the table a test id or an accessible name to tell them apart.` };
    }
    if (closest.length === 1) return { root: closest[0] };
    return { error: `No table on the page has the columns ${names}.`, pending: true };
  }
  /** The table to run on: the one given, or, for a check that finds its table by columns, the one found in it. */
  function resolveRoot(root: Element, spec: TableSpec): { root: Element } | { result: TableResult } {
    if (spec.locate !== 'columns') return { root };
    const r = locateTable(root, spec);
    if (r.root) return { root: r.root };
    return { result: { status: r.pending ? 'pending' : 'fail', message: r.error ?? 'The table was not found.', failures: [] } };
  }

  function run(given: Element, spec: TableSpec): TableResult {
    const resolved = resolveRoot(given, spec);
    if ('result' in resolved) return resolved.result;
    const root = resolved.root;
    const model = readTable(root, spec);
    const o = withPending(model, spec, checkOutcome(model, spec, root));
    if (o.status === 'fail') highlight(o.target);
    return strip(o);
  }

  // ---- scrolling collection (replay) ------------------------------------------------------------------------

  const MAX_STEPS = 200;
  const MAX_SCAN_MS = 10000;

  /** Wait for the grid to render after a scroll: one frame plus a short timeout, never longer than 120 ms. */
  function settle(): Promise<void> {
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      setTimeout(finish, 120);
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { setTimeout(finish, 30); });
    });
  }
  function scrollTo(el: Element, top: number): void {
    el.scrollTop = top;
    el.dispatchEvent(new Event('scroll'));
  }
  /** A row's identity across scroll steps: its row id attribute, else the key column, else all its cells. */
  function rowIdentity(row: ModelRow, keyIdx: number): string {
    for (const a of ROW_ATTRS) { const v = row.attrs[a]; if (v) return `${a}=${v}`; }
    if (keyIdx >= 0) return `key=${row.cells[keyIdx] ?? ''}`;
    return `cells=${row.cells.join('\u0001')}`;
  }

  /**
   * Scrolls the grid's own container from top to bottom (80% of a screen per step, at most 200 steps or 10 s) and
   * collects rows by identity until `isDone` says the wanted row was seen. The scroll position is always restored.
   */
  async function scanRows(root: Element, spec: TableSpec, first: TableModel, budgetMs: number, isDone: (m: TableModel) => boolean): Promise<TableModel> {
    const scroller = first.scroller as Element;
    const original = scroller.scrollTop;
    const keyRef = spec.check.type === 'row' || spec.check.type === 'cell' ? spec.check.row : undefined;
    const keyIdx = keyRef && keyRef.by === 'cell' ? findCol(first, keyRef.column) : -1;
    const seen: Record<string, boolean> = {};
    const acc: ModelRow[] = [];
    const started = Date.now();
    let latest = first;
    let limited = false;
    const take = (m: TableModel) => {
      latest = m;
      for (const r of m.rows) {
        const id = rowIdentity(r, keyIdx);
        if (!seen[id]) { seen[id] = true; acc.push(r); }
      }
    };
    const merged = (): TableModel => ({ ...latest, rows: acc.slice(), scanned: acc.length, scanLimited: limited });
    try {
      scrollTo(scroller, 0);
      for (let step = 0; ; step += 1) {
        await settle();
        take(readRaw(root, spec));
        if (isDone(merged())) break;
        const room = scroller.scrollHeight - scroller.clientHeight;
        if (scroller.scrollTop >= room - 1) break;
        if (step + 1 >= MAX_STEPS || Date.now() - started >= budgetMs) { limited = true; break; }
        scrollTo(scroller, Math.min(room, scroller.scrollTop + Math.max(1, scroller.clientHeight * 0.8)));
      }
    } finally {
      try { scrollTo(scroller, original); } catch (e) { /* restoring is best effort */ }
    }
    const out = merged();
    out.partial = true;
    return out;
  }

  /**
   * Like `run`, but a row or cell check on a grid that scrolls looks through the whole grid by scrolling it.
   * A paginated grid is never navigated. Use this from `locator.evaluate`, which may be async.
   */
  async function runAsync(given: Element, spec: TableSpec, budgetMs?: number): Promise<TableResult> {
    const resolved = resolveRoot(given, spec);
    if ('result' in resolved) return resolved.result;
    const root = resolved.root;
    const first = readTable(root, spec);
    const c = spec.check;
    let model = first;
    if ((c.type === 'row' || c.type === 'cell') && !first.error && first.partial && first.virtualized && first.scroller && !first.pending) {
      const hit = findRows(first, c.row);
      if (!hit.error && hit.rows.length === 0) {
        model = await scanRows(root, spec, first, Math.min(MAX_SCAN_MS, budgetMs && budgetMs > 0 ? budgetMs : MAX_SCAN_MS), (m) => findRows(m, c.row).rows.length > 0);
      }
    }
    const o = withPending(model, spec, checkOutcome(model, spec, root));
    if (o.status === 'fail') highlight(o.target);
    return strip(o);
  }

  return { readTable, evaluate, run, runAsync, tablesWithColumns };
}
