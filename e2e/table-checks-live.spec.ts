import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type Locator, type Page } from '@playwright/test';
import { transformSync } from 'esbuild';
import { tableHelperLines } from '../src/tables/playwright';
import type { TableCheck, TableSpec } from '../src/tables/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');

/*
 * Table checks in a real browser. For each table shape the same spec is run two ways: through the extension's
 * BHRAMASTRA_EVALUATE_CHECKPOINT path (what the side panel does) and through the exported Playwright helper
 * (`checkTable`, from src/tables/playwright.ts). They must agree, and both must match the expected verdict.
 * This covers what jsdom cannot: the real `innerText` path and Playwright serialising the helper function.
 */

const ROWS = [
  { invoice: 'INV-001', status: 'Paid', amount: '100.00' },
  { invoice: 'INV-002', status: 'Open', amount: '250.00' },
  { invoice: 'INV-003', status: 'Paid', amount: '75.50' },
];

const NATIVE = `<table data-testid="t"><thead><tr><th>Invoice</th><th>Status</th><th>Amount</th></tr></thead><tbody>${ROWS.map(
  (r) => `<tr><td>${r.invoice}</td><td>${r.status}</td><td>$${r.amount}</td></tr>`,
).join('')}</tbody></table>`;

// AG-Grid-like: the Invoice column is pinned left, so its cells sit in their own row elements that share
// `aria-rowindex` with the row in the centre container. Cells carry `col-id`.
const ARIA = `<div role="grid" aria-label="Invoices" aria-rowcount="4" data-testid="t">
<div class="pinned-left">
  <div role="row" aria-rowindex="1"><div role="columnheader" col-id="invoice" aria-colindex="1">Invoice</div></div>
  ${ROWS.map((r, i) => `<div role="row" aria-rowindex="${i + 2}" row-id="${r.invoice}"><div role="gridcell" col-id="invoice" aria-colindex="1">${r.invoice}</div></div>`).join('')}
</div>
<div class="center">
  <div role="row" aria-rowindex="1"><div role="columnheader" col-id="status" aria-colindex="2">Status</div><div role="columnheader" col-id="amount" aria-colindex="3">Amount</div></div>
  ${ROWS.map((r, i) => `<div role="row" aria-rowindex="${i + 2}" row-id="${r.invoice}"><div role="gridcell" col-id="status" aria-colindex="2">${r.status}</div><div role="gridcell" col-id="amount" aria-colindex="3">$${r.amount}</div></div>`).join('')}
</div></div>`;

// A "table" of divs with no roles: a CSS-grid container with a header row and body rows; the spec stores selectors.
const DIVGRID = `<div data-testid="t" class="dg"><style>.dg .r{display:grid;grid-template-columns:1fr 1fr 1fr}</style>
<div class="r h"><span class="c">Invoice</span><span class="c">Status</span><span class="c">Amount</span></div>
${ROWS.map((r) => `<div class="r b"><span class="c">${r.invoice}</span><span class="c">${r.status}</span><span class="c">$${r.amount}</span></div>`).join('')}</div>`;

// 200 invoices, only about six rendered at a time inside a 200px scroll container; aria-rowcount says 201.
const VIRTUAL_TOTAL = 200;
const VIRTUAL = `<div role="grid" aria-label="Many" aria-rowcount="${VIRTUAL_TOTAL + 1}" data-testid="t">
<div role="row" aria-rowindex="1"><div role="columnheader">Invoice</div><div role="columnheader">Status</div></div>
<div id="vp" style="height:200px;overflow:auto;position:relative"><div id="sizer" style="height:${VIRTUAL_TOTAL * 40}px;position:relative"></div></div></div>
<script>
const vp = document.getElementById('vp'), sizer = document.getElementById('sizer');
function render() {
  const first = Math.max(0, Math.floor(vp.scrollTop / 40) - 1);
  sizer.replaceChildren();
  for (let i = first; i < Math.min(${VIRTUAL_TOTAL}, first + 8); i += 1) {
    const row = document.createElement('div');
    row.setAttribute('role', 'row'); row.setAttribute('aria-rowindex', String(i + 2)); row.setAttribute('row-id', 'INV-' + String(i + 1).padStart(3, '0'));
    row.style.cssText = 'position:absolute;left:0;right:0;height:40px;top:' + i * 40 + 'px';
    for (const t of ['INV-' + String(i + 1).padStart(3, '0'), i % 2 ? 'Open' : 'Paid']) {
      const c = document.createElement('div'); c.setAttribute('role', 'gridcell'); c.textContent = t; c.style.display = 'inline-block'; c.style.width = '50%'; row.appendChild(c);
    }
    sizer.appendChild(row);
  }
}
vp.addEventListener('scroll', render); render();
</script>`;

