import { describe, expect, it } from 'vitest';
import { INVOICES, mount, rt, specFor } from '../../tables/__tests__/fixtures';
import { tableCheckLines, tableHelperLines } from '../../tables/playwright';
import type { TableSpec } from '../../tables/types';
import { buildPlaywrightSpec } from '../exportService';

const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
const plan = (steps: any[], frames: string[] = []): any => ({
  version: 1, selector: '', selectedId: 'c0', frames, documentId: 'd',
  candidates: [{ id: 'c0', steps, matchCount: 1, fragile: false, reason: '' }],
});
const check = specFor({ type: 'cell', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-001' }, column: { name: 'Status' }, match: { op: 'equals', value: 'Paid' } }, {
  columns: [{ name: 'Invoice' }, { name: 'Status' }],
});
const cp = (id: string, createdAt: number, extra: any = {}): any => ({
  id, sessionId: 's', kind: 'table', selector: '#grid', expectedValue: '', actualValue: '', status: 'pass', createdAt, table: check, ...extra,
});
const cpAction = (step: number, c: any): any => ({
  id: `cpa${step}`, sessionId: 's', step, kind: 'checkpoint', label: 'cp', timestamp: c.createdAt, selector: c.selector, durationMs: 0, result: 'Passed',
});
const build = (cps: any[]) => buildPlaywrightSpec(session, cps.map((c, i) => cpAction(i + 1, c)), cps);

describe('table checks in an exported spec', () => {
  it('writes the helper once and imports Locator', () => {
    const out = build([cp('c1', 100), cp('c2', 110)]);
    expect(out.match(/const BHRAMASTRA_TABLE =/g)).toHaveLength(1);
    expect(out.match(/async function checkTable/g)).toHaveLength(1);
    expect(out.match(/await checkTable\(/g)).toHaveLength(2);
    expect(out.split('\n')[0]).toContain('type Locator');
  });

  it('has no helper when there is no table check', () => {
    const out = buildPlaywrightSpec(session, [], []);
    expect(out).not.toContain('BHRAMASTRA_TABLE');
  });

  it('calls checkTable with the root locator and the JSON spec as data', () => {
    const out = build([cp('c1', 100)]);
    expect(out).toContain(`await checkTable(page.locator("#grid"), ${JSON.stringify(check)}, 5000);`);
  });

  it('keeps hostile values as data, never code', () => {
    const evil: TableSpec = { ...check, check: { ...check.check, match: { op: 'equals', value: '"); process.exit(1); //' } } as any };
    const line = tableCheckLines(evil, 'page.locator("#g")', '', 5000).join('\n');
    expect(line).toContain(JSON.stringify(evil));
    expect(line.split('\n')).toHaveLength(1);
  });

  it('uses the checkpoint locator and frame like other kinds', () => {
    const c = cp('c1', 100, { locator: plan([{ kind: 'role', role: 'grid', name: 'Invoices' }], ['iframe#pay']) });
    const out = build([c]);
    expect(out).toContain('await checkTable(page.frameLocator("iframe#pay").getByRole("grid", { name: "Invoices", exact: true }), ');
    const framed = build([cp('c2', 100, { frameSelector: 'iframe#app' })]);
    expect(framed).toContain('await checkTable(page.frameLocator("iframe#app").locator("#grid"), ');
  });

  it('searches the page body for a table that is found by its columns, and does not warn about its path', () => {
    const fragile = { ...plan([{ kind: 'css', value: '#myGrid > div > div:nth-of-type(2)' }]), candidates: [{ id: 'c0', steps: [{ kind: 'css', value: '#myGrid > div > div:nth-of-type(2)' }], matchCount: 1, fragile: true, reason: 'DOM position fallback; review after layout changes' }] };
    const out = build([cp('c1', 100, { locator: fragile, table: { ...check, locate: 'columns' } })]);
    expect(out).toContain('await checkTable(page.locator(\'body\'), ');
    expect(out).toContain('"locate":"columns"');
    expect(out).not.toContain('Positional CSS locator');
    const framed = build([cp('c2', 100, { locator: { ...fragile, frames: ['iframe#app'] }, table: { ...check, locate: 'columns' } })]);
    expect(framed).toContain('await checkTable(page.frameLocator("iframe#app").locator(\'body\'), ');
    // Without the flag the recorded path is used, with its warning.
    expect(build([cp('c3', 100, { locator: fragile })])).toContain('Positional CSS locator');
  });

  it('says when only the rows on the page are seen', () => {
    const partial = build([cp('c1', 100, { table: { ...check, scope: 'rendered' } })]);
    expect(partial).toContain('// Rows on the page only');
    expect(build([cp('c1', 100)])).not.toContain('// Rows on the page only');
  });

  it('throws in the spec for a table check with no valid details', () => {
    const out = build([cp('c1', 100, { table: undefined })]);
    expect(out).toContain('throw new Error(');
    expect(out).not.toContain('await checkTable(page');
  });

  it('throws in the spec for an unknown kind instead of skipping it', () => {
    const out = build([{ ...cp('c1', 100), kind: 'bogus_kind', table: undefined }]);
    expect(out).toContain('throw new Error("Unsupported check: this spec has a checkpoint of kind \\"bogus_kind\\"');
    expect(out).not.toContain('// UNSUPPORTED');
  });
});

describe('the table helper source', () => {
  const source = tableHelperLines().join('\n');
  it('is self-contained: no import, require or __name', () => {
    expect(source).not.toMatch(/\bimport\b|\brequire\b|__name/);
  });
  it('fails with a clear message and keeps polling until pass', () => {
    expect(source).toContain('Table check failed: ');
    expect(source).toContain('expect.poll');
    expect(source).toContain('matched ${found} elements');
  });
  it('gives a table check the step\'s own wait, not the default 5 s', () => {
    const action = (cpId: string): any => ({ ...cpAction(1, cp(cpId, 100)), timeoutSec: 30 });
    const out = buildPlaywrightSpec(session, [action('c1')], [cp('c1', 100)]);
    expect(out).toContain('This step may take up to 30s.');
    expect(out).toMatch(/await checkTable\(.*, 30000\);/);
    expect(out).not.toMatch(/await checkTable\(.*, 5000\);/);
  });

  it('runs the page reader and gives the same result as tableRuntime().runAsync', async () => {
    const line = tableHelperLines().find((l) => l.startsWith('const BHRAMASTRA_TABLE'))!;
    const js = line.replace(/^const BHRAMASTRA_TABLE = /, '').replace('(root: any, arg: any)', '(root, arg)').replace(/;$/, '');
    const generated = new Function(`return ${js}`)() as (root: Element, arg: unknown) => Promise<unknown>;
    for (const c of [
      check.check,
      { type: 'rowCount', cmp: 'eq', value: 99 },
      { type: 'row', row: { by: 'cell', column: { name: 'Invoice' }, value: 'INV-009' }, present: true },
    ] as TableSpec['check'][]) {
      mount(INVOICES);
      const spec = specFor(c);
      expect(await generated(document.getElementById('t') as Element, { spec, budget: 4000 })).toEqual(await rt.runAsync(document.getElementById('t') as Element, spec));
    }
  });
});
