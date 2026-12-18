import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateTableCheck, resolveTableRoot, startTablePicker, type TablePickResult } from '../tableChecks';
import { INVOICES, mount, specFor } from '../../tables/__tests__/fixtures';

const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
const q = (s: string) => document.querySelector(s) as Element;

afterEach(() => { document.body.innerHTML = ''; });

describe('evaluateTableCheck', () => {
  const cell = specFor({ type: 'cell', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-001' }, column: { name: 'Status' }, match: { op: 'equals', value: 'Paid' } });

  it('passes and fails with the runtime message', async () => {
    mount(INVOICES);
    const ok = await evaluateTableCheck({ table: cell, selector: '#t' });
    expect(ok).toMatchObject({ status: 'pass', evaluationResult: 'Passed' });
    const bad = await evaluateTableCheck({ table: { ...cell, check: { ...cell.check, match: { op: 'equals', value: 'Open' } } }, selector: '#t' });
    expect(bad.status).toBe('fail');
    expect(bad.evaluationResult).toBe('Failed');
    expect(bad.observedResult).toContain('Paid');
  });

  it('finds the table by its columns when the check says so, whatever the selector is', async () => {
    mount(`<div><p>menu</p></div>${INVOICES}`);
    const r = await evaluateTableCheck({ table: { ...cell, locate: 'columns', columns: [{ name: 'Invoice' }, { name: 'Status' }] }, selector: '#moved-away > div > div:nth-of-type(7)' });
    expect(r).toMatchObject({ status: 'pass' });
  });

  it('refuses an invalid payload', async () => {
    mount(INVOICES);
    const r = await evaluateTableCheck({ table: { version: 2 }, selector: '#t' });
    expect(r.status).toBe('fail');
    expect(r.observedResult).toContain('cannot run');
  });

  it('fails when the table is missing or matched twice', async () => {
    mount(INVOICES);
    expect((await evaluateTableCheck({ table: cell, selector: '#nope' })).observedResult).toBe('Table not found');
    mount(INVOICES + INVOICES.replace('id="t"', 'id="t2"'));
    expect((await evaluateTableCheck({ table: cell, selector: 'table' })).observedResult).toMatch(/matched 2/);
  });

  it('waits for a busy table, then fails with the runtime message', async () => {
    mount(INVOICES.replace('<table id="t"', '<table id="t" aria-busy="true"'));
    const quick = await evaluateTableCheck({ table: cell, selector: '#t' }, { waitMs: 30, pollMs: 5 });
    // A busy grid may still show stale rows: a pass on them is not trusted, so the wait runs out and the check fails.
    expect(quick.status).toBe('fail');
    const rc = specFor({ type: 'rowCount', cmp: 'eq', value: 9 });
    const slow = await evaluateTableCheck({ table: rc, selector: '#t' }, { waitMs: 30, pollMs: 5 });
    expect(slow.status).toBe('fail');
  });

  it('clips the message to 300 characters', async () => {
    mount(INVOICES);
    const r = await evaluateTableCheck({ table: specFor({ type: 'cell', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-001' }, column: { name: 'Status' }, match: { op: 'equals', value: 'x'.repeat(400) } }), selector: '#t' });
    expect(r.observedResult.length).toBeLessThanOrEqual(300);
  });
});

describe('resolveTableRoot', () => {
  it('uses selector when no steps are given', () => {
    mount(INVOICES);
    expect(resolveTableRoot({ selector: '#t' })).toEqual({ root: q('#t') });
  });
});

describe('startTablePicker', () => {
  it('picks the table on click and highlights on hover', () => {
    mount(INVOICES);
    const results: TablePickResult[] = [];
    startTablePicker({ documentId: 'd', onDone: (r) => results.push(r) });
    q('td').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true }));
    expect((q('#t') as HTMLElement).style.outline).toContain('Highlight');
    click(q('td'));
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ picked: { source: 'native' } });
    expect((q('#t') as HTMLElement).style.outline).toBe('');
    click(q('td'));
    expect(results).toHaveLength(1);
  });

  it('does not let the recorder see the click', () => {
    mount(INVOICES);
    const seen = vi.fn();
    document.addEventListener('click', seen, true);
    startTablePicker({ documentId: 'd', onDone: () => {} });
    click(q('td'));
    document.removeEventListener('click', seen, true);
    expect(seen).not.toHaveBeenCalled();
  });

  it('cancels on Escape and reports where no table was found', () => {
    mount(`${INVOICES}<p id="p">x</p>`);
    const results: TablePickResult[] = [];
    startTablePicker({ documentId: 'd', onDone: (r) => results.push(r) });
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(results[0]).toHaveProperty('error');
    startTablePicker({ documentId: 'd', onDone: (r) => results.push(r) });
    click(q('#p'));
    expect(JSON.stringify(results[1])).toContain("Couldn't read a table");
  });

  it('manual mode takes a header click and then a row click', () => {
    mount(`<div id="r"><div class="h"><i>A</i><i>B</i></div><div class="b"><div class="x"><u>1x</u><u>2x</u></div><div class="x"><u>3x</u><u>4x</u></div></div></div>`);
    const results: TablePickResult[] = [];
    startTablePicker({ manual: true, documentId: 'd', onDone: (r) => results.push(r) });
    click(q('.h i'));
    expect(results).toHaveLength(0);
    click(q('.x u'));
    expect(results[0]).toMatchObject({ picked: { source: 'manual', columns: [{ name: 'A' }, { name: 'B' }] } });
  });
});

describe('evaluateTableCheck on a virtualised grid', () => {
  const ROW_H = 40;
  const SCREEN = 400;
  const TOTAL = 100;

  /** A scroll container that renders only the rows near scrollTop (see src/tables/__tests__/runtimeVirtual.test.ts). */
  function virtualGrid() {
    mount(`<div id="g" role="grid" aria-rowcount="${TOTAL + 1}">
      <div role="row"><span role="columnheader">Invoice</span><span role="columnheader">Status</span></div>
      <div id="vp"></div></div>`);
    const vp = document.getElementById('vp') as HTMLElement;
    vp.style.overflowY = 'auto';
    let top = 0;
    Object.defineProperty(vp, 'clientHeight', { configurable: true, get: () => SCREEN });
    Object.defineProperty(vp, 'scrollHeight', { configurable: true, get: () => TOTAL * ROW_H });
    Object.defineProperty(vp, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (v: number) => { top = Math.max(0, Math.min(v, TOTAL * ROW_H - SCREEN)); },
    });
    const render = () => {
      const first = Math.floor(top / ROW_H);
      const last = Math.min(TOTAL, first + Math.ceil(SCREEN / ROW_H) + 1);
      let html = '';
      for (let i = first; i < last; i += 1) html += `<div role="row"><span role="gridcell">INV-${String(i + 1).padStart(4, '0')}</span><span role="gridcell">${i % 2 ? 'Open' : 'Paid'}</span></div>`;
      vp.innerHTML = html;
    };
    vp.addEventListener('scroll', render);
    render();
  }

  const rowIs = (value: string, present = true) =>
    specFor({ type: 'row', row: { by: 'cell', column: { name: 'Invoice' }, value }, present }, { source: 'aria' });

  it('finds a row that is off the screen by scrolling, like an exported spec', async () => {
    vi.useFakeTimers();
    try {
      virtualGrid();
      expect(document.body.textContent).not.toContain('INV-0090');
      const p = evaluateTableCheck({ table: rowIs('INV-0090'), selector: '#g' });
      await vi.runAllTimersAsync();
      expect(await p).toMatchObject({ status: 'pass', evaluationResult: 'Passed' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('still fails for a row the grid does not have', async () => {
    vi.useFakeTimers();
    try {
      virtualGrid();
      const p = evaluateTableCheck({ table: rowIs('INV-9999'), selector: '#g' });
      await vi.runAllTimersAsync();
      expect((await p).status).toBe('fail');
    } finally {
      vi.useRealTimers();
    }
  });
});
