import { test, expect, chromium, BrowserContext, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const EXPORT_DIR = path.resolve(__dirname, '../test-results/exported');
const FIXTURE_ORIGIN = 'http://localhost:4173';

async function launchExtensionContext(): Promise<{
  context: BrowserContext;
  extensionId: string;
}> {
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
    ],
  });

  let [serviceWorker] = context.serviceWorkers();
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent('serviceworker');
  }
  const extensionId = serviceWorker.url().split('/')[2];
  return { context, extensionId };
}

async function openPanel(context: BrowserContext, extensionId: string): Promise<Page> {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/panel.html`);
  await expect(panel.getByTestId('qa-panel')).toBeVisible();
  return panel;
}

test.describe('QA-105 through QA-108: Final Acceptance Verification', () => {
  test('Orders -> Pending -> View details: checkpoints, exports (MD, JSON, .spec.ts)', async () => {
    fs.mkdirSync(EXPORT_DIR, { recursive: true });
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders?secret=SYNTHETIC_URL_SECRET`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Orders -> Pending -> View details
      await appPage.click('#spa-pending');
      await appPage.click('.scoped-view');
      await expect(appPage.locator('#modal-data')).toBeVisible();

      // Stop recording -> Review & Export appears
      await panel.getByTestId('btn-stop').click();
      await expect(panel.getByTestId('review-section')).toBeVisible();

      // Export Markdown
      await panel.getByTestId('btn-export-md').click();
      const md = (await panel.getByTestId('export-output').textContent()) ?? '';
      expect(md).toContain('# Journey on /orders');
      expect(md).not.toContain('SYNTHETIC_URL_SECRET');
      fs.writeFileSync(path.join(EXPORT_DIR, 'journey.md'), md, 'utf-8');

      // Export JSON
      await panel.getByTestId('btn-export-json').click();
      const jsonText = (await panel.getByTestId('export-output').textContent()) ?? '';
      expect(jsonText).toContain('"schemaVersion": 1');
      expect(jsonText).not.toContain('SYNTHETIC_URL_SECRET');
      fs.writeFileSync(path.join(EXPORT_DIR, 'journey.json'), jsonText, 'utf-8');

      // Export Playwright .spec.ts
      await panel.getByTestId('btn-export-pw').click();
      const pwText = (await panel.getByTestId('export-output').textContent()) ?? '';
      expect(pwText).toContain("import { test, expect } from '@playwright/test';");
      expect(pwText).toContain('test.step(');
      expect(pwText).not.toContain('SYNTHETIC_URL_SECRET');
      fs.writeFileSync(path.join(EXPORT_DIR, 'journey.spec.ts'), pwText, 'utf-8');
    } finally {
      await context.close();
    }
  });
});
