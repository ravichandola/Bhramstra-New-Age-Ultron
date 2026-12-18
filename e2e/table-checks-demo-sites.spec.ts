import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { buildSync } from 'esbuild';

/**
 * Table checks on the public demo pages of the grid libraries the feature is written for. These pages are not ours:
 * they need the network and may change their markup, so the test is off unless asked for:
 *
 *   BHRAMASTRA_DEMO_SITES=1 pnpm exec playwright test e2e/table-checks-demo-sites.spec.ts
 *
 * For each page it picks a cell the way the side panel does (`findTableRoot`, `pickedTableFor`, `specFromPicked`),
 * then runs checks that must pass and checks that must fail through the same reader the exports use.
 * A failure here means the library changed, or the reader cannot read it: look at the page before changing the test.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = (file: string) => path.resolve(__dirname, '../src/tables', file).replace(/\\/g, '/');
const bundle = buildSync({
  stdin: {
    contents: `
      import { findTableRoot, pickedTableFor } from '${src('detect.ts')}';
      import { specFromPicked } from '${src('fromPicked.ts')}';
      import { tableRuntime } from '${src('runtime.ts')}';
      (window as any).__bt = { findTableRoot, pickedTableFor, specFromPicked, tableRuntime };`,
    resolveDir: __dirname,
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  target: 'chrome120',
}).outputFiles[0]!.text;

interface Site {
  name: string;
  url: string;
  cell: string;
  /** The column names the reader must find, in order (an empty name is a column with no header text). */
  columns: string[];
  /** A check that holds on the first row, by position, as `[column, text]`. */
  firstRow: [string, string];
  rows?: number;
}

const SITES: Site[] = [
  { name: 'AG Grid', url: 'https://www.ag-grid.com/example/', cell: '.ag-cell', columns: ['Row Number', '', 'Name'], firstRow: ['Row Number', '1'], rows: 1000 },
  { name: 'MUI Data Grid', url: 'https://mui.com/x/react-data-grid/', cell: '.MuiDataGrid-cell', columns: ['', 'ID', 'First name', 'Last name'], firstRow: ['First name', 'Jon'] },
  { name: 'Angular Material', url: 'https://material.angular.dev/components/table/examples', cell: 'td.mat-mdc-cell', columns: ['No.', 'Name', 'Weight', 'Symbol'], firstRow: ['Name', 'Hydrogen'], rows: 10 },
  { name: 'Ant Design', url: 'https://ant.design/components/table', cell: '.ant-table-tbody .ant-table-cell', columns: ['Name', 'Age', 'Address'], firstRow: ['Name', 'John Brown'] },
];

test.use({ bypassCSP: true, headless: true });
test.skip(!process.env.BHRAMASTRA_DEMO_SITES, 'Needs the network; set BHRAMASTRA_DEMO_SITES=1 to run.');

