import { chromium, expect, test } from '@playwright/test';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForPanel } from './panel';

const EXTENSION_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.output/chrome-mv3');

test('closing the last recorded tab pauses the recording, and Resume carries on in a reopened page', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><h1>Orders</h1><button type="button">Go</button>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/orders`;
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionId = worker.url().split('/')[2] ?? '';
    const app = await context.newPage();
    await app.goto(url);
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 360, height: 780 });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await waitForPanel(panel);
    await app.bringToFront();

    await panel.getByTestId('environment-select').click();
    await panel.getByTestId('environment-option-staging').click();
    await panel.getByTestId('start-recording-btn').click();
    await expect(panel.getByTestId('status-pill')).toHaveText('Recording');

    await app.close();

    await expect(panel.getByTestId('status-pill')).toHaveText('Paused');
    await expect(panel.getByTestId('paused-notice')).toContainText('The recorded tab was closed');
    const frozen = await panel.getByTestId('live-timer').innerText();
    await panel.waitForTimeout(1500);
    await expect(panel.getByTestId('live-timer')).toHaveText(frozen);

    // Resume with no page open on the recorded site is refused, and says what to do.
    await panel.getByTestId('resume-btn').click();
    await expect(panel.getByTestId('panel-error')).toContainText(/http or https|Open a page on/);
    await expect(panel.getByTestId('status-pill')).toHaveText('Paused');
    await expect(panel.getByTestId('resume-btn')).toBeEnabled();

    // Reopen the page; Resume binds it and recording carries on.
    const again = await context.newPage();
    await again.goto(url);
    await again.bringToFront();
    await panel.getByTestId('resume-btn').click();
    await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
    await expect(panel.getByTestId('paused-notice')).toHaveCount(0);
  } finally {
    await context.close();
    server.close();
  }
});
