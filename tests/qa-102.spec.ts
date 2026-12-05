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

test.describe('QA-102: Capture actions and resolve locators', () => {
  test('AC1 & QA-103: Consolidates typing, captures check/select/press, masks values, excludes password & OTP', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Type into non-sensitive input and press Enter
      await appPage.fill('#order-filter', 'ORD-42');
      await appPage.press('#order-filter', 'Enter');

      // Toggle checkbox and change select
      await appPage.check('#pending-only');
      await appPage.selectOption('#status-select', 'pending');

      // Type into password and OTP (QA-103: must be excluded)
      await appPage.fill('#secret-password', 'SuperSecret!');
      await appPage.fill('#otp-code', '998877');
      await appPage.locator('#otp-code').blur();

      const state = await panel.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'GET_STATE' });
      });

      const kinds = state.actions.map((a: { kind: string }) => a.kind);
      expect(kinds).toHaveLength(4);
      expect(new Set(kinds)).toEqual(new Set(['fill', 'press', 'check', 'select']));

      const fillAction = state.actions.find((a: { kind: string }) => a.kind === 'fill');
      expect(fillAction.valueRedacted).toBe('***');
      expect(fillAction.parameterRef).toBe('PARAM_1');
      expect(JSON.stringify(state.actions)).not.toContain('ORD-42');
      expect(JSON.stringify(state.actions)).not.toContain('SuperSecret!');
      expect(JSON.stringify(state.actions)).not.toContain('998877');
    } finally {
      await context.close();
    }
  });

  test('AC2: Flushes pending input before next action and attaches SPA navigationOutcome', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Type without blurring, then click SPA navigation button
      await appPage.locator('#order-filter').type('ORD-99');
      await appPage.click('#spa-pending');

      await expect(appPage.locator('#route')).toHaveText('/orders/pending');

      const state = await panel.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'GET_STATE' });
      });

      expect(state.actions.length).toBeGreaterThanOrEqual(2);
      expect(state.actions.some((a: { kind: string }) => a.kind === 'fill')).toBe(true);
      const clickAction = state.actions.find((a: { kind: string }) => a.kind === 'click');
      expect(clickAction?.navigationOutcome).toBe('/orders/pending');
    } finally {
      await context.close();
    }
  });

  test('AC3 & AC4: Resolves scoped row locators, marks ambiguous targets for review, and records unsupported dragstart gap', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Scoped row button
      await appPage.click('.scoped-view');
      // Ambiguous duplicate button
      await appPage.click('.ambig-view');
      // Unsupported dragstart
      await appPage.dispatchEvent('#drag-item', 'dragstart');

      const state = await panel.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'GET_STATE' });
      });

      const scopedClick = state.actions[0];
      expect(scopedClick.target.ambiguous).toBe(false);
      expect(scopedClick.target.candidates.some((c: { rowContext?: string }) => c.rowContext === 'ORD-100')).toBe(true);

      const ambigClick = state.actions[1];
      expect(ambigClick.target.ambiguous).toBe(true);
      expect(ambigClick.target.needsReview).toBe(true);

      expect(state.recording.gaps.some((g: { reason: string }) => g.reason === 'unsupported_action')).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('AC5: Paused interactions are excluded and recording continues after same-origin reload', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Pause and interact — must be excluded
      await panel.getByTestId('btn-pause').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('paused');

      await appPage.bringToFront();
      await appPage.click('.scoped-view');
      await appPage.fill('#order-filter', 'IGNORED');

      // Resume, reload same-origin, and interact — must be captured
      await panel.getByTestId('btn-resume').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      await appPage.reload();
      await appPage.click('.scoped-view');

      const state = await panel.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'GET_STATE' });
      });

      const clicks = state.actions.filter((a: { kind: string }) => a.kind === 'click');
      const fills = state.actions.filter((a: { kind: string }) => a.kind === 'fill');
      expect(fills.length).toBe(0);
      expect(clicks.length).toBe(1);
    } finally {
      await context.close();
    }
  });
});
