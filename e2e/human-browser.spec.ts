import { test, expect, chromium } from '@playwright/test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { humanLoginLauncher } from '../server/scan/suite/humanBrowser';

// What a sign-in provider can see from the page. The Log in once window must not announce automation.
const webdriver = (page: { evaluate<T>(fn: () => T): Promise<T> }) => page.evaluate(() => navigator.webdriver);
type Ctx = { newPage(): Promise<{ evaluate<T>(fn: () => T): Promise<T>; setContent(html: string): Promise<void> }>; addCookies(c: unknown[]): Promise<void>; cookies(): Promise<{ name: string }[]> };

test('the Log in once window does not announce automation, and every login starts with a fresh, empty Chrome', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bh-human-'));
  try {
    // Playwright's default: navigator.webdriver is true.
    const plain = await chromium.launch({ headless: true });
    expect(await webdriver(await plain.newPage())).toBe(true);
    await plain.close();

    const dirs: string[] = [];
    const launch = humanLoginLauncher({ makeProfileDir: () => { const d = mkdtempSync(join(root, 'p-')); dirs.push(d); return d; } });
    const first = await launch({ headless: true, profile: 'shop' });
    const context = (await first.newContext()) as unknown as Ctx;
    const page = await context.newPage();
    await page.setContent('<p>x</p>');
    expect(await webdriver(page)).toBe(false);
    await context.addCookies([{ name: 'seen', value: '1', domain: '127.0.0.1', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }]);
    expect((await context.cookies()).some((c) => c.name === 'seen')).toBe(true);
    await first.close();
    expect(existsSync(dirs[0]!)).toBe(false);

    // The next login: nothing from the last one is there.
    const second = await launch({ headless: true, profile: 'shop' });
    const again = (await second.newContext()) as unknown as Ctx;
    expect(await again.cookies()).toEqual([]);
    expect(dirs[1]).not.toBe(dirs[0]);
    await second.close();
    expect(existsSync(dirs[1]!)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
