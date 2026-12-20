import { chromium, expect, test } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForPanel } from './panel';

const EXTENSION_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.output/chrome-mv3');

test('after the browser is closed and opened again, a live recording is paused with a notice, and Resume carries on', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><h1>Orders</h1><button type="button">Go</button>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/orders`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhramastra-restart-'));
  const launch = () =>
    chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
  const openPanel = async (context: Awaited<ReturnType<typeof launch>>) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionId = worker.url().split('/')[2] ?? '';
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 360, height: 780 });
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await waitForPanel(panel);
    return panel;
  };

  try {
    const first = await launch();
    const app = await first.newPage();
    await app.goto(url);
    const panel = await openPanel(first);
    await app.bringToFront();
    await panel.getByTestId('environment-select').click();
    await panel.getByTestId('environment-option-staging').click();
    await panel.getByTestId('start-recording-btn').click();
    await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
    await first.close();

    // The browser is opened again on the same profile: the stored recording still says it is live, with dead tabs.
    const second = await launch();
    const panelAgain = await openPanel(second);
    await expect(panelAgain.getByTestId('status-pill')).toHaveText('Paused');
    await expect(panelAgain.getByTestId('paused-notice')).toContainText('Recording stopped when the browser closed');
    const frozen = await panelAgain.getByTestId('live-timer').innerText();
    await panelAgain.waitForTimeout(1500);
    await expect(panelAgain.getByTestId('live-timer')).toHaveText(frozen);

    const page = await second.newPage();
    await page.goto(url);
    await page.bringToFront();
    await panelAgain.getByTestId('resume-btn').click();
    await expect(panelAgain.getByTestId('status-pill')).toHaveText('Recording');
    await expect(panelAgain.getByTestId('paused-notice')).toHaveCount(0);
    await page.click('button');
    await expect(panelAgain.getByText('Click on', { exact: false }).first()).toBeVisible();
    await second.close();
  } finally {
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
