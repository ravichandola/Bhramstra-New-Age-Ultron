import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchPanel, stabilise } from './support';

/**
 * Screenshots of the side panel, opened as a page: the sign-in card, and the demo session in all four themes.
 * The theme is chosen the way the panel stores it (`bhramastra:theme`) and checked on `data-theme`.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const THEMES = ['dark', 'light', 'reading', 'matrix'] as const;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let extensionId = '';
let panel: Page;

test.beforeAll(async () => {
  ({ context, extensionId } = await launchPanel());
  panel = await context.newPage();
});

test.afterAll(async () => {
  await context?.close();
});

const url = (query = '') => `chrome-extension://${extensionId}/sidepanel.html${query}`;

async function setTheme(theme: (typeof THEMES)[number]): Promise<void> {
  await panel.evaluate(async (value) => {
    localStorage.setItem('bhramastra:theme', value);
    await chrome.storage.local.set({ 'bhramastra:theme': value });
  }, theme);
  await panel.reload();
  await expect(panel.locator('html')).toHaveAttribute('data-theme', theme);
}

test('sign-in card', async () => {
  await panel.goto(url('?login'));
  await expect(panel.getByTestId('login-email')).toBeVisible();
  await stabilise(panel);
  // The backdrop canvas draws drifting particles at random positions, so it is hidden for the screenshot.
  await expect(panel).toHaveScreenshot('panel-sign-in.png', { stylePath: path.join(__dirname, 'hide-canvas.css') });
});

test('demo session in the four themes', async () => {
  await panel.goto(url());
  await panel.getByTestId('login-guest').click();
  await expect(panel.getByTestId('bhramastra-panel')).toBeVisible();
  await panel.getByTestId('header-menu-trigger').click();
  await panel.getByRole('menuitem', { name: 'Load demo session' }).click();
  // The demo session is saved before the reloads below, so every theme shows the same finished recording.
  await expect(panel.getByText('Recording saved')).toBeVisible();

  for (const theme of THEMES) {
    await setTheme(theme);
    await expect(panel.getByText('Recording saved')).toBeVisible();
    await stabilise(panel);
    await expect(panel).toHaveScreenshot(`panel-demo-${theme}.png`);
  }
});
