import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AllowedOriginStore, MAX_SAVED_ORIGINS, parseAllowableOrigin } from '../allowedOrigins.ts';
import { startScanCompanionServer, type CompanionServerHandle } from '../companion.ts';
import { authorizedTestCase } from '../suite/__tests__/fixtures.ts';

const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

describe('parseAllowableOrigin', () => {
  it('keeps only the origin of a web address', () => {
    expect(parseAllowableOrigin('https://www.saucedemo.com/inventory.html?x=1')).toBe('https://www.saucedemo.com');
    expect(parseAllowableOrigin(' http://staging.test:8080 ')).toBe('http://staging.test:8080');
  });

  it.each(['', 'saucedemo.com', 'ftp://a.test', 'javascript:alert(1)', 'https://user:pw@a.test', 'https://*.a.test', 'file:///etc/passwd', 42, null])(
    'refuses %j',
    (value) => {
      expect(parseAllowableOrigin(value)).toBeNull();
    }
  );
});

describe('AllowedOriginStore', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bh-allowed-'));
    file = join(dir, 'sub', 'allowed-origins.json');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('starts empty, saves with mode 0600 and loads again', () => {
    const store = new AllowedOriginStore(file);
    expect(store.list()).toEqual([]);
    expect(store.add('https://a.test')).toBe(true);
    expect(store.add('https://a.test')).toBe(false);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(new AllowedOriginStore(file).list()).toEqual(['https://a.test']);
    expect(store.remove('https://a.test')).toBe(true);
    expect(store.remove('https://a.test')).toBe(false);
    expect(new AllowedOriginStore(file).list()).toEqual([]);
  });

  it('ignores a damaged file and entries that are not origins', () => {
    const store = new AllowedOriginStore(file);
    store.add('https://ok.test');
    writeFileSync(file, '{ not json');
    expect(new AllowedOriginStore(file).list()).toEqual([]);
    writeFileSync(file, JSON.stringify({ origins: ['https://ok.test', 'nope', 7, 'https://ok.test/path'] }));
    expect(new AllowedOriginStore(file).list()).toEqual(['https://ok.test']);
  });

  it('stops at the limit', () => {
    const store = new AllowedOriginStore(file);
    for (let i = 0; i < MAX_SAVED_ORIGINS; i += 1) store.add(`https://s${i}.test`);
    expect(() => store.add('https://one-too-many.test')).toThrow('At most');
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });
});

