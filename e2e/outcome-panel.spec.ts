import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

// Drives the real side-panel UI (Start, Stop, Review) against a real recorded page, so the panel's own
// flushPageOutcomes runs, not a copy of it.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');

async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { port, close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}

const html = (res: http.ServerResponse, body: string) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(body);
};

async function setup() {
  // The iframe lives on another origin (localhost vs 127.0.0.1) and answers 1.2s after the click.
  const frameSite = await listen((_req, res) =>
    html(res, `<button id="save" onclick="setTimeout(()=>{const a=document.createElement('div');a.setAttribute('role','alert');a.textContent='Saved';document.body.append(a)},1200)">Save</button>`));
  const appSite = await listen((req, res) => {
    if (req.url === '/slow') {
      // Nothing happens on the page for 7s: no spinner, no DOM change, just a pending request.
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }, 7000);
      return;
    }
    html(res, `<h1>app</h1>
      <iframe id="f" src="http://localhost:${frameSite.port}/"></iframe>
      <button id="load" onclick="fetch('/slow').then(()=>{const a=document.createElement('div');a.setAttribute('role','alert');a.textContent='Report ready';document.body.append(a)})">Load report</button>`);
  });
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  const extensionId = sw.url().split('/')[2] ?? '';
  const app = await context.newPage();
  await app.goto(`http://127.0.0.1:${appSite.port}/`);
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 420, height: 780 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(panel.getByTestId('bhramastra-panel')).toBeVisible();
  await panel.getByTestId('environment-select').click();
  await panel.getByTestId('environment-option-staging').click();
  await panel.getByTestId('start-recording-btn').click();
  await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
  await app.bringToFront();
  await app.waitForTimeout(500); // let the content scripts pick up the recording
  const close = async () => {
    await context.close();
    await appSite.close();
    await frameSite.close();
  };
  return { app, panel, close };
}

async function stopAndReview(panel: Page) {
  await panel.bringToFront();
  await panel.getByTestId('stop-btn').click();
  await expect(panel.getByTestId('tc-status')).toHaveText(/Draft/, { timeout: 15_000 });
}

test('pressing Stop right after a click in a cross-origin iframe still keeps its outcome', async () => {
  const { app, panel, close } = await setup();
  try {
    await app.frameLocator('#f').locator('#save').click();
    await app.waitForTimeout(1300); // message is on screen; the quiet window has not closed yet
    await stopAndReview(panel); // real Stop: the panel flushes every frame before saving
    await expect(panel.getByTestId('tc-steps')).toContainText('Message "Saved" is shown');
    await expect(panel.getByTestId('tc-steps')).toContainText('As recorded');
  } finally {
    await close();
  }
});

test('a response that takes 7s with a silent page is still attached to the click', async () => {
  const { app, panel, close } = await setup();
  try {
    await app.locator('#load').click();
    await app.waitForTimeout(8500); // well past the old 5s cap
    await stopAndReview(panel);
    await expect(panel.getByTestId('tc-steps')).toContainText('Message "Report ready" is shown');
  } finally {
    await close();
  }
});