const col = (name: string) => ({ name });
const spec = (source: TableSpec['source'], check: TableCheck, extra: Partial<TableSpec> = {}): TableSpec => ({
  version: 1,
  source,
  columns: [col('Invoice'), col('Status'), col('Amount')],
  scope: 'all',
  check,
  ...extra,
});
const key = (value: string) => ({ by: 'cell' as const, column: col('Invoice'), value });

type Case = [name: string, check: TableCheck, verdict: 'pass' | 'fail'];

const SMALL_CASES: Case[] = [
  ['row count 3', { type: 'rowCount', cmp: 'eq', value: 3 }, 'pass'],
  ['row count 5', { type: 'rowCount', cmp: 'eq', value: 5 }, 'fail'],
  ['row exists', { type: 'row', row: key('INV-001'), present: true }, 'pass'],
  ['row exists but absent', { type: 'row', row: key('INV-009'), present: true }, 'fail'],
  ['row missing', { type: 'row', row: key('INV-009'), present: false }, 'pass'],
  ['row missing but present', { type: 'row', row: key('INV-001'), present: false }, 'fail'],
  ['cell equals', { type: 'cell', row: key('INV-002'), column: col('Status'), match: { op: 'equals', value: 'Open' } }, 'pass'],
  ['cell equals wrong', { type: 'cell', row: key('INV-002'), column: col('Status'), match: { op: 'equals', value: 'Paid' } }, 'fail'],
  ['cell number', { type: 'cell', row: key('INV-003'), column: col('Amount'), match: { op: 'number', cmp: 'eq', value: 75.5 } }, 'pass'],
  ['column every', { type: 'column', column: col('Amount'), quantifier: 'every', match: { op: 'number', cmp: 'gt', value: 0 } }, 'pass'],
  ['column every wrong', { type: 'column', column: col('Status'), quantifier: 'every', match: { op: 'equals', value: 'Paid' } }, 'fail'],
  ['column none', { type: 'column', column: col('Status'), quantifier: 'none', match: { op: 'equals', value: 'Void' } }, 'pass'],
  ['column none wrong', { type: 'column', column: col('Status'), quantifier: 'none', match: { op: 'equals', value: 'Paid' } }, 'fail'],
  ['sorted asc', { type: 'sorted', column: col('Invoice'), direction: 'asc', as: 'text' }, 'pass'],
  ['sorted desc', { type: 'sorted', column: col('Invoice'), direction: 'desc', as: 'text' }, 'fail'],
];

const VIRTUAL_CASES: Case[] = [
  // aria-rowcount (201) minus the header row, though only a few rows are on the page.
  ['row count from aria-rowcount', { type: 'rowCount', cmp: 'eq', value: VIRTUAL_TOTAL }, 'pass'],
  ['row count wrong', { type: 'rowCount', cmp: 'eq', value: 20 }, 'fail'],
  // Needs scrolling to find them.
  ['off-screen row exists', { type: 'row', row: key('INV-150'), present: true }, 'pass'],
  ['off-screen cell equals', { type: 'cell', row: key('INV-150'), column: col('Status'), match: { op: 'equals', value: 'Open' } }, 'pass'],
  ['off-screen cell wrong', { type: 'cell', row: key('INV-150'), column: col('Status'), match: { op: 'equals', value: 'Paid' } }, 'fail'],
  ['row that does not exist', { type: 'row', row: key('INV-999'), present: true }, 'fail'],
];

interface Fixture { name: string; html: string; source: TableSpec['source']; extra?: Partial<TableSpec>; cases: Case[]; columns?: string[] }

