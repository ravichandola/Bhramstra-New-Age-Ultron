import { chmodSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { LoginBrowserLike, LoginContextLike, LoginLauncher } from './auth.ts';

/**
 * Why Google, Microsoft and others show a captcha or "this browser may not be secure" to a Playwright window:
 * - it is Playwright's bundled Chromium, not the Chrome people use;
 * - Chrome is started with --enable-automation (the "controlled by automated software" bar, navigator.webdriver);
 * - the profile is empty: no history, no earlier sign-ins, no cookies;
 * - an inspector or debugger is attached.
 *
 * The Log in once window is a place where a PERSON signs in to their own account, so it is opened the way a
 * person's browser is: installed Chrome, without the automation switches, with a profile that is kept between
 * logins (so the provider sees a returning browser). Nothing is spoofed or hidden: no fingerprint is changed.
 * The saved login (cookies) is then reused by the headless test runs, which never visit the provider again.
 */
export const BROWSER_ARGS = ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'];
/** Playwright adds this itself; dropping it removes the infobar and navigator.webdriver. */
export const DROPPED_DEFAULT_ARGS = ['--enable-automation'];

export const defaultBrowserProfileDir = (profile: string) => join(homedir(), '.bhramastra', 'browser', profile);

/** Profile folders hold cookies: same rules as saved logins (folder 0700). */
export function ensureProfileDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Best effort on file systems without modes.
  }
}

interface PersistentLauncher {
  launchPersistentContext(dir: string, options: Record<string, unknown>): Promise<LoginContextLike>;
}

/**
 * The window People sign in with. Installed Google Chrome first, then Microsoft Edge, then Playwright's Chromium
 * (still without the automation switches). `profileDir` keeps cookies and history between logins.
 */
export function humanLoginLauncher(opts: { profileDirFor?: (profile: string) => string; load?: () => Promise<{ chromium: PersistentLauncher }> } = {}): LoginLauncher {
  const profileDirFor = opts.profileDirFor ?? defaultBrowserProfileDir;
  const load = opts.load ?? (async () => (await import('playwright')) as unknown as { chromium: PersistentLauncher });
  return async ({ headless, profile }) => {
    const { chromium } = await load();
    const dir = profileDirFor(profile ?? 'default');
    ensureProfileDir(dir);
    const base = { headless, viewport: null, ignoreDefaultArgs: DROPPED_DEFAULT_ARGS, args: BROWSER_ARGS };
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
    if (!context) throw lastError instanceof Error ? lastError : new Error('Could not open a browser for the login window.');
    const opened = context;
    // A persistent context is its own browser: newContext hands it back, close closes it.
    const browser: LoginBrowserLike = { newContext: async () => opened, close: () => opened.close() };
    return browser;
  };
}
