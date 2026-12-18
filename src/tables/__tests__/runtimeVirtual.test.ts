import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, rt, specFor } from './fixtures';
import type { TableCheck, TableSpec } from '../types';

const ROW_H = 40;
const SCREEN = 400;

interface VirtualOptions { total: number; onScroll?: () => void; aria?: boolean; pager?: boolean; rowCount?: number }

/** A grid whose scroll container renders only the rows near scrollTop, like AG Grid or react-window. */
function virtualGrid(opts: VirtualOptions) {
  const aria = opts.aria === false ? '' : ` aria-rowcount="${opts.rowCount ?? opts.total + 1}"`;
  mount(`<div id="wrap"><div id="g" role="grid"${aria}>
    <div role="row"><span role="columnheader">Invoice</span><span role="columnheader">Status</span></div>
    <div id="vp"></div></div>${opts.pager ? '<div class="mat-paginator">1-10 of 100</div>' : ''}</div>`);
  const g = document.getElementById('g') as HTMLElement;
  const vp = document.getElementById('vp') as HTMLElement;
  vp.style.overflowY = 'auto';
  let top = 0;
  const state = { sets: [] as number[], renders: 0 };
  Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => SCREEN });
  Object.defineProperty(vp, 'scrollHeight', { configurable: true, get: () => opts.total * ROW_H });
  Object.defineProperty(vp, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (v: number) => { top = Math.max(0, Math.min(v, opts.total * ROW_H - SCREEN)); state.sets.push(top); },
  });
  const render = () => {
    state.renders += 1;
    const first = Math.floor(top / ROW_H);
    const last = Math.min(opts.total, first + Math.ceil(SCREEN / ROW_H) + 1);
    let html = '';
    for (let i = first; i < last; i += 1) html += `<div role="row"><span role="gridcell">INV-${String(i + 1).padStart(4, '0')}</span><span role="gridcell">${i % 2 ? 'Open' : 'Paid'}</span></div>`;
    vp.innerHTML = html;
    opts.onScroll?.();
  };
  vp.addEventListener('scroll', render);
  render();
  return { g, vp, state, render, top: () => top };
}

const byInv = (value: string) => ({ by: 'cell' as const, column: { name: 'Invoice' }, value });
const spec = (check: TableCheck, extra: Partial<TableSpec> = {}) => specFor(check, { source: 'aria', ...extra });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

async function runScan(root: Element, s: TableSpec) {
  const p = rt.runAsync(root, s);
  await vi.runAllTimersAsync();
  return p;
}

describe('partial detection', () => {
  it('marks a grid with a scroll container of more than 1.5 screens as virtualised and partial', () => {
    const { g, vp } = virtualGrid({ total: 100, aria: false });
    const m = rt.readTable(g, spec({ type: 'rowCount', cmp: 'gte', value: 0 }));
    expect(m.virtualized).toBe(true);
    expect(m.scroller).toBe(vp);
    expect(m.partial).toBe(true);
    expect(m.paginated).toBeUndefined();
  });

  it('does not mark a scroll container of 1.5 screens or less', () => {
    const { g } = virtualGrid({ total: 15, aria: false }); // 600px over 400px = exactly 1.5
    expect(rt.readTable(g, spec({ type: 'rowCount', cmp: 'gte', value: 0 })).virtualized).toBeUndefined();
  });

  it('reads aria-rowcount and flags a grid that declares more rows than it holds', () => {
    const { g } = virtualGrid({ total: 12, rowCount: 501 });
    const m = rt.readTable(g, spec({ type: 'rowCount', cmp: 'gte', value: 0 }));
    expect(m.ariaRowCount).toBe(501);
    expect(m.headerRows).toBe(1);
    expect(m.partial).toBe(true);
  });

  it('marks a table with a paginator within its closest ancestors as paginated and partial', () => {
    mount(`<div><table id="t"><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table><nav aria-label="Table Pagination">1 2 3</nav></div>`);
    const m = rt.readTable(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'gte', value: 0 }));
    expect(m.paginated).toBe(true);
    expect(m.partial).toBe(true);
    expect(m.virtualized).toBeUndefined();
  });

  it.each(['<div class="ant-pagination"></div>', '<div class="p-paginator"></div>', '<nav aria-label="Go to page"></nav>'])('finds the paginator %s', (pager) => {
    mount(`<section><table id="t"><tr><th>A</th></tr><tr><td>1</td></tr></table>${pager}</section>`);
    expect(rt.readTable(document.getElementById('t') as Element).paginated).toBe(true);
  });

  it('ignores a paginator that is more than three ancestors away', () => {
    mount(`<div><div class="mat-paginator"></div><div><div><div><table id="t"><tr><th>A</th></tr><tr><td>1</td></tr></table></div></div></div></div>`);
    expect(rt.readTable(document.getElementById('t') as Element).paginated).toBeUndefined();
  });

  it('leaves a plain table not partial', () => {
    mount('<table id="t"><tr><th>A</th></tr><tr><td>1</td></tr></table>');
    const m = rt.readTable(document.getElementById('t') as Element);
    expect(m.partial).toBe(false);
    expect(m.virtualized).toBeUndefined();
  });
});