async function open(page: Page, site: Site) {
  await page.goto(site.url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(site.cell, { timeout: 30_000 });
  await page.waitForTimeout(2000);
  await page.addScriptTag({ content: bundle });
}

for (const site of SITES) {
  test(`table checks read ${site.name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, site);
    const result = await page.evaluate(async ({ cell, firstRow, rows }) => {
      const bt = (window as any).__bt;
      const el = Array.from(document.querySelectorAll(cell)).find((c) => (c.textContent || '').trim()) as Element;
      const found = bt.findTableRoot(el);
      if (!found) return { error: 'no table found at the cell' };
      const spec = bt.specFromPicked(bt.pickedTableFor(found.root, el, found.source, { layout: found.layout }));
      const rt = bt.tableRuntime();
      const model = rt.readTable(found.root, spec);
      const column = (name: string) => model.columns.find((c: { name: string }) => c.name === name);
      const ref = (name: string) => { const c = column(name); return { name, ...(c?.key ? { key: c.key } : {}) }; };
      // A table the page gives no test id or label is found by its columns: search the whole page, as an export does.
      const searchRoot = spec.locate === 'columns' ? document.body : found.root;
      const run = async (check: unknown, extra = {}) => (await rt.runAsync(searchRoot, { ...spec, ...extra, check })).status as string;
      const key = firstRow[0];
      return {
        locate: spec.locate ?? null,
        names: model.columns.map((c: { name: string }) => c.name),
        headerless: model.headerless,
        rowCountPass: await run({ type: 'rowCount', cmp: 'gte', value: 1 }),
        rowCountExact: rows ? await run({ type: 'rowCount', cmp: 'eq', value: rows }) : 'skipped',
        rowCountWrong: await run({ type: 'rowCount', cmp: 'eq', value: 999999 }),
        cellPass: await run({ type: 'cell', row: { by: 'index', value: 1 }, column: ref(key), match: { op: 'equals', value: firstRow[1] } }, { fragile: true }),
        cellWrong: await run({ type: 'cell', row: { by: 'index', value: 1 }, column: ref(key), match: { op: 'equals', value: 'zzz-not-there' } }, { fragile: true }),
        rowPresent: await run({ type: 'row', row: { by: 'cell', column: ref(key), value: firstRow[1] }, present: true }),
        rowAbsent: await run({ type: 'row', row: { by: 'cell', column: ref(key), value: 'zzz-no-such-row' }, present: false }),
        rowAbsentButThere: await run({ type: 'row', row: { by: 'cell', column: ref(key), value: firstRow[1] }, present: false }),
      };
    }, { cell: site.cell, firstRow: site.firstRow, rows: site.rows });

    expect(result).not.toHaveProperty('error');
    const r = result as Record<string, unknown>;
    expect((r.names as string[]).slice(0, site.columns.length)).toEqual(site.columns);
    expect(r.headerless).toBe(false);
    // None of these demo tables has a test id, an id or a label, so each is found by its columns.
    expect(r.locate).toBe('columns');
    expect(r.rowCountPass).toBe('pass');
    if (site.rows) expect(r.rowCountExact).toBe('pass');
    expect(r.rowCountWrong).toBe('fail');
    expect(r.cellPass).toBe('pass');
    expect(r.cellWrong).toBe('fail');
    expect(r.rowPresent).toBe('pass');
    expect(r.rowAbsent).toBe('pass');
    expect(r.rowAbsentButThere).toBe('fail');
  });
}

test('AG Grid: a row far below the first screen is found by scrolling, and the scroll is put back', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, SITES[0]!);
  const out = await page.evaluate(async () => {
    const bt = (window as any).__bt;
    const el = document.querySelector('.ag-cell') as Element;
    const found = bt.findTableRoot(el);
    const spec = bt.specFromPicked(bt.pickedTableFor(found.root, el, found.source, {}));
    const rt = bt.tableRuntime();
    const scroller = Array.from(document.querySelectorAll('div')).filter((e) => e.scrollHeight > e.clientHeight + 500).sort((a, b) => b.scrollHeight - a.scrollHeight)[0] as HTMLElement;
    const nameCol = { name: 'Name', key: 'name' };
    scroller.scrollTop = scroller.scrollHeight;
    await new Promise((r) => setTimeout(r, 600));
    const model = rt.readTable(found.root, spec);
    const nameIdx = model.columns.findIndex((c: { name: string }) => c.name === 'Name');
    const last = model.rows[model.rows.length - 1];
    const [deepName, deepNumber] = [last.cells[nameIdx], last.cells[0]];
    scroller.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 600));
    const row = { by: 'cell', column: nameCol, value: deepName };
    const found1 = await rt.runAsync(found.root, { ...spec, check: { type: 'row', row, present: true } });
    await new Promise((r) => setTimeout(r, 600));
    const topAfter = scroller.scrollTop;
    const cell = await rt.runAsync(found.root, { ...spec, check: { type: 'cell', row, column: { name: 'Row Number', key: 'ag-Grid-RowNumbersColumn' }, match: { op: 'equals', value: deepNumber } } });
    return { deepNumber, found: found1.status, topAfter, cell: cell.status };
  });
  expect(Number(out.deepNumber)).toBeGreaterThan(100);
  expect(out.found).toBe('pass');
  expect(out.topAfter).toBe(0);
  expect(out.cell).toBe('pass');
});
