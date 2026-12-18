import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * The real recording flow with the built extension (`pnpm build`): start a recording from the side panel, act
 * on the page, pick a table with the picker, edit the check in the panel form, save it as a checkpoint, and read the
 * check in the exported Playwright spec. The panel runs in its own tab beside the app tab.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');

const PAGE = `<!doctype html><title>Orders</title>
<h1>Orders</h1>
<button type="button" data-testid="refresh">Refresh</button>
<table><thead><tr><th>Invoice</th><th>Customer</th><th>Status</th><th>Amount</th></tr></thead>
<tbody>
<tr data-row-id="r1"><td>INV-001</td><td>Acme</td><td>Paid</td><td>$1,200.50</td></tr>
<tr data-row-id="r2"><td>INV-002</td><td>Globex</td><td>Open</td><td>$310.00</td></tr>
<tr data-row-id="r3"><td>INV-003</td><td>Initech</td><td>Paid</td><td>$87.25</td></tr>
</tbody></table>`;

async function launch(): Promise<{ context: BrowserContext; extensionId: string }> {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  return { context, extensionId: sw.url().split('/')[2] ?? '' };
}

test.setTimeout(180_000);

async function openPanel(context: BrowserContext, extensionId: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 420, height: 900 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  // A build with a backend asks to sign in first (after an intro that can be skipped); the checks need no account.
  const ready = panel.getByTestId('bhramastra-panel');
  const login = panel.getByTestId('login-screen');
  await ready.or(login).first().waitFor({ timeout: 15_000 });
  if (await login.isVisible()) {
    const skip = panel.getByTestId('login-skip');
    if (await skip.isVisible().catch(() => false)) await skip.click().catch(() => {});
    await panel.getByRole('button', { name: 'Continue without account' }).click({ timeout: 20_000 });
  }
  await expect(panel.getByTestId('bhramastra-panel')).toBeVisible();
  return panel;
}

