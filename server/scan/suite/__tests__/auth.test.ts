import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AuthStore, type LoginBrowserLike, LoginOnceManager, profileForOrigin, redactSecrets } from '../auth.ts';
import { buildAuthSetupSpec } from '../authSetup.ts';
import { runEnvironment } from '../runner.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'bh-auth-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const mode = (file: string) => statSync(file).mode & 0o777;

describe('AuthStore', () => {
  it('writes the login state with mode 0600 in a 0700 folder, also over a looser existing file', () => {
    const store = new AuthStore(join(dir, 'auth'));
    store.save('staging.example.com', { cookies: [{ name: 's', value: 'v' }] });
    const file = store.pathFor('staging.example.com');
    expect(mode(file)).toBe(0o600);
    expect(mode(store.dir)).toBe(0o700);
    expect(JSON.parse(readFileSync(file, 'utf8')).cookies).toHaveLength(1);
    writeFileSync(file, '{}', { mode: 0o644 });
    store.save('staging.example.com', { cookies: [] });
    expect(mode(file)).toBe(0o600);
    expect(store.info('staging.example.com')).toMatchObject({ exists: true });
    store.remove('staging.example.com');
    expect(store.exists('staging.example.com')).toBe(false);
  });

  it('refuses profile names that could leave the folder', () => {
    const store = new AuthStore(dir);
    expect(() => store.pathFor('../x')).toThrow();
    expect(() => store.pathFor('a/b')).toThrow();
    expect(() => store.pathFor('')).toThrow();
  });
});

describe('profileForOrigin and redactSecrets', () => {
  it('names a profile from an origin', () => {
    expect(profileForOrigin('https://Staging.example.com')).toBe('staging.example.com');
    expect(profileForOrigin('http://127.0.0.1:8080')).toBe('127.0.0.1_8080');
    expect(profileForOrigin('nope')).toBeNull();
  });
  it('removes a secret everywhere it appears', () => {
    expect(redactSecrets('fill("hunter2") failed; hunter2!', ['hunter2'])).toBe('fill("***") failed; ***!');
    expect(redactSecrets('a b', ['a', undefined])).toBe('a b');
  });
});

describe('setup spec', () => {
  const spec = buildAuthSetupSpec({
    auth: { profile: 'p', loginPath: '/signin', probePath: '/app', provider: 'microsoft', credentials: { username: 'alice@example.com', password: 'S3cret!pw' } },
    origin: 'https://staging.example.com',
    stateFile: '/home/u/.bhramastra/auth/p.json',
  });

  it('never contains the credentials, only reads them from the environment', () => {
    expect(spec).not.toContain('S3cret!pw');
    expect(spec).not.toContain('alice@example.com');
    expect(spec).toContain('process.env.BH_AUTH_PASS');
    expect(spec).toContain('process.env.BH_AUTH_USER');
  });
  it('writes the state with mode 0600 and probes a saved one first', () => {
    expect(spec).toContain('mode: 0o600');
    expect(spec).toContain('fs.chmodSync(STATE_FILE, 0o600)');
    expect(spec).toContain('fs.existsSync(STATE_FILE)');
    expect(spec).toContain(`const PROBE_PATH = "/app"`);
    expect(spec).toContain(`const LOGIN_PATH = "/signin"`);
    expect(spec).toContain('idSIButton9');
  });
  it('JSON-escapes selectors so a value cannot break out', () => {
    const evil = buildAuthSetupSpec({ auth: { profile: 'p', usernameSelector: '"); process.exit(1); ("' }, origin: 'http://127.0.0.1:1', stateFile: '/x' });
    expect(evil).toContain(JSON.stringify('"); process.exit(1); ("'));
    expect(evil).not.toMatch(/\n\s*process\.exit/);
  });
});

describe('credentials in the child environment', () => {
  it('passes them only for this run and drops inherited ones', () => {
    const env = runEnvironment({ PATH: '/bin', BH_AUTH_PASS: 'old' }, undefined, { username: 'u', password: 'p' });
    expect(env).toMatchObject({ BH_AUTH_USER: 'u', BH_AUTH_PASS: 'p' });
    expect(runEnvironment({ BH_AUTH_PASS: 'old', BH_AUTH_USER: 'x' }, undefined)).not.toHaveProperty('BH_AUTH_PASS');
  });
});

describe('LoginOnceManager', () => {
  function fakeBrowser(state: unknown, opts: { failState?: boolean } = {}) {
    const events: string[] = [];
    let onClose: (() => void) | undefined;
    const context = {
      storageState: async () => { if (opts.failState) throw new Error('closed'); return state; },
      newPage: async () => ({ goto: async (url: string) => { events.push(`goto ${url}`); } }),
      close: async () => {},
      on: (_e: 'close', h: () => void) => { onClose = h; },
    };
    const browser: LoginBrowserLike = { newContext: async () => context, close: async () => { events.push('browser closed'); } };
    return { browser, events, closeWindow: () => onClose?.() };
  }

  it('opens the page, saves the state with mode 0600 on Done and closes the window', async () => {
    const store = new AuthStore(join(dir, 'auth'));
    const fake = fakeBrowser({ cookies: [{ name: 'sid', value: 'abc' }] });
    const mgr = new LoginOnceManager(store, async () => fake.browser);
    const id = await mgr.start('app.example.com', 'https://app.example.com/login');
    expect(fake.events).toContain('goto https://app.example.com/login');
    await expect(mgr.start('other', 'https://x.com')).rejects.toThrow(/already open/);
    expect(await mgr.finish(id)).toBe(true);
    expect(fake.events).toContain('browser closed');
    expect(mode(store.pathFor('app.example.com'))).toBe(0o600);
    expect(mgr.active).toBe(false);
    expect(await mgr.finish(id)).toBe(false);
  });

  it('saves the last seen state when the person closes the window instead', async () => {
    const store = new AuthStore(join(dir, 'auth'));
    const fake = fakeBrowser({ cookies: [{ name: 'sid', value: 'closed-window' }], origins: [] });
    const mgr = new LoginOnceManager(store, async () => fake.browser);
    await mgr.start('closed.example.com', 'https://closed.example.com/');
    await new Promise((r) => setTimeout(r, 1700));
    expect(store.exists('closed.example.com')).toBe(false);
    fake.closeWindow();
    await new Promise((r) => setTimeout(r, 50));
    expect(store.exists('closed.example.com')).toBe(true);
  });

  it('cancel closes the window and saves nothing', async () => {
    const store = new AuthStore(join(dir, 'auth'));
    const fake = fakeBrowser({});
    const mgr = new LoginOnceManager(store, async () => fake.browser);
    const id = await mgr.start('c.example.com', 'https://c.example.com/');
    await mgr.cancel(id);
    expect(store.exists('c.example.com')).toBe(false);
    expect(mgr.active).toBe(false);
  });
});
