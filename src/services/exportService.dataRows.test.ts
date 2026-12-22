// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataRowLines } from './exportService';

type LoadRows = (file: string | undefined, columns: readonly string[]) => Record<string, string>[];
const COLUMNS = ['PAN', 'Annual income', 'Address'];

/** The loader exactly as a data-driven spec contains it, run as a module. */
let loadRows: LoadRows;
let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bh-data-rows-'));
  const module = join(dir, 'loader.ts');
  writeFileSync(module, ["import { existsSync, readFileSync } from 'node:fs';", ...dataRowLines(undefined, COLUMNS), 'export { loadRows };'].join('\n'));
  ({ loadRows } = (await import(pathToFileURL(module).href)) as { loadRows: LoadRows });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string, text: string) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};

describe('the data file reader of a data-driven spec', () => {
  it('runs once with the recorded values when there is no file', () => {
    expect(loadRows(undefined, COLUMNS)).toEqual([{}]);
    expect(loadRows(join(dir, 'missing.csv'), COLUMNS)).toEqual([{}]);
  });

  it('matches columns ignoring case and extra spaces, as the side panel does', () => {
    const rows = loadRows(file('case.csv', 'pan ,  annual   INCOME\nABCDE1234F,500000\n'), COLUMNS);
    expect(rows).toEqual([{ PAN: 'ABCDE1234F', 'Annual income': '500000' }]);
  });

  it('keeps a quoted cell that holds commas, doubled quotes and line breaks in one row', () => {
    const rows = loadRows(file('multi.csv', '\uFEFFPAN,Address\r\nX1,"221B ""Baker"" St,\r\nLondon"\r\nX2,Main Rd\r\n'), COLUMNS);
    expect(rows).toEqual([
      { PAN: 'X1', Address: '221B "Baker" St,\r\nLondon' },
      { PAN: 'X2', Address: 'Main Rd' },
    ]);
  });

  it('leaves an empty cell to the recorded value and skips blank lines', () => {
    expect(loadRows(file('empty.csv', 'PAN,Address\n,Main Rd\n\n  \n'), COLUMNS)).toEqual([{ Address: 'Main Rd' }]);
  });

  it('accepts a column that names the row', () => {
    expect(loadRows(file('named.csv', 'Scenario,PAN\nInvalid PAN,123\n'), COLUMNS)).toEqual([{ PAN: '123' }]);
  });

  it('stops the run on a column that is not a field, instead of replaying the recorded value', () => {
    const path = file('typo.csv', 'PAN number,Address\n1,2\n');
    expect(() => loadRows(path, COLUMNS)).toThrow('no field is called "PAN number". Columns: PAN, Annual income, Address.');
    const headerOnly = file('header-only-typo.csv', 'PAN number,Address\n');
    expect(() => loadRows(headerOnly, COLUMNS)).toThrow('no field is called "PAN number". Columns: PAN, Annual income, Address.');
  });

  it('stops the run on duplicate CSV headers or extra cells in a row', () => {
    expect(() => loadRows(file('dup.csv', 'PAN,pan\n1,2\n'), COLUMNS)).toThrow('duplicate column "pan" (matches "PAN").');
    expect(() => loadRows(file('extra.csv', 'PAN,Address\n1,2,3\n'), COLUMNS)).toThrow('row 1 has 3 cells, but the header has 2.');
  });

  it('reads JSON rows the same way and stops on a file that is not a list of objects', () => {
    expect(loadRows(file('rows.json', '[{"pan":"X","Address":null},{"Annual income":42}]'), COLUMNS)).toEqual([{ PAN: 'X' }, { 'Annual income': '42' }]);
    expect(loadRows(file('none.json', '[]'), COLUMNS)).toEqual([{}]);
    expect(() => loadRows(file('object.json', '{"PAN":"X"}'), COLUMNS)).toThrow('must hold a JSON list of rows');
    expect(() => loadRows(file('primitives.json', '[null, "oops", 42]'), COLUMNS)).toThrow('row 1 must be a JSON object.');
    expect(() => loadRows(file('nested.json', '[["x"]]'), COLUMNS)).toThrow('row 1 must be a JSON object.');
    expect(() => loadRows(file('dup.json', '[{"PAN":"1","pan":"2"}]'), COLUMNS)).toThrow('duplicate column "pan" (matches "PAN").');
    expect(() => loadRows(file('typo.json', '[{"Pan No":"X"}]'), COLUMNS)).toThrow('no field is called "Pan No"');
  });
});