describe('allowed address routes', () => {
  let handle: CompanionServerHandle;
  let dir: string;
  let file: string;
  const start = async (startupOrigins: string[] = []) => {
    handle = await startScanCompanionServer({
      port: 0,
      pairingToken: 'secret-token',
      allowedExtensionOrigin: EXT,
      extraAllowedOrigins: startupOrigins,
      allowedOriginsFile: file,
      runsDir: join(dir, 'runs'),
      authDir: join(dir, 'auth'),
      // Accepting a run must not start a browser: this runner ends at once.
      suiteRunner: (async () => ({ outcome: 'completed', results: [], durationMs: 1 })) as never,
    });
  };
  const call = (path: string, init: { body?: unknown; asExtension?: boolean; token?: string | null } = {}) =>
    fetch(`${handle.baseUrl}${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: {
        ...(init.token === null ? {} : { Authorization: `Bearer ${init.token ?? 'secret-token'}` }),
        ...(init.asExtension === false ? {} : { 'X-Bhramastra-Extension-Origin': EXT }),
        'Content-Type': 'application/json',
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  const suite = (baseUrl: string) => ({ suiteId: 'default-suite', baseUrl, items: [{ testCase: authorizedTestCase('a') }] });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bh-allowed-route-'));
    file = join(dir, 'allowed-origins.json');
  });
  afterEach(async () => {
    await handle.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('needs the pairing token', async () => {
    await start();
    expect((await call('/v1/allowed-origins', { token: null })).status).toBe(401);
    expect((await call('/v1/allowed-origins', { body: { origin: 'https://a.test' }, token: 'wrong' })).status).toBe(401);
  });

  it('lets only the paired extension change the list; the token alone may only read it', async () => {
    await start();
    expect((await call('/v1/allowed-origins', { asExtension: false })).status).toBe(200);
    expect((await call('/v1/allowed-origins', { body: { origin: 'https://a.test' }, asExtension: false })).status).toBe(403);
    expect((await call('/v1/allowed-origins/remove', { body: { origin: 'https://a.test' }, asExtension: false })).status).toBe(403);
    expect(existsSync(file)).toBe(false);
  });

  it('allows an address at once, with no restart, and the next suite run is accepted', async () => {
    await start();
    const before = await call('/v1/suites', { body: suite('https://www.saucedemo.com') });
    expect(before.status).toBe(403);

    const added = await call('/v1/allowed-origins', { body: { origin: 'https://www.saucedemo.com/inventory.html' } });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ origin: 'https://www.saucedemo.com', added: true, origins: [{ origin: 'https://www.saucedemo.com', source: 'saved' }] });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ origins: ['https://www.saucedemo.com'] });

    expect((await call('/v1/suites', { body: suite('https://www.saucedemo.com') })).status).toBe(202);
    const health = await (await call('/v1/health')).json();
    expect(health.allowedOrigins).toContain('https://www.saucedemo.com');
  });

  it('removes a saved address and refuses it again', async () => {
    await start();
    await call('/v1/allowed-origins', { body: { origin: 'https://a.test' } });
    const removed = await call('/v1/allowed-origins/remove', { body: { origin: 'https://a.test' } });
    expect(await removed.json()).toMatchObject({ removed: true, origins: [] });
    expect((await call('/v1/suites', { body: suite('https://a.test') })).status).toBe(403);
  });

  it('keeps saved addresses across a restart', async () => {
    await start();
    await call('/v1/allowed-origins', { body: { origin: 'https://a.test' } });
    await handle.close();
    await start();
    expect((await (await call('/v1/allowed-origins')).json()).origins).toEqual([{ origin: 'https://a.test', source: 'saved' }]);
  });

  it('shows installer origins as startup and does not remove them', async () => {
    await start(['https://installed.test']);
    expect((await (await call('/v1/allowed-origins')).json()).origins).toEqual([{ origin: 'https://installed.test', source: 'startup' }]);
    const res = await call('/v1/allowed-origins/remove', { body: { origin: 'https://installed.test' } });
    expect(res.status).toBe(409);
    expect((await call('/v1/suites', { body: suite('https://installed.test') })).status).toBe(202);
  });

  it('deep scans any page of an allowed site, not only the routes of the demo app', async () => {
    await start(['https://installed.test']);
    const res = await call('/v1/scans', { body: { requestId: 'r1', mode: 'deep', domainProfileId: 'generic', targetUrl: 'https://installed.test/master-hub', checkInteractions: false, maxPages: 1, maxDepth: 1 } });
    expect(await res.json()).not.toHaveProperty('error');
    expect(res.status).toBeLessThan(300);
  });

  it('refuses a body that is not an address', async () => {
    await start();
    for (const origin of ['', 'not a url', 'ftp://a.test', 'https://*.a.test', 5]) {
      expect((await call('/v1/allowed-origins', { body: { origin } })).status).toBe(400);
    }
    expect((await call('/v1/allowed-origins', { body: {} })).status).toBe(400);
  });
});

describe('health fingerprint', () => {
  it('reports its build, its process id and whether it is busy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bh-health-'));
    const handle = await startScanCompanionServer({ port: 0, pairingToken: 'secret-token', allowedExtensionOrigin: EXT, buildId: 'build-xyz', allowedOriginsFile: join(dir, 'a.json'), runsDir: join(dir, 'runs'), authDir: join(dir, 'auth') });
    try {
      const res = await fetch(`${handle.baseUrl}/v1/health`, { headers: { Authorization: 'Bearer secret-token', 'X-Bhramastra-Extension-Origin': EXT } });
      expect(await res.json()).toMatchObject({ ok: true, buildId: 'build-xyz', pid: process.pid, busy: false, capabilities: ['table-checks', 'closed-shadow', 'pdf-checks', 'long-recordings', 'pointer-gestures', 'api-workbench'] });
    } finally {
      await handle.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

