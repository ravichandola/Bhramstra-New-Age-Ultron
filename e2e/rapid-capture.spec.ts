import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import { waitForPanel } from './panel';

// A fast agent clicks like a script: many untrusted clicks back to back, on a page that is also busy on the network.
// Every one of them must reach the Review draft. Events used to be lost when the panel emptied the shared queue
// at the same moment the background added to it.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const COUNT = 25;

test('a burst of scripted clicks on a busy page is all recorded', async () => {
  test.setTimeout(90_000);
  const buttons = Array.from({ length: COUNT }, (_, i) => `<button id="b${i}">Item ${i + 1}</button>`).join('');
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/ping')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}'); }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<h1>busy</h1>${buttons}<script>setInterval(()=>fetch('/ping?'+Math.random()),20)</script>`);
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
    const extensionId = sw.url().split('/')[2] ?? '';
    const app = await context.newPage();
    await app.goto(`${origin}/`);
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 900 });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await waitForPanel(panel);
    await panel.getByTestId('environment-select').click();
    await panel.getByTestId('environment-option-staging').click();
    await panel.getByTestId('start-recording-btn').click();
    await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
    await app.bringToFront();
    await app.waitForTimeout(600);

    // Same mechanism as the agent: element.click() from a script, no pause between them.
    await app.evaluate(() => document.querySelectorAll('button').forEach((b) => (b as HTMLButtonElement).click()));
    await app.waitForTimeout(2500);

    await panel.bringToFront();
    await panel.getByTestId('stop-btn').click();
    await expect(panel.getByTestId('tc-status')).toHaveText(/Draft/, { timeout: 20_000 });
    await expect(panel.getByTestId('tc-steps').locator('li')).toHaveCount(COUNT);
  } finally {
    await context.close();
    server.close();
  }
});
