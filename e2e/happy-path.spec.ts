import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForPanel } from './panel';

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
  await waitForPanel(page);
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
        const record = panel.getByTestId('tab-overview');
        const overview = record;
        await expect(record).toHaveAttribute('aria-selected', 'true');
        await panel.getByTestId('tab-scan').click();
        await assertNoHorizontalOverflow(panel);
        await panel.getByTestId('tab-metrics').click();
        await assertNoHorizontalOverflow(panel);
        await panel.getByTestId('tab-export').click();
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
      await expect(panel.getByTestId('status-pill')).toHaveText('Ready');
      await expect(panel.getByTestId('start-recording-btn')).toBeDisabled();

      // Select environment "Staging"
      await panel.getByTestId('environment-select').click();
      await panel.getByTestId('environment-option-staging').click();
      await expect(panel.getByTestId('detail-origin')).toHaveText('Will record on staging.example.com');
      await expect(panel.getByTestId('start-recording-btn')).toBeEnabled();

      // 3. Start recording -> live timer & real user interactions only (no fake auto-actions)
      await panel.getByTestId('start-recording-btn').click();
      await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
      await expect(panel.getByTestId('live-timer')).toBeVisible();
      // The steps fold under "All steps"; while recording the live timeline is the section that is open.
      const openSteps = async () => {
        const section = panel.getByTestId('section-steps');
        if ((await section.getAttribute('aria-expanded')) !== 'true') await section.click();
      };
      await openSteps();
      await expect(panel.getByTestId('actions-empty')).toBeVisible();

      // Perform a real click on the bound webpage tab
      await appPage.bringToFront();
      await appPage.getByTestId('sign-in-btn').click();
      await panel.bringToFront();

      await expect(panel.getByTestId('actions-list').getByText('Click on "Sign in button" button')).toBeVisible({ timeout: 5000 });
      await panel.waitForTimeout(1200);
      const timerBeforePause = await panel.getByTestId('live-timer').textContent();
      expect(timerBeforePause).not.toBe('00:00');

      // Add a checkpoint (pick element from live page and evaluate)
      await panel.getByTestId('toggle-add-checkpoint').click();
      // A new checkpoint checks that the element is visible; this one compares its text, which asks for an expected value.
      await panel.getByTestId('cp-kind-select').click();
      await panel.getByTestId('cp-kind-select-option-text_equals').click();
      await panel.getByTestId('pick-element-btn').click();
      await appPage.bringToFront();
      await appPage.getByTestId('report-title').click();
      await panel.bringToFront();
      await expect(panel.getByTestId('cp-expected-input')).toHaveValue(
        'Monthly Orders Summary'
      );
      await panel.getByTestId('submit-checkpoint-btn').click();
      await panel.getByTestId('checkpoints-collapsible').click();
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
      await openSteps();
      await expect(panel.getByTestId('actions-list')).toBeVisible();
      await panel.getByTestId('action-row-1').click();
      await expect(panel.getByTestId('action-details-1')).toBeVisible();

      // 7. Metrics & Export (Playwright + JSON + CSV)
      await panel.getByTestId('tab-metrics').click();
      // The Metrics tab opens on the performance dashboard; recording stats live in "Activity".
      await panel.getByRole('button', { name: 'Activity', exact: true }).click();
      await expect(panel.getByTestId('metric-coverage')).toBeVisible();
      await expect(panel.getByTestId('metric-pass-rate')).toHaveText(/100%/);
      await expect(panel.getByText('Activity over time')).toBeVisible();
      await expect(panel.getByText('Breakdown')).toBeVisible();
      await assertNoHorizontalOverflow(panel);

      await expect(panel.getByTestId('status-pill')).toHaveText('Recording');
      await panel.getByTestId('tab-export').click();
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
      await panel.getByTestId('tab-overview').click();
      await panel.getByTestId('stop-btn').click();
      // Stop hands the recording to Review as a draft test case; the Record tab shows the saved session.
      await expect(panel.getByTestId('tab-review')).toHaveAttribute('aria-selected', 'true');
      await panel.getByTestId('tab-overview').click();
      await expect(panel.getByTestId('status-pill')).toHaveText('Ready');
      // Setting up another recording is folded under "Record again".
      await panel.getByTestId('section-again').click();
      await expect(panel.getByTestId('start-recording-btn')).toBeVisible();
      // The session's details fold under "Session details" once it is saved.
      await panel.getByTestId('section-details').click();
      // The saved session keeps the origin of the page that was recorded (the local test app), not the environment's name.
      await expect(panel.getByTestId('detail-origin')).toHaveText(/^127\.0\.0\.1:\d+$/);
      await expect(panel.getByTestId('detail-entry-route')).toHaveText('/orders');
      await expect(panel.getByTestId('detail-duration')).not.toHaveText('00:00');
      await expect(panel.getByTestId('detail-collector')).toHaveText('Stopped');
    } finally {
      await context.close();
      await testApp.close();
    }
  });
});
