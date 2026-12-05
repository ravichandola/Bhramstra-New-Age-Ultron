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

test.describe('QA-104: Verify checkpoints during the manual run', () => {
  test('AC1-4: Element picker excluded from journey, live Passed/Failed evaluation, draft suggestions, and post-run immutability', async () => {
    const { context, extensionId } = await launchExtensionContext();
    try {
      const appPage = await context.newPage();
      await appPage.goto(`${FIXTURE_ORIGIN}/orders`);
      const panel = await openPanel(context, extensionId);

      await appPage.bringToFront();
      await panel.getByTestId('btn-start').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // Record one step
      await appPage.click('.scoped-view');

      // 1. Pick element for checkpoint — selection click must NOT be recorded as an action
      await panel.getByTestId('btn-pick-element').click();
      await appPage.bringToFront();
      await appPage.click('.scoped-view');

      // Add Visible checkpoint (Passed)
      await panel.getByTestId('cp-kind').selectOption('visible');
      await panel.getByTestId('btn-add-checkpoint').click();
      await expect(panel.getByTestId('checkpoints-list')).toContainText('Passed');

      // 2. Add failing Text matches checkpoint — recording must continue
      await panel.getByTestId('cp-kind').selectOption('text_matches');
      await panel.getByTestId('cp-expected').fill('NON_EXISTENT_TEXT');
      await panel.getByTestId('btn-add-checkpoint').click();
      await expect(panel.getByTestId('checkpoints-list')).toContainText('Failed');
      await expect(panel.getByTestId('session-state-badge')).toHaveText('recording');

      // 3. Trigger SPA navigation -> produces draft suggestion until approved
      await appPage.bringToFront();
      await appPage.click('#spa-pending');
      await expect(panel.getByTestId('checkpoints-list')).toContainText('[draft]');

      // 4. Stop recording, add checkpoint in review -> Not evaluated; edit earlier Failed -> stays Failed
      await panel.getByTestId('btn-stop').click();
      await expect(panel.getByTestId('session-state-badge')).toHaveText('stopped');

      await panel.getByTestId('cp-kind').selectOption('url_matches');
      await panel.getByTestId('cp-expected').fill('/orders/pending');
      await panel.getByTestId('btn-add-checkpoint').click();
      await expect(panel.getByTestId('checkpoints-list')).toContainText('Not evaluated');

      const state = await panel.evaluate(async () => {
        const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
        const failedCp = res.checkpoints.find(
          (c: { evaluationResult: string }) => c.evaluationResult === 'Failed'
        );
        await chrome.runtime.sendMessage({
          type: 'EDIT_CHECKPOINT_EXPECTED',
          checkpointId: failedCp.checkpointId,
          expectedValue: 'View',
        });
        return chrome.runtime.sendMessage({ type: 'GET_STATE' });
      });

      // Selection click was excluded (only 1 .scoped-view click + 1 #spa-pending click = 2 actions)
      expect(state.actions.length).toBe(2);
      const editedFailed = state.checkpoints.find(
        (c: { expectedValue: string }) => c.expectedValue === 'View'
      );
      expect(editedFailed.evaluationResult).toBe('Failed');
    } finally {
      await context.close();
    }
  });
});
