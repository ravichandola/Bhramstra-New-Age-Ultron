import { describe, expect, it } from 'vitest';
import { mount, rowsOf, rt, specFor } from './fixtures';
import type { TableCheck, TableSpec } from '../types';

const layout = (l: NonNullable<TableSpec['layout']>): Partial<TableSpec> => ({ source: 'structural', layout: l });

describe('readTable: structural and manual layouts', () => {
  it('reads ngx-datatable', () => {
    mount(`<ngx-datatable id="t"><datatable-header><datatable-header-cell><span>Name</span></datatable-header-cell><datatable-header-cell><span>Gender</span></datatable-header-cell></datatable-header>
      <datatable-body><datatable-body-row><datatable-body-cell>Ann</datatable-body-cell><datatable-body-cell>female</datatable-body-cell></datatable-body-row>
      <datatable-body-row><datatable-body-cell>Bo</datatable-body-cell><datatable-body-cell>male</datatable-body-cell></datatable-body-row></datatable-body></ngx-datatable>`);
    const t = rowsOf('#t', layout({ rowSelector: 'datatable-body-row', cellSelector: 'datatable-body-cell', headerSelector: 'datatable-header-cell' }));
    expect(t.names).toEqual(['Name', 'Gender']);
    expect(t.cells).toEqual([['Ann', 'female'], ['Bo', 'male']]);
  });

  it('reads TanStack div markup with hashed class names', () => {
    mount(`<div id="t"><div class="css-1a2b3c"><div class="hd">Id</div><div class="hd">Total</div></div>
      <div class="body"><div class="r" data-id="7"><div class="c">7</div><div class="c">$5</div></div><div class="r" data-id="8"><div class="c">8</div><div class="c">$9</div></div></div></div>`);
    const t = rowsOf('#t', layout({ rowSelector: '.body .r', cellSelector: '.c', headerSelector: '.hd' }));
    expect(t.names).toEqual(['Id', 'Total']);
    expect(t.cells).toEqual([['7', '$5'], ['8', '$9']]);
    expect(t.model.rows[0]?.attrs).toEqual({ 'data-id': '7' });
  });

  it('splits a flat CSS grid by chunk', () => {
    mount(`<div id="t" style="display:grid;grid-template-columns:1fr 1fr 1fr"><b class="h">A</b><b class="h">B</b><b class="h">C</b>
      <i class="c">1</i><i class="c">2</i><i class="c">3</i><i class="c">4</i><i class="c">5</i><i class="c">6</i></div>`);
    const t = rowsOf('#t', layout({ rowSelector: '', cellSelector: '.c', headerSelector: '.h', chunk: 3 }));
    expect(t.names).toEqual(['A', 'B', 'C']);
    expect(t.cells).toEqual([['1', '2', '3'], ['4', '5', '6']]);
  });

  it('works without a header (manual layout) and pads short rows', () => {
    mount(`<div id="t"><p class="r"><u>a</u><u>b</u></p><p class="r"><u>c</u></p><p class="r"><u>d</u><u>e</u></p></div>`);
    const t = rowsOf('#t', layout({ rowSelector: '.r', cellSelector: 'u' }));
    expect(t.model.headerless).toBe(true);
    expect(t.cells).toEqual([['a', 'b'], ['d', 'e']]);
  });

  it('fails clearly on a selector that does not parse', () => {
    mount('<div id="t"></div>');
    const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'eq', value: 0 }, layout({ rowSelector: '((', cellSelector: 'x' })));
    expect(r.status).toBe('fail');
    expect(r.message).toContain('not a valid selector');
  });

  it('runs a check through the layout', () => {
    mount(`<div id="t"><div class="h">Name</div><div class="r"><i>Ann</i></div><div class="r"><i>Bo</i></div></div>`);
    const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'rowCount', cmp: 'eq', value: 2 }, layout({ rowSelector: '.r', cellSelector: 'i', headerSelector: '.h' })));
    expect(r.status).toBe('pass');
  });
});

function amounts(values: string[], header = 'Amount'): HTMLElement {
  return mount(`<table id="t"><thead><tr><th>${header}</th></tr></thead><tbody>${values.map((v) => `<tr><td>${v}</td></tr>`).join('')}</tbody></table>`);
}
const num = (text: string, locale?: string, value = 0): string => {
  amounts([text]);
  return rt.run(document.getElementById('t') as Element, specFor({ type: 'cell', row: { by: 'index', value: 1 }, column: { name: 'Amount' }, match: { op: 'number', cmp: 'eq', value } }, { locale })).message;
};
const parses = (text: string, value: number, locale?: string) => {
  amounts([text]);
  const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'cell', row: { by: 'index', value: 1 }, column: { name: 'Amount' }, match: { op: 'number', cmp: 'eq', value } }, { locale }));
  return r.status === 'pass';
};