test('record: pick a table in the page, check it from the panel, and find the check in the exported spec', async () => {
  const server = http.createServer((_q, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/orders`;
  const { context, extensionId } = await launch();
  try {
    const app: Page = await context.newPage();
    await app.goto(url);
    const panel = await openPanel(context, extensionId);

    await panel.getByTestId('environment-select').click();
    await panel.getByTestId('environment-option-staging').click();
    await panel.getByTestId('start-recording-btn').click();
    await expect(panel.getByTestId('status-pill')).toHaveText('Recording');

    // One ordinary step first, so the recording is a real one.
    await app.bringToFront();
    await app.getByTestId('refresh').click();
    await panel.bringToFront();
    await expect(panel.getByTestId('action-row-1')).toContainText('Refresh', { timeout: 5000 });

    // Table mode: pick the table by clicking a cell in the page.
    await panel.getByTestId('toggle-add-checkpoint').click();
    await panel.getByTestId('cp-mode-table').click();
    await panel.getByTestId('pick-table-btn').click();
    await app.bringToFront();
    await app.locator('tr[data-row-id="r2"] td').nth(2).click();
    await panel.bringToFront();
    await expect(panel.getByTestId('cp-table-selector')).not.toHaveText('No table picked');
    await expect(panel.getByTestId('cp-table-form')).toBeVisible();
    // The picker pre-fills the check from the clicked cell: this row (found by its Invoice) and its Status cell.
    await expect(panel.getByTestId('cp-table-type')).toHaveValue('cell');
    await expect(panel.getByTestId('cp-table-row-value')).toHaveValue('INV-002');
    await expect(panel.getByTestId('cp-table-match-text')).toHaveValue('Open');
    await panel.getByTestId('submit-checkpoint-btn').click();
    await expect(panel.getByTestId('checkpoints-list')).toContainText('Pass');

    // A second check that must fail: the same row, a different expected status.
    await panel.getByTestId('toggle-add-checkpoint').click();
    await panel.getByTestId('cp-mode-table').click();
    await panel.getByTestId('pick-table-btn').click();
    await app.bringToFront();
    await app.locator('tr[data-row-id="r1"] td').nth(2).click();
    await panel.bringToFront();
    await expect(panel.getByTestId('cp-table-row-value')).toHaveValue('INV-001');
    await panel.getByTestId('cp-table-match-text').fill('Overdue');
    await panel.getByTestId('submit-checkpoint-btn').click();
    await expect(panel.getByTestId('checkpoints-list')).toContainText('Fail');

    // A row count, picked by clicking the table's header cell (no row), then saved as it is.
    await panel.getByTestId('toggle-add-checkpoint').click();
    await panel.getByTestId('cp-mode-table').click();
    await panel.getByTestId('pick-table-btn').click();
    await app.bringToFront();
    await app.locator('th', { hasText: 'Customer' }).click();
    await panel.bringToFront();
    await expect(panel.getByTestId('cp-table-type')).toHaveValue('rowCount');
    await panel.getByTestId('submit-checkpoint-btn').click();
    await expect(panel.getByTestId('checkpoints-list').getByText('Pass')).toHaveCount(2);

    // Export: the Playwright spec holds the helper once and one check call per table check, with the check as data.
    await panel.getByTestId('tab-export').click();
    await panel.getByTestId('export-functional-toggle').click();
    const spec = panel.getByTestId('export-preview').filter({ hasText: '.spec.ts' });
    await expect(spec).toContainText('async function checkTable(');
    const preview = (await spec.innerText()).replace(/\s+/g, ' ');
    expect(preview.match(/await checkTable\(/g)).toHaveLength(3);
    expect(preview).toContain('"value":"INV-002"');
    expect(preview).toContain('"value":"Overdue"');
    expect(preview).toContain('"type":"rowCount"');
    // The table has no test id, id or label, so it is found by its columns, not by a path through the page.
    expect(preview).toContain('"locate":"columns"');
    expect(preview.match(/await checkTable\(page\.locator\('body'\), /g)).toHaveLength(3);
    expect(preview).not.toContain('Positional CSS locator');

    // Stop: the recording becomes a drafted test case whose steps are the table checks, with their outcomes.
    await panel.getByTestId('tab-overview').click();
    await panel.getByTestId('stop-btn').click();
    await expect(panel.getByText('Verify table check')).toHaveCount(3);
    await expect(panel.getByText('In the row where Invoice = "INV-002", Status equals "Open"')).toBeVisible();
    await expect(panel.getByText('In the row where Invoice = "INV-001", Status equals "Overdue"')).toBeVisible();
    await expect(panel.getByText('Failed', { exact: true })).toBeVisible();
    await expect(panel.getByText('Checked', { exact: true })).toHaveCount(2);
  } finally {
    await context.close();
    server.close();
  }
});

/** The same flow on the public demo pages: needs the network, so it only runs when asked (see table-checks-demo-sites). */
const DEMOS = [
  { name: 'AG Grid', url: 'https://www.ag-grid.com/example/', ready: '.ag-cell', click: '.ag-row[row-index="1"] .ag-cell[col-id="name"]', rowKey: /^(?!\s*$).+/ },
  { name: 'Ant Design', url: 'https://ant.design/components/table', ready: '.ant-table-tbody .ant-table-cell', click: '.ant-table-tbody tr:nth-child(2) td:nth-child(1)', rowKey: /^(?!\s*$).+/ },
];
for (const demo of DEMOS) {
  test(`record: pick a table on the ${demo.name} demo page`, async () => {
    test.skip(!process.env.BHRAMASTRA_DEMO_SITES, 'Needs the network; set BHRAMASTRA_DEMO_SITES=1 to run.');
    const { context, extensionId } = await launch();
    try {
      const app = await context.newPage();
      await app.goto(demo.url, { waitUntil: 'domcontentloaded' });
      await app.waitForSelector(demo.ready, { timeout: 30_000 });
      const panel = await openPanel(context, extensionId);
      await panel.getByTestId('environment-select').click();
      await panel.getByTestId('environment-option-staging').click();
      await panel.getByTestId('start-recording-btn').click();
      await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
      await panel.getByTestId('toggle-add-checkpoint').click();
      await panel.getByTestId('cp-mode-table').click();
      await panel.getByTestId('pick-table-btn').click();
      await app.bringToFront();
      await app.locator(demo.click).first().click();
      await panel.bringToFront();
      await expect(panel.getByTestId('cp-table-selector')).not.toHaveText('No table picked', { timeout: 15_000 });
      await expect(panel.getByTestId('cp-table-form')).toBeVisible();
      await expect(panel.getByTestId('cp-table-type')).toHaveValue('cell');
      await expect(panel.getByTestId('cp-table-row-value')).toHaveValue(demo.rowKey);
      await panel.screenshot({ path: `test-results/table-record-${demo.name.replace(/\W+/g, '-')}.png` });
      await panel.getByTestId('submit-checkpoint-btn').click();
      await expect(panel.getByTestId('checkpoints-list')).toContainText('Pass', { timeout: 15_000 });
    } finally {
      await context.close();
    }
  });
}
