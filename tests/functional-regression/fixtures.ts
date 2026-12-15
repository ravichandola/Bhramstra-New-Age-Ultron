import { test as base, expect } from '@playwright/test';
import { AdminConsole } from './pages/console';
import { ExtensionPanel } from './pages/panel';
import { TestApp, startTestApp } from './support/testApp';
import { DisposalContext } from './support/disposal';
import { TestData } from './support/data';

/**
 * The fixtures every functional regression spec uses:
 *
 * - `disposal`: the test's DisposalContext. Everything created is removed after the test, passed or failed.
 * - `data`:     TestData, which creates accounts, workspaces and test cases and registers their clean-up.
 * - `admin`:    the Admin Console page objects on the test's page.
 * - `asAdmin`:  opens another Admin Console in its own browser context (a second person), closed after the test.
 * - `extension`: opens the extension in a fresh Chromium profile with its side panel, closed after the test.
 * - `testApp`:  a small web app to record and scan, on a free local port.
 */
interface Fixtures {
  disposal: DisposalContext;
  data: TestData;
  admin: AdminConsole;
  asAdmin: () => Promise<AdminConsole>;
  extension: () => Promise<ExtensionPanel>;
  testApp: TestApp;
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern
  disposal: async ({}, use, testInfo) => {
    const disposal = new DisposalContext();
    await use(disposal);
    try {
      await disposal.dispose();
    } catch (error) {
      // Leftover data is a failure of the run, but it must not hide the test's own failure.
      if (testInfo.status === testInfo.expectedStatus) throw error;
      testInfo.annotations.push({ type: 'cleanup', description: String(error) });
      console.warn(`[cleanup] ${testInfo.title}: ${String(error)}`);
    }
  },

  data: async ({ disposal }, use) => {
    await use(new TestData(disposal));
  },

  admin: async ({ page }, use) => {
    await use(new AdminConsole(page));
  },

  asAdmin: async ({ browser, disposal }, use) => {
    await use(async () => {
      const context = await browser.newContext();
      disposal.defer('second Admin Console', () => context.close());
      return new AdminConsole(await context.newPage());
    });
  },

  extension: async ({ disposal }, use, testInfo) => {
    const opened: ExtensionPanel[] = [];
    await use(async () => {
      const panel = await ExtensionPanel.launch();
      opened.push(panel);
      // Registered last, so it closes before the accounts it used are deleted.
      disposal.defer('extension browser', () => panel.close());
      return panel;
    });
    // On failure, attach what the panel showed: the extension runs in its own browser, so Playwright's own
    // screenshot only shows the unused default page.
    if (testInfo.status !== testInfo.expectedStatus) {
      for (const [i, ext] of opened.entries()) {
        const body = await ext.panel.screenshot({ fullPage: true }).catch(() => null);
        if (body) await testInfo.attach(`panel-${i + 1}.png`, { body, contentType: 'image/png' });
        const tree = await ext.panel.locator('body').ariaSnapshot().catch(() => null);
        if (tree) await testInfo.attach(`panel-${i + 1}-aria.yml`, { body: tree, contentType: 'text/yaml' });
      }
    }
  },

  // eslint-disable-next-line no-empty-pattern
  testApp: async ({}, use) => {
    const app = await startTestApp();
    await use(app);
    await app.close();
  },
});

export { expect };
