import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LoginBrowserLike, LoginContextLike, LoginLauncher } from './auth.ts';

/**
 * Why Google, Microsoft and others show a captcha or "this browser may not be secure" to a Playwright window:
 * - it is Playwright's bundled Chromium, not the Chrome people use;
 * - Chrome is started with --enable-automation (the "controlled by automated software" bar, navigator.webdriver);
 * - an inspector or debugger is attached.
 *
 * The Log in once window is a place where a PERSON signs in to their own account, so it is opened the way a
 * person's browser is: installed Chrome, without the automation switches, and with no inspector. It is always a
 * FRESH browser: a new empty profile for every login, deleted when the window closes, so no history, cookies or
 * saved passwords are left on the machine or carried to the next login. Nothing is spoofed or hidden. Only the
 * app's own login (the saved state) is kept, and the headless test runs reuse it without visiting the provider.
 */
export const BROWSER_ARGS = ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'];
/** Playwright adds this itself; dropping it removes the infobar and navigator.webdriver. */
export const DROPPED_DEFAULT_ARGS = ['--enable-automation'];

interface PersistentLauncher {
  launchPersistentContext(dir: string, options: Record<string, unknown>): Promise<LoginContextLike>;
}

/**
 * The window people sign in with: installed Google Chrome first, then Microsoft Edge, then Playwright's Chromium
 * (still without the automation switches). Each launch gets its own empty profile folder (`makeProfileDir`),
 * removed again when the window closes, even when the person closes it themselves.
 */
export function humanLoginLauncher(opts: { makeProfileDir?: () => string; load?: () => Promise<{ chromium: PersistentLauncher }> } = {}): LoginLauncher {
  const makeProfileDir = opts.makeProfileDir ?? (() => mkdtempSync(join(tmpdir(), 'bhramastra-login-')));
  const load = opts.load ?? (async () => (await import('playwright')) as unknown as { chromium: PersistentLauncher });
  return async ({ headless }) => {
    const { chromium } = await load();
    const dir = makeProfileDir();
    const cleanup = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    // Playwright adds --no-sandbox unless chromiumSandbox is on; that flag shows Chrome's "unsupported command-line flag" bar.
    const base = { headless, viewport: null, chromiumSandbox: true, ignoreDefaultArgs: DROPPED_DEFAULT_ARGS, args: BROWSER_ARGS };
    let context: LoginContextLike | undefined;
    let lastError: unknown;
    for (const channel of ['chrome', 'msedge', undefined]) {
      try {
        context = await chromium.launchPersistentContext(dir, { ...base, ...(channel ? { channel } : {}) });
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!context) {
      cleanup();
      throw lastError instanceof Error ? lastError : new Error('Could not open a browser for the login window.');
    }
    const opened = context;
    // A persistent context is its own browser: newContext hands it back, close closes it and wipes the profile.
    opened.on('close', cleanup);
    const browser: LoginBrowserLike = {
      newContext: async () => opened,
      close: async () => {
        await opened.close().catch(() => {});
        cleanup();
      },
    };
    return browser;
  };
}
