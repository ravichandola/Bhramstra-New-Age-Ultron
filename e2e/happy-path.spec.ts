import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../.output/chrome-mv3');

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
  const extensionId = serviceWorker.url().split('/')[2] ?? '';
  return { context, extensionId };
}

async function startTestAppServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
      <html>
        <body>
          <h1 data-testid="report-title">Monthly Orders Summary</h1>
          <button type="button" data-testid="sign-in-btn">Sign in button</button>
          <a href="/checkout" data-testid="proceed-checkout">Go to checkout</a>
        </body>
      </html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}/orders`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function openSidePanel(
  context: BrowserContext,
  extensionId: string,
  width: number
): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width, height: 780 });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await expect(page.getByTestId('bhramastra-panel')).toBeVisible();
  return page;
}

async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth;
  });
  expect(overflow).toBe(false);
}

test.describe('Bhramastra Chrome Side Panel Happy Path', () => {
  test('Idle -> Recording -> Pause/Resume -> Reopen -> Actions/Metrics/Export -> Stop and 4 themes at 360px & 420px', async () => {
    const testApp = await startTestAppServer();
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(testApp.url);
      const panel = await openSidePanel(context, extensionId, 360);

      // 1. Verify all 4 themes at 360px width (no horizontal overflow + correct tokens + logo variants)
      const themeBtn = panel.getByTestId('theme-toggle');
      const brandLogo = panel.getByTestId('brand-logo');
      const verifyToolNavigation = async () => {
        const record = panel.getByTestId('tab-record');
        const overview = panel.getByTestId('tab-overview');
        await expect(record).toHaveAttribute('aria-selected', 'true');
        await expect(overview).toHaveAttribute('aria-selected', 'true');
        await expect.poll(() => record.evaluate((button) => {
          const current = getComputedStyle(button).backgroundColor;
          const accent = document.createElement('span');
          accent.style.backgroundColor = 'var(--accent)';
          document.body.appendChild(accent);
          const expected = getComputedStyle(accent).backgroundColor;
          accent.remove();
          return current === expected;
        })).toBe(true);
        await expect(overview).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await panel.getByTestId('tab-scan').click();
        await expect(panel.getByRole('tablist', { name: 'Recording views' })).toHaveCount(0);
        await assertNoHorizontalOverflow(panel);
        await panel.getByTestId('tab-metrics').click();
        await expect(panel.getByRole('tablist', { name: 'Recording views' })).toHaveCount(0);
        await assertNoHorizontalOverflow(panel);
        await panel.getByTestId('tab-export').click();
        await expect(panel.getByRole('tablist', { name: 'Recording views' })).toHaveCount(0);
        await assertNoHorizontalOverflow(panel);
        await record.click();
        await expect(overview).toBeVisible();
        await assertNoHorizontalOverflow(panel);
      };
      await expect(themeBtn).toHaveText('Dark');
      await expect(panel.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(brandLogo).toHaveAttribute('data-logo-variant', 'amber');
      await assertNoHorizontalOverflow(panel);
      await verifyToolNavigation();

      await themeBtn.click();
      await expect(themeBtn).toHaveText('Light');
      await expect(panel.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(brandLogo).toHaveAttribute('data-logo-variant', 'cobalt');
      await assertNoHorizontalOverflow(panel);
      await verifyToolNavigation();

      await themeBtn.click();
      await expect(themeBtn).toHaveText('Reading');
      await expect(panel.locator('html')).toHaveAttribute('data-theme', 'reading');
      await expect(brandLogo).toHaveAttribute('data-logo-variant', 'cobalt');
      const readingStyles = await panel.evaluate(() => {
        const cs = getComputedStyle(document.body);
        return { fontSize: cs.fontSize, fontFamily: cs.fontFamily };
      });
      expect(readingStyles.fontSize).toBe('16px');
      expect(readingStyles.fontFamily.toLowerCase()).toContain('source serif 4');
      await assertNoHorizontalOverflow(panel);
      await verifyToolNavigation();

      await themeBtn.click();
      await expect(themeBtn).toHaveText('Matrix mode');
      await expect(panel.locator('html')).toHaveAttribute('data-theme', 'matrix');
      await expect(brandLogo).toHaveAttribute('data-logo-variant', 'amber');
      const matrixStyles = await panel.evaluate(() => {
        const cs = getComputedStyle(document.body);
        return { fontSize: cs.fontSize, fontFamily: cs.fontFamily };
      });
      expect(matrixStyles.fontSize).toBe('13px');
      expect(matrixStyles.fontFamily.toLowerCase()).toContain('jetbrains mono');
      await assertNoHorizontalOverflow(panel);
      await verifyToolNavigation();

      await themeBtn.click();
      await expect(themeBtn).toHaveText('Dark');
      await expect(panel.locator('html')).toHaveAttribute('data-theme', 'dark');

      // 2. Idle state: Start disabled until environment selected
      await expect(panel.getByTestId('status-pill')).toHaveText('Idle');
      await expect(panel.getByTestId('start-recording-btn')).toBeDisabled();
      await expect(panel.getByTestId('detail-duration')).toHaveText('00:00');

      // Select environment "Staging"
      await panel.getByTestId('environment-select').click();
      await panel.getByTestId('environment-option-staging').click();
      await expect(panel.getByTestId('detail-origin')).toHaveText('staging.example.com');
      await expect(panel.getByTestId('detail-entry-route')).toHaveText('/orders');
      await expect(panel.getByTestId('start-recording-btn')).toBeEnabled();

      // 3. Start recording -> live timer & real user interactions only (no fake auto-actions)
      await panel.getByTestId('start-recording-btn').click();
      await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
      await expect(panel.getByTestId('live-timer')).toBeVisible();
      await expect(panel.getByTestId('timeline-empty')).toBeVisible();

      // Perform a real click on the bound webpage tab
      await appPage.bringToFront();
      await appPage.getByTestId('sign-in-btn').click();
      await panel.bringToFront();

      await expect(panel.getByText('Click on "Sign in button" button')).toBeVisible({ timeout: 5000 });
      await panel.waitForTimeout(1200);
      const timerBeforePause = await panel.getByTestId('live-timer').textContent();
      expect(timerBeforePause).not.toBe('00:00');

      // Add a checkpoint (pick element from live page and evaluate)
      await panel.getByTestId('toggle-add-checkpoint').click();
      await panel.getByTestId('pick-element-btn').click();
      await appPage.bringToFront();
      await appPage.getByTestId('report-title').click();
      await panel.bringToFront();
      await expect(panel.getByTestId('cp-expected-input')).toHaveValue(
        'Monthly Orders Summary'
      );
      await panel.getByTestId('submit-checkpoint-btn').click();
      await expect(panel.getByTestId('checkpoints-list')).toContainText('Pass');

      // 4. Pause & Resume
      await panel.getByTestId('pause-btn').click();
      await expect(panel.getByTestId('status-pill')).toHaveText('Paused');
      const frozenTime = await panel.getByTestId('live-timer').textContent();
      await panel.waitForTimeout(1200);
      await expect(panel.getByTestId('live-timer')).toHaveText(frozenTime ?? '');

      await panel.getByTestId('resume-btn').click();
      await expect(panel.getByTestId('status-pill')).toHaveText('Recording');

      // 5. Simulate side panel close/reopen -> timer & session survive
      await panel.reload();
      await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
      await expect(panel.getByTestId('live-timer')).toBeVisible();

      // 6. Actions tab + 420px width verification
      await panel.setViewportSize({ width: 420, height: 780 });
      await assertNoHorizontalOverflow(panel);
      await panel.getByTestId('tab-actions').click();
      await expect(panel.getByTestId('actions-list')).toBeVisible();
      await panel.getByTestId('action-row-1').click();
      await expect(panel.getByTestId('action-details-1')).toBeVisible();

      // 7. Metrics tab
      await panel.getByTestId('tab-metrics').click();
      await expect(panel.getByTestId('metric-coverage')).toBeVisible();
      await expect(panel.getByTestId('metric-pass-rate')).toHaveText(/100%/);
      await expect(panel.getByText('Activity over time')).toBeVisible();
      await expect(panel.getByText('Breakdown')).toBeVisible();
      await assertNoHorizontalOverflow(panel);

      // 8. Export tab (Playwright + JSON + CSV)
      await panel.getByTestId('tab-export').click();
      await expect(panel.getByRole('tablist', { name: 'Recording views' })).toHaveCount(0);
      await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
      await expect(panel.getByTestId('export-download-btn')).toHaveCount(0);
      await panel.getByTestId('export-functional-toggle').click();
      await expect(panel.getByTestId('export-summary')).toBeVisible();
      await panel.getByTestId('export-download-btn').click();
      await expect(panel.getByTestId('export-status')).toContainText('.spec.ts');
      await expect(panel.getByTestId('export-preview')).toContainText("import { test, expect } from '@playwright/test';");
      await panel.getByTestId('export-format').locator('label', { has: panel.locator('input[value="json"]') }).click();
      await panel.getByTestId('export-download-btn').click();
      await expect(panel.getByTestId('export-status')).toContainText('.json');
      await panel.getByTestId('export-format').locator('label', { has: panel.locator('input[value="csv"]') }).click();
      await panel.getByTestId('export-download-btn').click();
      await expect(panel.getByTestId('export-status')).toContainText('.csv');

      // 9. Stop recording back to idle/stopped controls (Record restores Actions tab)
      await panel.getByTestId('tab-record').click();
      await expect(panel.getByTestId('tab-actions')).toHaveAttribute('aria-selected', 'true');
      await panel.getByTestId('tab-overview').click();
      await panel.getByTestId('stop-btn').click();
      await expect(panel.getByTestId('status-pill')).toHaveText('Idle');
      await expect(panel.getByTestId('start-recording-btn')).toBeVisible();
      await expect(panel.getByTestId('detail-collector')).toHaveText('Stopped');
    } finally {
      await context.close();
      await testApp.close();
    }
  });
});
