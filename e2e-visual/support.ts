import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { EXTENSION_PATH } from '../e2e-backend/support';

/** The Admin Console built for the local stack, served by playwright.visual.config.ts. */
export const VISUAL_ADMIN_URL = 'http://127.0.0.1:5176';

/** Every account the visual specs create starts with this, so stabilise() can turn it back into a fixed name. */
export const LABEL = 'visual';

/** A fixed moment for the side panel, so the demo session's times and dates never change. */
export const FIXED_NOW = new Date('2026-03-02T09:30:00Z');

/** The side panel's extension (the e2e build) in a fresh Chromium profile with fixed locale, time zone and clock. */
export async function launchPanel(): Promise<{ context: BrowserContext; extensionId: string }> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    locale: 'en-GB',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    viewport: { width: 420, height: 820 },
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  await context.clock.setFixedTime(FIXED_NOW);
  const serviceWorker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const extensionId = serviceWorker.url().split('/')[2] ?? '';
  return { context, extensionId };
}

/**
 * Makes what changes from run to run stand still before a screenshot: the generated part of the test accounts'
 * names and addresses (visual-owner-k3x9…@e2e.test becomes visual-owner@e2e.test), relative times and date
 * stamps from the database. Waits for the web fonts first.
 */
export async function stabilise(page: Page): Promise<void> {
  await page.evaluate(async (label) => {
    await document.fonts.ready;
    const generated = new RegExp(`\\b(${label}-[a-z]+)-[0-9a-z]+`, 'g');
    const relative = /^(Just now|\d+ min ago|\d+ h ago|Yesterday|\d+ days ago)$/;
    const stamp = /^\d{1,2} [A-Z][a-z]{2}(, \d{2}:\d{2})?$/;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let text = (node.nodeValue ?? '').replace(generated, '$1');
      if (relative.test(text.trim())) text = 'Just now';
      else if (stamp.test(text.trim())) text = '2 Mar, 09:30';
      if (text !== node.nodeValue) node.nodeValue = text;
    }
    for (const input of Array.from(document.querySelectorAll('input'))) input.value = input.value.replace(generated, '$1');
  }, LABEL);
}
