import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { buildPdf } from '../src/pdf/__tests__/fixtures';

/**
 * The real recording flow with the built extension (`pnpm build`) on a page that has a pdf.js style viewer (a
 * toolbar, a form field the PDF draws, a canvas): its controls record as ordinary steps, and a PDF check is added
 * from the panel with the downloaded file chosen, passes and fails as it should, and appears once in the exported spec.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const PDF = Buffer.from(buildPdf([['Invoice INV-0042', 'Total due $15.00'], ['Thank you']]));

const PAGE = `<!doctype html><title>Reports</title>
<h1>Reports</h1>
<div id="viewer">
  <div class="toolbar">
    <button type="button" id="next" title="Next Page">Next</button>
    <input type="number" id="pageNumber" aria-label="Page" value="1">
    <a id="download" href="/export" download>Download</a>
  </div>
  <div class="page"><canvas width="200" height="100"></canvas>
    <section class="annotationLayer"><input type="text" id="pdfjs_internal_id_13R" aria-label="Customer name"></section>
  </div>
</div>`;

async function launch(): Promise<{ context: BrowserContext; extensionId: string }> {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  return { context, extensionId: sw.url().split('/')[2] ?? '' };
}

async function openPanel(context: BrowserContext, extensionId: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 420, height: 900 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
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

test.setTimeout(180_000);

test('record: a pdf.js style viewer records as a page, and a PDF check is added from a chosen file', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/export') {
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="march-invoice.pdf"' });
      res.end(PDF);
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(PAGE);
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/reports`;
  const { context, extensionId } = await launch();
  try {
    const app: Page = await context.newPage();
    await app.goto(url);
    const panel = await openPanel(context, extensionId);
    await panel.getByTestId('environment-select').click();
    await panel.getByTestId('environment-option-staging').click();
    await panel.getByTestId('start-recording-btn').click();
    await expect(panel.getByTestId('status-pill')).toHaveText('Recording');

    // The viewer's toolbar and the form field the PDF draws are ordinary page controls.
    await app.bringToFront();
    await app.locator('#next').click();
    await app.locator('#pdfjs_internal_id_13R').fill('Asha');
    await app.locator('#pdfjs_internal_id_13R').press('Tab');
    await panel.bringToFront();
    await expect(panel.getByTestId('action-row-1')).toContainText('Next', { timeout: 5000 });
    await expect(panel.getByTestId('action-row-2')).toContainText('Customer name', { timeout: 5000 });
    await expect(panel.getByText('PDF viewer cannot be recorded')).toHaveCount(0);

    // Download the PDF, then check it from the file the tester chooses.
    const downloaded = app.waitForEvent('download');
    await app.locator('#download').click();
    await downloaded;
    await panel.bringToFront();
    await panel.getByTestId('toggle-add-checkpoint').click();
    await panel.getByTestId('cp-mode-pdf').click();
    await panel.getByTestId('cp-pdf-from').selectOption('download');
    await panel.getByTestId('cp-pdf-value').fill('Total due');
    await expect(panel.getByTestId('submit-checkpoint-btn')).toBeDisabled();
    await panel.getByTestId('cp-pdf-file').setInputFiles({ name: 'march-invoice.pdf', mimeType: 'application/pdf', buffer: PDF });
    await panel.getByTestId('submit-checkpoint-btn').click();
    await expect(panel.getByTestId('checkpoints-list')).toContainText('Pass', { timeout: 30_000 });

    // A check that must fail.
    await panel.getByTestId('toggle-add-checkpoint').click();
    await panel.getByTestId('cp-mode-pdf').click();
    await panel.getByTestId('cp-pdf-from').selectOption('download');
    await panel.getByTestId('cp-pdf-value').fill('Refund');
    await panel.getByTestId('cp-pdf-file').setInputFiles({ name: 'march-invoice.pdf', mimeType: 'application/pdf', buffer: PDF });
    await panel.getByTestId('submit-checkpoint-btn').click();
    await expect(panel.getByTestId('checkpoints-list')).toContainText('Fail', { timeout: 30_000 });

    // Export: one helper, one call per PDF check, the check as data, and the dependency named.
    await panel.getByTestId('tab-export').click();
    await panel.getByTestId('export-functional-toggle').click();
    const spec = panel.getByTestId('export-preview').filter({ hasText: '.spec.ts' });
    await expect(spec).toContainText('async function checkPdf(');
    const preview = (await spec.innerText()).replace(/\s+/g, ' ');
    expect(preview.match(/await checkPdf\(pdfs, /g)).toHaveLength(2);
    expect(preview).toContain('"value":"Total due"');
    expect(preview).toContain('npm i -D pdfjs-dist@');
    await panel.screenshot({ path: 'test-results/pdf-viewer-recording.png' });
  } finally {
    await context.close();
    server.close();
  }
});
