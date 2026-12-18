import { describe, expect, it } from 'vitest';
import { findTableRoot, manualTableFromRows, pickedTableFor, trackCount } from '../detect';
import { INVOICES, mount, rt, specFor } from './fixtures';

const q = (s: string) => document.querySelector(s) as Element;

const DIV_TABLE = `
<div id="wrap"><div class="grid css-1x2y3z">
  <div class="hd row"><span>Invoice</span><span>Status</span></div>
  <div class="row"><span>INV-001</span><span>Paid</span></div>
  <div class="row selected"><span>INV-002</span><span>Open</span></div>
  <div class="row odd"><span>INV-003</span><span>Paid</span></div>
</div></div>`;

describe('findTableRoot', () => {
  it('finds a native table from a cell', () => {
    mount(INVOICES);
    const found = findTableRoot(q('td'));
    expect(found?.root).toBe(q('#t'));
    expect(found?.source).toBe('native');
  });

  it('prefers an ARIA grid', () => {
    mount(`<div id="g" role="grid"><div role="row"><div role="columnheader">A</div></div><div role="row"><div role="gridcell" id="c">x</div></div></div>`);
    expect(findTableRoot(q('#c'))).toMatchObject({ source: 'aria' });
    expect(findTableRoot(q('#c'))?.root).toBe(q('#g'));
  });

  it('skips a layout table with role=presentation', () => {
    mount(`<table id="outer"><tr><td><table role="presentation" id="layout"><tr><td id="c">x</td></tr></table></td></tr></table>`);
    expect(findTableRoot(q('#c'))?.root).toBe(q('#outer'));
  });

  it('guesses a div table and stores the selectors it found', () => {
    mount(DIV_TABLE);
    const found = findTableRoot(q('.row:nth-child(3) span'));
    expect(found?.source).toBe('structural');
    expect(found?.root).toBe(q('.grid'));
    const model = rt.readTable(found!.root, specFor({ type: 'rowCount', cmp: 'gte', value: 0 }, { source: 'structural', layout: found!.layout }));
    expect(model.columns.map((c) => c.name)).toEqual(['Invoice', 'Status']);
    expect(model.rows.map((r) => r.cells)).toEqual([['INV-001', 'Paid'], ['INV-002', 'Open'], ['INV-003', 'Paid']]);
  });

  it('returns null where there is no table', () => {
    mount('<div><p id="p">hello</p></div>');
    expect(findTableRoot(q('#p'))).toBeNull();
  });

  it('counts the tracks of a grid template', () => {
    expect(trackCount('1fr 2fr 100px')).toBe(3);
    expect(trackCount('repeat(4, 1fr)')).toBe(4);
    expect(trackCount('repeat(2, minmax(0, 1fr)) 80px')).toBe(3);
    expect(trackCount('none')).toBeNull();
    expect(trackCount('1fr')).toBeNull();
  });

  it('splits a flat CSS grid by its track count', () => {
    mount(`<div id="g" style="display:grid;grid-template-columns:repeat(2, 1fr)">
      <b role="columnheader">Name</b><b role="columnheader">Qty</b>
      <i>Pen</i><i>3</i><i>Ink</i><i>5</i><i>Pad</i><i>7</i></div>`);
    const found = findTableRoot(q('i'));
    expect(found?.layout?.chunk).toBe(2);
    const model = rt.readTable(found!.root, specFor({ type: 'rowCount', cmp: 'gte', value: 0 }, { source: 'structural', layout: found!.layout }));
    expect(model.columns.map((c) => c.name)).toEqual(['Name', 'Qty']);
    expect(model.rows.map((r) => r.cells)).toEqual([['Pen', '3'], ['Ink', '5'], ['Pad', '7']]);
  });
});

describe('manualTableFromRows', () => {
  it('derives layout selectors that read back the same rows', () => {
    mount(`<section id="s"><div class="thead"><div class="r"><i>Item</i><i>Price</i></div></div>
      <div class="tbody"><div class="r"><b>Pen</b><b>2</b></div><div class="r"><b>Ink</b><b>9</b></div></div></section>`);
    const found = manualTableFromRows(q('.thead i'), q('.tbody b'));
    expect(found?.source).toBe('manual');
    const model = rt.readTable(found!.root, specFor({ type: 'rowCount', cmp: 'gte', value: 0 }, { source: 'manual', layout: found!.layout }));
    expect(model.columns.map((c) => c.name)).toEqual(['Item', 'Price']);
    expect(model.rows.map((r) => r.cells)).toEqual([['Pen', '2'], ['Ink', '9']]);
  });

  it('refuses the same row twice', () => {
    mount(DIV_TABLE);
    expect(manualTableFromRows(q('.row span'), q('.row span'))).toBeNull();
  });
});

describe('pickedTableFor', () => {
  it('reports columns, short samples, the clicked cell and the locale', () => {
    mount(INVOICES);
    document.documentElement.lang = 'de-DE';
    const picked = pickedTableFor(q('#t'), q('tbody tr:nth-child(2) td:nth-child(3)'), 'native');
    expect(picked.columns.map((c) => c.name)).toEqual(['Invoice', 'Customer', 'Status', 'Amount']);
    expect(picked.samples[1]).toEqual(['INV-002', 'Globex', 'Open', '$80.00']);
    expect(picked.clicked).toEqual({ row: 1, col: 2 });
    expect(picked.locale).toBe('de-DE');
    expect(picked.partial.paginated).toBe(false);
    expect(picked.selector).toBeTruthy();
    document.documentElement.lang = '';
  });

  it('clips long cells and many rows', () => {
    const rows = Array.from({ length: 250 }, (_, i) => `<tr><td>${'x'.repeat(200)}${i}</td><td>b</td></tr>`).join('');
    mount(`<table id="t"><thead><tr><th>A</th><th>B</th></tr></thead><tbody>${rows}</tbody></table>`);
    const picked = pickedTableFor(q('#t'), q('td'), 'native');
    expect(picked.samples).toHaveLength(200);
    expect(picked.samples[0]![0]!.length).toBe(80);
  });

  it('flags a paginator and an aria row count', () => {
    mount(`<div><table id="t" aria-rowcount="90"><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1x</td><td>b</td></tr></tbody></table><nav aria-label="Pagination"></nav></div>`);
    const picked = pickedTableFor(q('#t'), q('td'), 'native');
    expect(picked.partial.paginated).toBe(true);
    expect(picked.partial.ariaRowCount).toBe(90);
  });

  it('says which of several tables with the same columns was picked', () => {
    mount(INVOICES + INVOICES.replace('id="t"', 'id="t2"'));
    const second = pickedTableFor(q('#t2'), q('#t2 tbody tr td'), 'native');
    expect(second.sameColumns).toEqual({ nth: 2, of: 2 });
    mount(INVOICES);
    expect(pickedTableFor(q('#t'), q('#t tbody tr td'), 'native').sameColumns).toBeUndefined();
  });
});