describe('number parsing by locale', () => {
  it('en-US', () => {
    expect(parses('$1,234.50', 1234.5, 'en-US')).toBe(true);
    expect(parses('12%', 12, 'en-US')).toBe(true);
    expect(parses('(1,234)', -1234, 'en-US')).toBe(true);
    expect(parses('−5.5', -5.5, 'en-US')).toBe(true);
    expect(parses('USD 99', 99)).toBe(true);
    expect(parses('42 EUR', 42)).toBe(true);
    expect(parses('.5', 0.5, 'en-US')).toBe(true);
  });
  it('de-DE', () => {
    expect(parses('1.234,50 €', 1234.5, 'de-DE')).toBe(true);
    expect(parses('1.234', 1234, 'de-DE')).toBe(true);
    expect(parses('-12,5', -12.5, 'de-DE')).toBe(true);
  });
  it('en-IN', () => {
    expect(parses('₹1,23,456.75', 123456.75, 'en-IN')).toBe(true);
    expect(parses('12,34,567', 1234567, 'en-IN')).toBe(true);
  });
  it('rejects text, misplaced groups and a wrong locale reading', () => {
    expect(num('—')).toContain('not a number: "—"');
    expect(num('INV-001')).toContain('not a number');
    expect(num('1,2', 'en-US')).toContain('not a number');
    expect(num('1,5', 'en-US')).toContain('not a number');
    expect(num('1.2.3', 'en-US')).toContain('not a number');
    expect(num('', 'en-US')).toContain('not a number');
    expect(parses('1,234', 1.234, 'de-DE')).toBe(true);
  });
  it('falls back to en-US for an unknown locale', () => {
    expect(parses('1,234', 1234, 'xx-not-a-locale-!!')).toBe(true);
  });
});

describe('sorted', () => {
  const sorted = (values: string[], as: 'text' | 'number' | 'date', direction: 'asc' | 'desc', extra: Partial<TableSpec> = {}) => {
    amounts(values);
    const check: TableCheck = { type: 'sorted', column: { name: 'Amount' }, direction, as };
    return rt.run(document.getElementById('t') as Element, specFor(check, extra));
  };

  it('numbers ascending and descending, with locale', () => {
    expect(sorted(['$5', '$10', '$1,000'], 'number', 'asc').status).toBe('pass');
    expect(sorted(['$5', '$10', '$1,000'], 'number', 'desc').status).toBe('fail');
    expect(sorted(['1.000,5', '20,5', '3'], 'number', 'desc', { locale: 'de-DE' }).status).toBe('pass');
  });
  it('names the first out-of-order row', () => {
    const r = sorted(['1', '3', '2'], 'number', 'asc');
    expect(r.status).toBe('fail');
    expect(r.message).toBe('Amount is not sorted low to high: row 3 "2" is out of order');
    expect(r.failures[0]).toEqual({ row: 'row 3', column: 'Amount', expected: '>= "3"', actual: '2' });
  });
  it('text uses a numeric, case-insensitive collation', () => {
    expect(sorted(['a2', 'A10', 'b1'], 'text', 'asc').status).toBe('pass');
    expect(sorted(['item 9', 'Item 10'], 'text', 'asc').status).toBe('pass');
    expect(sorted(['b', 'a'], 'text', 'asc').status).toBe('fail');
  });
  it('dates: ISO, day-first and month-first', () => {
    expect(sorted(['2026-01-05', '2026-02-01', '2026-12-31'], 'date', 'asc').status).toBe('pass');
    expect(sorted(['01.12.2026', '05.12.2026', '01.01.2027'], 'date', 'asc', { locale: 'de-DE' }).status).toBe('pass');
    expect(sorted(['12/01/2026', '12/05/2026'], 'date', 'asc', { locale: 'en-US' }).status).toBe('pass');
    expect(sorted(['05.12.2026', '01.12.2026'], 'date', 'asc', { locale: 'de-DE' }).status).toBe('fail');
    expect(sorted(['Jan 5, 2026', 'Feb 1, 2026'], 'date', 'asc').status).toBe('pass');
  });
  it('fails on a cell that is not a number or a date', () => {
    expect(sorted(['1', '—'], 'number', 'asc').message).toBe('Amount in row 2: not a number: "—"');
    expect(sorted(['2026-01-01', 'soon'], 'date', 'asc').message).toContain('not a date');
  });
  it('ignores empty cells and passes with fewer than two values', () => {
    expect(sorted(['1', '', '2', ''], 'number', 'asc').status).toBe('pass');
    expect(sorted(['7'], 'number', 'desc').status).toBe('pass');
  });
  it('says rows on the page only when rendered, and needs the column', () => {
    expect(sorted(['2', '1'], 'number', 'asc', { scope: 'rendered' }).message).toContain('(rows on the page only)');
    amounts(['1']);
    const r = rt.run(document.getElementById('t') as Element, specFor({ type: 'sorted', column: { name: 'Price' }, direction: 'asc', as: 'number' }));
    expect(r.message).toContain('Column "Price" not found');
  });
});