const FIXTURES: Fixture[] = [
  { name: 'native table', html: NATIVE, source: 'native', cases: SMALL_CASES },
  { name: 'ARIA grid (pinned column, col-id)', html: ARIA, source: 'aria', cases: SMALL_CASES },
  {
    name: 'div / CSS-grid table',
    html: DIVGRID,
    source: 'structural',
    extra: { layout: { rowSelector: '.r.b', cellSelector: '.c', headerSelector: '.r.h .c' } },
    cases: SMALL_CASES,
  },
  { name: 'virtualised grid', html: VIRTUAL, source: 'aria', extra: { scope: 'rendered', columns: [col('Invoice'), col('Status')] }, cases: VIRTUAL_CASES },
];

/** The exported helper, as a generated spec would contain it, compiled to JavaScript and given Playwright's `expect`. */
function exportedCheckTable(): (table: Locator, spec: object, timeout?: number) => Promise<void> {
  const source = tableHelperLines().join('\n');
  const js = transformSync(source, { loader: 'ts' }).code;
  return new Function('expect', `${js}\nreturn checkTable;`)(expect);
}

test.setTimeout(240_000);

test('table checks: the live evaluation and the exported helper agree on every table shape', async () => {
  const pages = new Map<string, string>(FIXTURES.map((f, i) => [`/${i}`, `<!doctype html><title>${f.name}</title>${f.html}`]));
  const server = http.createServer((req, res) => {
    const html = pages.get(req.url ?? '');
    res.statusCode = html ? 200 : 404;
    res.setHeader('content-type', 'text/html');
    res.end(html ?? '');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const checkTable = exportedCheckTable();
    const page: Page = await context.newPage();

    const evaluateLive = async (tabId: number, table: TableSpec) =>
      sw.evaluate(
        async (a) => {
          // The content script registers its listener shortly after document_idle.
          for (let i = 0; i < 20; i += 1) {
            try {
              return await chrome.tabs.sendMessage(
                a.tabId,
                { type: 'BHRAMASTRA_EVALUATE_CHECKPOINT', kind: 'table', selector: '', steps: [{ kind: 'testId', value: 't' }], table: a.table },
                { frameId: 0 },
              );
            } catch {
              await new Promise((r) => setTimeout(r, 250));
            }
          }
          throw new Error('content script never answered');
        },
        { tabId, table },
      ) as Promise<{ status: 'pass' | 'fail'; actualValue: string }>;

    for (const [index, fixture] of FIXTURES.entries()) {
      await page.goto(`${origin}/${index}`);
      const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]!.id!, `${origin}/${index}`);
      const root = page.getByTestId('t');
      for (const [name, check, verdict] of fixture.cases) {
        const label = `${fixture.name}: ${name}`;
        const table = spec(fixture.source, check, fixture.extra);

        const live = await evaluateLive(tabId, table);
        expect(live.status, `live ${label} (${live.actualValue})`).toBe(verdict);

        let exported: 'pass' | 'fail' = 'pass';
        let exportedMessage = '';
        try {
          // The scroll search shares the check's time limit, so a grid with 200 rows is given room to be walked.
          await checkTable(root, table, /virtual/i.test(fixture.name) ? 6000 : 1500);
        } catch (error) {
          exported = 'fail';
          exportedMessage = (error as Error).message;
        }
        expect(exported, `exported ${label} (${exportedMessage})`).toBe(verdict);

        // The same check with the table found by its columns, not by where it is: a selector that finds nothing, and
        // the page body as the search root, must give the same verdict (not for div tables, which have no role to find).
        if (fixture.source !== 'structural') {
          const byColumns: TableSpec = { ...table, locate: 'columns' };
          const liveByColumns = (await sw.evaluate(
            async (a) => chrome.tabs.sendMessage(a.tabId, { type: 'BHRAMASTRA_EVALUATE_CHECKPOINT', kind: 'table', selector: '#moved-away > div:nth-of-type(9)', table: a.table }, { frameId: 0 }),
            { tabId, table: byColumns },
          )) as { status: 'pass' | 'fail'; actualValue: string };
          expect(liveByColumns.status, `live by columns ${label} (${liveByColumns.actualValue})`).toBe(verdict);
          let exportedByColumns: 'pass' | 'fail' = 'pass';
          try {
            await checkTable(page.locator('body'), byColumns, fixture.name === 'virtualised grid' ? 6000 : 1500);
          } catch {
            exportedByColumns = 'fail';
          }
          expect(exportedByColumns, `exported by columns ${label}`).toBe(verdict);
        }
      }
    }
  } finally {
    await context.close();
    server.close();
  }
});
