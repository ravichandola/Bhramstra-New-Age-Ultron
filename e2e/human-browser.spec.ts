import { test, expect, chromium } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { humanLoginLauncher } from '../server/scan/suite/humanBrowser';

// What a sign-in provider can see from the page. The Log in once window must not announce automation.
const signals = (page: import('@playwright/test').Page) =>
  page.evaluate(() => ({ webdriver: navigator.webdriver, plugins: navigator.plugins.length > 0, languages: navigator.languages.length > 0, ua: navigator.userAgent }));

test('the Log in once window does not announce automation, and keeps its profile between logins', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bh-human-'));
  try {
    // Playwright's default: navigator.webdriver is true.
    const plain = await chromium.launch({ headless: true });
    const plainPage = await plain.newPage();
    expect((await signals(plainPage)).webdriver).toBe(true);
    await plain.close();

    const launch = humanLoginLauncher({ profileDirFor: (p) => join(root, p) });
    const first = await launch({ headless: true, profile: 'shop' });
    const context = await first.newContext();
    const page = await context.newPage();
    await page.setContent('<p>x</p>');
    const seen = await signals(page);
    expect(seen.webdriver).toBe(false);
    // A cookie set in this window is still there the next time: a returning browser, not a blank one.
    await context.addCookies([{ name: 'seen', value: '1', domain: '127.0.0.1', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }]);
    await first.close();
    const second = await launch({ headless: true, profile: 'shop' });
    const again = await second.newContext();
    expect((await (again as unknown as { cookies(): Promise<{ name: string }[]> }).cookies()).some((c) => c.name === 'seen')).toBe(true);
    await second.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
