import { describe, expect, it } from 'vitest';
import { dataFileToDataSet, expandDataRows, parseCsv, previewDataSet } from './data';

describe('parseCsv', () => {
  it('reads plain rows', () => {
    expect(parseCsv('a,b\n1,2\n3,4')).toEqual([['a', 'b'], ['1', '2'], ['3', '4']]);
  });
  it('handles CRLF, a trailing newline and a BOM', () => {
    expect(parseCsv('\uFEFFa,b\r\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('handles quotes, commas, doubled quotes and newlines inside quotes', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n"line1\r\nline2",z')).toEqual([
      ['a', 'b'], ['x, y', 'say "hi"'], ['line1\r\nline2', 'z'],
    ]);
  });
  it('keeps empty cells and skips blank lines', () => {
    expect(parseCsv('a,b,c\n1,,3\n\n,,\n')).toEqual([['a', 'b', 'c'], ['1', '', '3'], ['', '', '']]);
  });
  it('treats a lone CR as a line break and an unterminated quote as the rest of the cell', () => {
    expect(parseCsv('a\r1')).toEqual([['a'], ['1']]);
    expect(parseCsv('a\n"open')).toEqual([['a'], ['open']]);
  });
});

describe('dataFileToDataSet', () => {
  it('turns CSV into columns and rows, trimming header names', () => {
    expect(dataFileToDataSet('csv', ' user ,plan\nasha,pro')).toEqual({
      ok: true, data: { columns: ['user', 'plan'], rows: [{ user: 'asha', plan: 'pro' }] },
    });
  });
  it('pads short rows and refuses rows longer than the header', () => {
    expect(dataFileToDataSet('csv', 'a,b\n1')).toMatchObject({ ok: true, data: { rows: [{ a: '1', b: '' }] } });
    expect(dataFileToDataSet('csv', 'a\n1,2')).toMatchObject({ ok: false, message: expect.stringContaining('Line 2') });
  });
  it('reads a JSON array of flat objects and stringifies scalars', () => {
    expect(dataFileToDataSet('json', '[{"a":1,"b":true},{"a":"x","b":null}]')).toEqual({
      ok: true, data: { columns: ['a', 'b'], rows: [{ a: '1', b: 'true' }, { a: 'x', b: '' }] },
    });
  });
  it('refuses broken JSON, nested values and non-arrays', () => {
    expect(dataFileToDataSet('json', '{')).toMatchObject({ ok: false });
    expect(dataFileToDataSet('json', '{"a":1}')).toMatchObject({ ok: false });
    expect(dataFileToDataSet('json', '[{"a":{"b":1}}]')).toMatchObject({ ok: false, message: expect.stringContaining('flat') });
  });
  it('refuses an empty file, a secret-looking column and too many rows, with a hint', () => {
    expect(dataFileToDataSet('csv', '')).toMatchObject({ ok: false });
    const secret = dataFileToDataSet('csv', 'user,password\na,b');
    expect(secret).toMatchObject({ ok: false, message: expect.stringContaining('secret reference') });
    expect(JSON.stringify(secret)).not.toContain('"b"');
    const many = `a\n${Array.from({ length: 1001 }, () => 'x').join('\n')}`;
    expect(dataFileToDataSet('csv', many)).toMatchObject({ ok: false, message: expect.stringContaining('1,000') });
  });
});

describe('previewDataSet', () => {
  it('shows the first rows and says how many are left', () => {
    const data = { columns: ['a'], rows: Array.from({ length: 12 }, (_, i) => ({ a: String(i) })) };
    expect(previewDataSet(data, 5)).toEqual({ columns: ['a'], rows: data.rows.slice(0, 5), more: 7 });
    expect(previewDataSet(data, 50).more).toBe(0);
  });
});

describe('expandDataRows', () => {
  it('is one run with no variables when there is no data file', () => {
    expect(expandDataRows({ data: null })).toEqual([{ index: 0, variables: {} }]);
  });
  it('is one run per row, with {{data.col}} variables', () => {
    const data = { columns: ['user', 'plan'], rows: [{ user: 'a', plan: 'p' }, { user: 'b', plan: 'q' }] };
    expect(expandDataRows({ data })).toEqual([
      { index: 0, variables: { 'data.user': 'a', 'data.plan': 'p' } },
      { index: 1, variables: { 'data.user': 'b', 'data.plan': 'q' } },
    ]);
  });
  it('fills a missing cell with an empty string and does not run when the file has no rows', () => {
    expect(expandDataRows({ data: { columns: ['a', 'b'], rows: [{ a: '1' }] } })[0]!.variables).toEqual({ 'data.a': '1', 'data.b': '' });
    expect(expandDataRows({ data: { columns: ['a'], rows: [] } })).toEqual([]);
  });
});
