import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { BROWSER_ARGS, DROPPED_DEFAULT_ARGS, humanLoginLauncher } from '../humanBrowser.ts';

const fakeContext = () => {
  const handlers: Record<string, () => void> = {};
  return { storageState: vi.fn(), newPage: vi.fn(), close: vi.fn(async () => {}), on: vi.fn((event: string, h: () => void) => { handlers[event] = h; }), handlers };
};
const root = mkdtempSync(join(tmpdir(), 'bh-profile-test-'));
let n = 0;
const makeProfileDir = () => {
  const dir = join(root, `p${(n += 1)}`);
  mkdirSync(dir);
  return dir;
};

describe('humanLoginLauncher', () => {
  it('opens installed Chrome without the automation switches, in a new empty profile', async () => {
    const context = fakeContext();
    const launch = vi.fn(async () => context);
    const browser = await humanLoginLauncher({ makeProfileDir, load: async () => ({ chromium: { launchPersistentContext: launch } }) })({ headless: false, profile: 'shop' });
    const [dir, options] = launch.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(options).toMatchObject({ channel: 'chrome', headless: false, chromiumSandbox: true, ignoreDefaultArgs: DROPPED_DEFAULT_ARGS, args: BROWSER_ARGS });
    expect(DROPPED_DEFAULT_ARGS).toEqual(['--enable-automation']);
    expect(BROWSER_ARGS).toContain('--disable-blink-features=AutomationControlled');
    expect(await browser.newContext()).toBe(context);
    writeFileSync(join(dir, 'Cookies'), 'session data');
    await browser.close();
    expect(context.close).toHaveBeenCalled();
    expect(existsSync(dir)).toBe(false);
  });

  it('every login is a different empty profile, never the previous one', async () => {
    const dirs: string[] = [];
    const launch = vi.fn(async (dir: string) => { dirs.push(dir); return fakeContext(); });
    const launcher = humanLoginLauncher({ makeProfileDir, load: async () => ({ chromium: { launchPersistentContext: launch } }) });
    const a = await launcher({ headless: true, profile: 'shop' });
    await a.close();
    const b = await launcher({ headless: true, profile: 'shop' });
    await b.close();
    expect(new Set(dirs).size).toBe(2);
  });

  it('wipes the profile when the person closes the window themselves', async () => {
    const context = fakeContext();
    const launch = vi.fn(async () => context);
    await humanLoginLauncher({ makeProfileDir, load: async () => ({ chromium: { launchPersistentContext: launch } }) })({ headless: true });
    const dir = (launch.mock.calls[0] as unknown as [string])[0];
    writeFileSync(join(dir, 'History'), 'x');
    context.handlers.close!();
    expect(existsSync(dir)).toBe(false);
  });

  it('falls back to Edge, then Chromium, and leaves nothing behind when no browser opens', async () => {
    const tried: (string | undefined)[] = [];
    const ok = vi.fn(async (_dir: string, options: Record<string, unknown>) => {
      tried.push(options.channel as string | undefined);
      if (options.channel) throw new Error('not installed');
      return fakeContext();
    });
    await humanLoginLauncher({ makeProfileDir, load: async () => ({ chromium: { launchPersistentContext: ok } }) })({ headless: true });
    expect(tried).toEqual(['chrome', 'msedge', undefined]);

    let failedDir = '';
    const none = vi.fn(async (dir: string) => { failedDir = dir; throw new Error('no browser'); });
    await expect(humanLoginLauncher({ makeProfileDir, load: async () => ({ chromium: { launchPersistentContext: none } }) })({ headless: true })).rejects.toThrow('no browser');
    expect(existsSync(failedDir)).toBe(false);
  });
});