describe('scrolling collection', () => {
  it('finds a row that is off screen by scrolling, then restores the scroll position', async () => {
    const { g, vp, top } = virtualGrid({ total: 300 });
    vp.scrollTop = 123;
    const r = await runScan(g, spec({ type: 'row', row: byInv('INV-0250'), present: true }));
    expect(r.status).toBe('pass');
    expect(top()).toBe(123);
  });

  it('stops early once the row is found', async () => {
    const { g, state } = virtualGrid({ total: 3000 });
    await runScan(g, spec({ type: 'row', row: byInv('INV-0030'), present: true }));
    expect(state.renders).toBeLessThan(10);
  });

  it('checks a cell in a row found by scrolling', async () => {
    const { g } = virtualGrid({ total: 300 });
    const ok = await runScan(g, spec({ type: 'cell', row: byInv('INV-0200'), column: { name: 'Status' }, match: { op: 'equals', value: 'Open' } }));
    expect(ok.status).toBe('pass'); // row 200 is the 200th, odd index 199, so Open
    const bad = await runScan(g, spec({ type: 'cell', row: byInv('INV-0200'), column: { name: 'Status' }, match: { op: 'equals', value: 'Paid' } }));
    expect(bad.status).toBe('fail');
  });

  it('reads the whole grid for a missing row and says how many rows were searched', async () => {
    const { g, top } = virtualGrid({ total: 1240 });
    const r = await runScan(g, spec({ type: 'row', row: byInv('INV-9999'), present: true }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('searched 1,240 rows by scrolling');
    expect(top()).toBe(0);
  });

  it('confirms an absent row only after the full scan', async () => {
    const { g } = virtualGrid({ total: 400 });
    const absent = await runScan(g, spec({ type: 'row', row: byInv('INV-9999'), present: false }));
    expect(absent.status).toBe('pass');
    const there = await runScan(g, spec({ type: 'row', row: byInv('INV-0350'), present: false }));
    expect(there.status).toBe('fail');
    expect(there.message).toContain('still exists');
  });

  it('does not scroll when the row is already on screen', async () => {
    const { g, state } = virtualGrid({ total: 300 });
    const sets = state.sets.length;
    const r = await runScan(g, spec({ type: 'row', row: byInv('INV-0002'), present: true }));
    expect(r.status).toBe('pass');
    expect(state.sets.length).toBe(sets);
  });

  it('collects each row once, by its row id attribute', async () => {
    const { g, vp } = virtualGrid({ total: 100 });
    // Re-render with ids and a duplicate-looking value so identity must come from the attribute.
    vp.addEventListener('scroll', () => {
      vp.querySelectorAll('[role=row]').forEach((row, i) => row.setAttribute('data-row-id', `r${Math.floor(vp.scrollTop / ROW_H) + i}`));
    });
    const r = await runScan(g, spec({ type: 'row', row: byInv('INV-9999'), present: true }));
    expect(r.message).toContain('searched 100 rows by scrolling');
  });

  it('restores the scroll position when reading fails', async () => {
    const { g, vp, top } = virtualGrid({ total: 300 });
    vp.scrollTop = 80;
    const real = g.querySelectorAll.bind(g);
    let calls = 0;
    // The first reads (detection, first look) work; the third read, during the scan, fails.
    g.querySelectorAll = ((sel: string) => { calls += 1; if (calls > 4) throw new Error('boom'); return real(sel); }) as typeof g.querySelectorAll;
    const settled = rt.runAsync(g, spec({ type: 'row', row: byInv('INV-9999'), present: true })).then(() => 'ok', (e: Error) => e.message);
    await vi.runAllTimersAsync();
    expect(await settled).toBe('boom');
    expect(top()).toBe(80);
  });

  it('stops after 200 steps', async () => {
    const { g, state } = virtualGrid({ total: 100000 });
    const r = await runScan(g, spec({ type: 'row', row: byInv('INV-99999'), present: true }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('stopped at the scan limit');
    expect(state.renders).toBeLessThanOrEqual(205);
    expect(state.renders).toBeGreaterThan(150);
  });

  it('does not confirm an absent row when the scan stopped at its limit', async () => {
    const { g } = virtualGrid({ total: 100000 });
    const r = await runScan(g, spec({ type: 'row', row: byInv('INV-99999'), present: false }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('before the scan stopped');
  });

  it('stops within the time the caller gives', async () => {
    const { g, state } = virtualGrid({ total: 100000, onScroll: () => { vi.setSystemTime(Date.now() + 400); } });
    const p = rt.runAsync(g, spec({ type: 'row', row: byInv('INV-99999'), present: true }), 2000);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.message).toContain('stopped at the scan limit');
    expect(state.renders).toBeLessThan(10);
  });

  it('stops after 10 seconds when the grid renders slowly', async () => {
    // Every render costs 400 ms of (fake) time, so the 10 s limit comes long before 200 steps.
    const { g, state } = virtualGrid({ total: 100000, onScroll: () => { vi.setSystemTime(Date.now() + 400); } });
    const r = await runScan(g, spec({ type: 'row', row: byInv('INV-99999'), present: true }));
    expect(r.message).toContain('stopped at the scan limit');
    expect(state.renders).toBeGreaterThan(20);
    expect(state.renders).toBeLessThan(40);
  });

  it('never navigates a paginated table and says the rows are on the page only', async () => {
    mount(`<div><table id="t"><thead><tr><th>Invoice</th></tr></thead><tbody><tr><td>INV-1</td></tr><tr><td>INV-2</td></tr></tbody></table><div class="mat-paginator"><button id="next">next</button></div></div>`);
    const click = vi.fn();
    document.getElementById('next')?.addEventListener('click', click);
    const r = await runScan(document.getElementById('t') as Element, spec({ type: 'row', row: byInv('INV-77'), present: true }, { source: 'native' }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('2 rows read; on the page only');
    expect(click).not.toHaveBeenCalled();
  });
});

describe('aggregate checks on a partial table', () => {
  it('say rows on the page only for row count, column and sorted', () => {
    const { g } = virtualGrid({ total: 100, aria: false });
    const count = rt.run(g, spec({ type: 'rowCount', cmp: 'eq', value: 5 }));
    expect(count.message).toContain('(rows on the page only)');
    const col = rt.run(g, spec({ type: 'column', column: { name: 'Status' }, quantifier: 'every', match: { op: 'equals', value: 'Nope' } }));
    expect(col.message).toContain('(rows on the page only)');
    const sorted = rt.run(g, spec({ type: 'sorted', column: { name: 'Invoice' }, direction: 'desc', as: 'text' }));
    expect(sorted.message).toContain('(rows on the page only)');
  });

  it('say it for a paginated table too, without a scope of rendered', () => {
    mount(`<div><table id="t"><thead><tr><th>N</th></tr></thead><tbody><tr><td>2</td></tr><tr><td>1</td></tr></tbody></table><div class="ant-pagination"></div></div>`);
    const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'sorted', column: { name: 'N' }, direction: 'asc', as: 'number' }));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('(rows on the page only)');
  });

  it('count rows from aria-rowcount minus header rows, without the page-only note', () => {
    const { g } = virtualGrid({ total: 12, rowCount: 501 });
    const ok = rt.run(g, spec({ type: 'rowCount', cmp: 'eq', value: 500 }));
    expect(ok.status).toBe('pass');
    expect(ok.message).toBe('500 rows');
    const bad = rt.run(g, spec({ type: 'rowCount', cmp: 'gte', value: 600 }));
    expect(bad.status).toBe('fail');
    expect(bad.message).toBe('Row count: expected >= 600, found 500');
  });

  it('do not add the note to a table that is not partial', () => {
    mount('<table id="t"><tr><th>A</th></tr><tr><td>1</td></tr></table>');
    expect(rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'eq', value: 1 })).message).toBe('1 rows');
  });
});
