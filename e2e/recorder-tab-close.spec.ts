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
  // Another origin: the same machine on another port.
  const other = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><h1>Elsewhere</h1>');
  });
  await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', () => resolve()));
  const otherUrl = `http://127.0.0.1:${(other.address() as { port: number }).port}/`;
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

    // Resume with no web page open is refused, and says what to do.
    await panel.getByTestId('resume-btn').click();
    await expect(panel.getByTestId('panel-error')).toContainText('http or https');
    await expect(panel.getByTestId('status-pill')).toHaveText('Paused');
    await expect(panel.getByTestId('resume-btn')).toBeEnabled();

    // Resume while looking at another site is refused too, and names the recorded one.
    const elsewhere = await context.newPage();
    await elsewhere.goto(otherUrl);
    await elsewhere.bringToFront();
    await panel.getByTestId('resume-btn').click();
    await expect(panel.getByTestId('panel-error')).toContainText(new RegExp(`Open a page on ${url.replace(/\/orders$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, then press Resume`));
    await expect(panel.getByTestId('status-pill')).toHaveText('Paused');
    await elsewhere.close();

    // Reopen the page; Resume binds it and recording carries on.
    const again = await context.newPage();
    await again.goto(url);
    await again.bringToFront();
    await panel.getByTestId('resume-btn').click();
    await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
    await expect(panel.getByTestId('paused-notice')).toHaveCount(0);

    // The reopened page is recorded: a click there becomes a step.
    await again.click('button');
    await expect(panel.getByText('Click on', { exact: false }).first()).toBeVisible();
  } finally {
    await context.close();
    server.close();
    other.close();
  }
});
