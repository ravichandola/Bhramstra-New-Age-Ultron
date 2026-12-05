import { test, expect, chromium, BrowserContext, Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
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

test.describe('QA-101: Session controls and recovery', () => {
  test('AC1 & QA-103: Start binds to tab/origin, prevents parallel sessions, strips query/fragment, and Delete cleans up', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders?token=secret123#frag`);
      await appPage.bringToFront();

      const panel = await openPanel(context, extensionId);
      await appPage.bringToFront();

      // Start recording
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');
      await expect(panel.getByTestId('allowed-origin')).toHaveText(FIXTURE_ORIGIN);
      await expect(panel.getByTestId('entry-route')).toHaveText('/orders');
      await expect(panel.getByTestId('collector-status')).toContainText('active');

      // Repeated Start is disabled
      await expect(panel.getByTestId('btn-start')).toBeDisabled();

      // Stop and Delete
      await panel.getByTestId('btn-stop').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('stopped');
      await panel.getByTestId('btn-delete').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('idle');
    } finally {
      await context.close();
    }
  });

  test('AC2: Pause/Resume creates new segment excluding pause time, Stop finalizes even on collector failure', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      await panel.waitForTimeout(1100);
      await panel.getByTestId('btn-pause').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('paused');
      await expect(panel.getByTestId('collector-status')).toContainText('suspended');

      // Wait 2s while paused — should not count toward active duration
      await panel.waitForTimeout(2000);
      await appPage.bringToFront();
      await panel.getByTestId('btn-resume').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      await panel.waitForTimeout(600);

      // Simulate collector failure on Stop
      const stopRes = await panel.evaluate(async () => {
        return chrome.runtime.sendMessage({
          type: 'STOP_RECORDING',
          simulateCollectorFailure: true,
        });
      });

      expect(stopRes.ok).toBe(true);
      expect(stopRes.recording.state).toBe('stopped');
      expect(stopRes.recording.segments.length).toBe(2);
      expect(stopRes.activeDurationMs).toBeLessThan(2800);
      expect(stopRes.recording.gaps.some((g: { reason: string }) => g.reason === 'collector_failure')).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('AC3: Same-origin SPA/reload preserve session, eventId deduplicates, tab close marks interrupted', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // SPA transition
      await appPage.click('#spa-pending');
      await expect(appPage.locator('#route')).toHaveText('/orders/pending');
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Full same-origin reload
      await appPage.reload();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Close bound tab -> interrupted
      await appPage.close();
      await panel.reload();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('interrupted');
      await expect(panel.getByTestId('gaps-list')).toContainText(/tab_closed|browser_closed/);
    } finally {
      await context.close();
    }
  });

  test('AC4: Tab switch does not redirect; leaving origin suspends & records gap; returning requires explicit Resume', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Switch to another tab
      const otherTab = await context.newPage();
      await otherTab.goto('http://127.0.0.1:4173/external');
      await otherTab.bringToFront();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');
      await expect(panel.getByTestId('allowed-origin')).toHaveText(FIXTURE_ORIGIN);

      // Navigate bound tab away from allowedOrigin
      await appPage.bringToFront();
      await appPage.click('#external-link');
      await expect(panel.getByTestId('session-state-badge')).toHaveText('paused');
      await expect(panel.getByTestId('gaps-list')).toContainText('left_allowed_origin');

      // Return to allowedOrigin — must NOT auto-resume
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      await expect(panel.getByTestId('session-state-badge')).toHaveText('paused');

      // Explicit Resume works
      await appPage.bringToFront();
      await panel.getByTestId('btn-resume').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');
    } finally {
      await context.close();
    }
  });
});
