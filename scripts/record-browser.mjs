#!/usr/bin/env node
/**
 * Opens a fresh Chromium with the Bhramastra recorder already loaded, so nothing has to be installed or reloaded
 * in your own Chrome (recent Chrome ignores --load-extension anyway).
 *
 *   pnpm record:browser [start-url]
 *
 * - always a new empty profile, deleted when the window closes;
 * - a normal visible window (headless has no side panel and looks more like a bot to sites);
 * - no automation switches: --enable-automation and --no-sandbox are not passed.
 * Tab 1 is the page to record, tab 2 is the recorder panel; recording picks the page tab by itself.
 */
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extension = join(root, 'dist');
if (!existsSync(join(extension, 'manifest.json'))) {
  console.error('dist/ is missing. Run `pnpm build` first.');
  process.exit(1);
}
const startUrl = process.argv[2] ?? 'https://www.google.com/';
const profile = mkdtempSync(join(tmpdir(), 'bhramastra-record-'));
const cleanup = () => rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });

const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  viewport: null,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-automation'],
  args: [
    `--disable-extensions-except=${extension}`,
    `--load-extension=${extension}`,
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check',
  ],
});
let [worker] = context.serviceWorkers();
if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
const extensionId = new URL(worker.url()).host;

const [first] = context.pages();
const appPage = first ?? (await context.newPage());
await appPage.goto(startUrl).catch(() => {});
const panel = await context.newPage();
await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
await appPage.bringToFront();
console.log(`Recorder ready. Page tab: ${startUrl}. Panel tab: sidepanel.html. Close the window to finish.`);

context.on('close', () => {
  cleanup();
  process.exit(0);
});
process.on('SIGINT', () => context.close().finally(() => process.exit(0)));
