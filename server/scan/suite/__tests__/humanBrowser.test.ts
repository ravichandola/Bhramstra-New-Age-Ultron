import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BROWSER_ARGS, DROPPED_DEFAULT_ARGS, humanLoginLauncher } from '../humanBrowser.ts';

const fakeContext = () => ({ storageState: vi.fn(), newPage: vi.fn(), close: vi.fn(async () => {}), on: vi.fn() });

describe('humanLoginLauncher', () => {
  const root = mkdtempSync(join(tmpdir(), 'bh-profile-'));
  const profileDirFor = (p: string) => join(root, p);

  it('opens installed Chrome without the automation switches, in a profile that is kept', async () => {
    const context = fakeContext();
    const launch = vi.fn(async () => context);
    const browser = await humanLoginLauncher({ profileDirFor, load: async () => ({ chromium: { launchPersistentContext: launch } }) })({ headless: false, profile: 'shop' });
    expect(launch).toHaveBeenCalledTimes(1);
    const [dir, options] = launch.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(dir).toBe(join(root, 'shop'));
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(options).toMatchObject({ channel: 'chrome', headless: false, ignoreDefaultArgs: DROPPED_DEFAULT_ARGS, args: BROWSER_ARGS });
    expect(DROPPED_DEFAULT_ARGS).toEqual(['--enable-automation']);
    expect(BROWSER_ARGS).toContain('--disable-blink-features=AutomationControlled');
    expect(await browser.newContext()).toBe(context);
    await browser.close();
    expect(context.close).toHaveBeenCalled();
  });

  it('falls back to Edge, then Playwright\'s Chromium, when Chrome is not installed', async () => {
    const tried: (string | undefined)[] = [];
    const launch = vi.fn(async (_dir: string, options: Record<string, unknown>) => {
      tried.push(options.channel as string | undefined);
      if (options.channel) throw new Error('not installed');
      return fakeContext();
    });
    await humanLoginLauncher({ profileDirFor, load: async () => ({ chromium: { launchPersistentContext: launch } }) })({ headless: true, profile: 'shop' });
    expect(tried).toEqual(['chrome', 'msedge', undefined]);
  });

  it('says so when no browser can be opened at all', async () => {
    const launch = vi.fn(async () => { throw new Error('no browser'); });
    await expect(humanLoginLauncher({ profileDirFor, load: async () => ({ chromium: { launchPersistentContext: launch } }) })({ headless: true })).rejects.toThrow('no browser');
  });
});
