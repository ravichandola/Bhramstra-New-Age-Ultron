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

test.describe('QA-103: Protect credentials and customer data', () => {
  test('AC1-3 & AC5: Masks normal values, excludes password/OTP/payment, strips query/fragment, and deletes local data', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders?token=SYNTHETIC_QUERY_SECRET#SYNTHETIC_FRAG_SECRET`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // 1. Normal typed value -> parameterRef + masked
      await appPage.fill('#order-filter', 'SYNTHETIC_NORMAL_VAL');
      await appPage.locator('#order-filter').blur();

      // 2. Password, OTP, and payment values -> excluded
      await appPage.fill('#secret-password', 'SYNTHETIC_PW_SECRET');
      await appPage.fill('#otp-code', 'SYNTHETIC_OTP_9911');
      await appPage.fill('#card-number', 'SYNTHETIC_CARD_4111');
      await appPage.locator('#card-number').blur();

      const state = await panel.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'GET_STATE' });
      });

      const serialized = JSON.stringify(state);
      expect(serialized).not.toContain('SYNTHETIC_NORMAL_VAL');
      expect(serialized).not.toContain('SYNTHETIC_PW_SECRET');
      expect(serialized).not.toContain('SYNTHETIC_OTP_9911');
      expect(serialized).not.toContain('SYNTHETIC_CARD_4111');
      expect(serialized).not.toContain('SYNTHETIC_QUERY_SECRET');
      expect(serialized).not.toContain('SYNTHETIC_FRAG_SECRET');

      expect(state.recording.entryRoute).toBe('/orders');
      expect(state.actions).toHaveLength(1);
      expect(state.actions[0].parameterRef).toBe('PARAM_1');
      expect(state.actions[0].valueRedacted).toBe('***');

      // 5. Stop & Delete removes recording and associated actions
      await panel.getByTestId('btn-stop').click();
      await panel.getByTestId('btn-delete').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('idle');

      const afterDelete = await panel.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'GET_STATE' });
      });
      expect(afterDelete.recording).toBeNull();
      expect(afterDelete.actions).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('AC4: Rejects events from another tab or unapproved origin', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      const recordingId = await panel.evaluate(async () => {
        const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
        return res.recording.recordingId;
      });

      // Attempt to send CONTENT_ACTION from the panel (wrong tab / chrome-extension origin)
      const rejectedRes = await panel.evaluate(async (recId: string) => {
        return chrome.runtime.sendMessage({
          type: 'CONTENT_ACTION',
          payload: {
            actionId: crypto.randomUUID(),
            recordingId: recId,
            documentId: 'spoofed',
            timestamp: Date.now(),
            kind: 'click',
            target: null,
          },
        });
      }, recordingId);

      expect(rejectedRes.ok).toBe(false);
      expect(rejectedRes.actions).toHaveLength(0);
    } finally {
      await context.close();
    }
  });
});
