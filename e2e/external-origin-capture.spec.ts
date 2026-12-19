import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import { pendingEvents } from './pendingEvents';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const LIVE_KEY = 'bhramastra:liveCapture';

type Handler = (url: string) => string | undefined;
async function serve(handler: Handler) {
  const server = http.createServer((req, res) => {
    const body = handler(req.url ?? '/');
    res.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body ?? 'not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { origin: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

// localhost and 127.0.0.1 are different origins, which gives us a second "site" on one machine.
async function serveLocalhost(handler: Handler) {
  const s = await serve(handler);
  return { ...s, origin: s.origin.replace('127.0.0.1', 'localhost') };
}

test('extension captures page, frame and nested-frame departures from the app origin', async () => {
  const external = await serveLocalhost((u) => (u.startsWith('/leaf') ? '<h1>third-party leaf</h1>' : u.startsWith('/landing') ? '<h1>external landing</h1>' : undefined));
  const app = await serve((u) => {
    if (u === '/' ) return '<h1>app</h1>';
    // app -> same-origin frame -> external frame (two levels deep)
    if (u === '/nested') return '<h1>nested</h1><iframe src="/mid"></iframe>';
    if (u === '/mid') return `<h2>mid</h2><iframe src="${external.origin}/leaf"></iframe>`;
    if (u === '/direct') return `<h1>direct</h1><iframe src="${external.origin}/leaf?direct"></iframe>`;
    return undefined;
  });

  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');

    const page = await context.newPage();
    await page.goto(`${app.origin}/`);
    const tabId = await sw.evaluate(async (origin) => (await chrome.tabs.query({ url: `${origin}/*` }))[0]!.id!, app.origin);
    await sw.evaluate(
      async ({ key, tabId, origin }) => {
        await chrome.storage.local.set({
          [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 },
        });
      },
      { key: LIVE_KEY, tabId, origin: app.origin }
    );
    const pending = async () =>
      pendingEvents(sw);
    const externals = async () => (await pending()).filter((e) => e.kind === 'external');

    // 1) Nested frame: app -> /mid (same origin) -> external /leaf
    await page.goto(`${app.origin}/nested`);
    await expect.poll(externals, { timeout: 10_000 }).toEqual(
      expect.arrayContaining([expect.objectContaining({ origin: external.origin, frame: true })])
    );

    // 2) Direct external iframe
    await page.goto(`${app.origin}/direct`);
    await expect.poll(async () => (await externals()).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

    // 3) Main-frame departure: the page itself goes to the other origin
    await page.goto(`${external.origin}/landing`);
    await expect
      .poll(async () => (await externals()).some((e) => e.origin === external.origin && !e.frame), { timeout: 10_000 })
      .toBe(true);

    // Same-origin frame commits must never be reported as external.
    expect((await externals()).every((e) => e.origin === external.origin)).toBe(true);
  } finally {
    await context.close();
    await app.close();
    await external.close();
  }
});

// A tab that goes to an ordinary other site (not a sign-in or payment provider), like example.com -> Wikipedia.
const PREFS_KEY = 'bhramastra:recorderPrefs';
const SITE_PAGE = '<!doctype html><title>other site</title><button id="menu">Main menu</button><a id="talk" href="/talk">Talk</a>';

async function recordOnApp(recordOtherSites: boolean | undefined) {
  const site = await serveLocalhost((u) => (u.startsWith('/talk') ? '<h1>talk</h1><button id="menu">Main menu</button>' : u === '/' ? SITE_PAGE : undefined));
  const app = await serve((u) => (u === '/' ? '<h1>app</h1>' : undefined));
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  await page.goto(`${app.origin}/`);
  const tabId = await sw.evaluate(async (origin) => (await chrome.tabs.query({ url: `${origin}/*` }))[0]!.id!, app.origin);
  await sw.evaluate(
    async ({ key, prefsKey, tabId, origin, prefs }) => {
      if (prefs !== undefined) await chrome.storage.local.set({ [prefsKey]: { recordOtherSites: prefs } });
      await chrome.storage.local.set({ [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 } });
    },
    { key: LIVE_KEY, prefsKey: PREFS_KEY, tabId, origin: app.origin, prefs: recordOtherSites }
  );
  const close = async () => {
    await context.close();
    await app.close();
    await site.close();
  };
  return { page, sw, app, site, close };
}

test('keeps recording on another site when the setting is on', async () => {
  const { page, sw, site, close } = await recordOnApp(true);
  try {
    await page.goto(`${site.origin}/`);
    await page.waitForTimeout(800);
    await page.click('#menu');
    await page.click('#talk');
    await expect
      .poll(async () => (await pendingEvents(sw)).filter((e) => e.kind === 'action' && e.payload.kind === 'click' && e.payload.pageOrigin === site.origin).length, { timeout: 10_000 })
      .toBe(2);
    const events = await pendingEvents(sw);
    const actions = events.filter((e) => e.kind === 'action').map((e) => e.payload);
    expect(actions.every((a) => a.pageFlow === 'site' || a.kind === 'navigation')).toBe(true);
    expect(events.some((e) => e.kind === 'external' && e.origin === site.origin && e.followed === 'site')).toBe(true);
    // The first page of the site is a step of its own, with the site's origin, so a replay can open it.
    expect(actions.some((a) => a.kind === 'navigation' && a.pageOrigin === site.origin && a.pageFlow === 'site')).toBe(true);
  } finally {
    await close();
  }
});

test('records nothing on another site when the setting is off', async () => {
  const { page, sw, site, close } = await recordOnApp(false);
  try {
    await page.goto(`${site.origin}/`);
    await page.waitForTimeout(800);
    await page.click('#menu');
    await page.waitForTimeout(800);
    const events = await pendingEvents(sw);
    expect(events.some((e) => e.kind === 'external' && e.origin === site.origin && !e.followed)).toBe(true);
    expect(events.filter((e) => e.kind === 'action' && e.payload.kind === 'click')).toEqual([]);
  } finally {
    await close();
  }
});

test('stopping a site ends its steps, and the site is not followed again', async () => {
  const { page, sw, site, close } = await recordOnApp(true);
  try {
    await page.goto(`${site.origin}/`);
    await page.waitForTimeout(800);
    await page.click('#menu');
    await expect.poll(async () => (await pendingEvents(sw)).some((e) => e.kind === 'action' && e.payload.kind === 'click' && e.payload.pageOrigin === site.origin), { timeout: 10_000 }).toBe(true);

    // The panel is an extension page: it asks the background to stop the site.
    const extensionId = new URL(sw.url()).host;
    const panel = await page.context().newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    const stopAt = Date.now();
    const reply = await panel.evaluate((origin) => chrome.runtime.sendMessage({ type: 'BHRAMASTRA_UNFOLLOW_ORIGIN', recordingId: 'rec1', origin }), site.origin);
    expect(reply).toMatchObject({ ok: true });
    await panel.close();

    const binding = await sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key] as any, LIVE_KEY);
    expect(binding.followOrigins ?? []).not.toContain(site.origin);
    expect(binding.skipOrigins).toContain(site.origin);

    // The same site again, even after a new page load: nothing is recorded and it is not followed again.
    await page.bringToFront();
    await page.reload();
    await page.waitForTimeout(800);
    await page.click('#menu');
    await page.waitForTimeout(1000);
    const after = (await pendingEvents(sw)).filter((e) => e.kind === 'action' && e.payload.timestamp >= stopAt && e.payload.pageOrigin === site.origin);
    expect(after).toEqual([]);
    const bindingAfter = await sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key] as any, LIVE_KEY);
    expect(bindingAfter.followOrigins ?? []).not.toContain(site.origin);
  } finally {
    await close();
  }
});

test('a page cannot stop a site', async () => {
  const { page, sw, site, close } = await recordOnApp(true);
  try {
    await page.goto(`${site.origin}/`);
    await page.waitForTimeout(800);
    await page.click('#menu');
    await expect.poll(async () => (await pendingEvents(sw)).some((e) => e.kind === 'action' && e.payload.pageOrigin === site.origin), { timeout: 10_000 }).toBe(true);
    // A page script has no chrome.runtime to message the extension with; a content script is refused by sender.
    const hasRuntime = await page.evaluate(() => typeof (globalThis as any).chrome?.runtime?.sendMessage === 'function');
    expect(hasRuntime).toBe(false);
    const binding = await sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key] as any, LIVE_KEY);
    expect(binding.followOrigins).toContain(site.origin);
  } finally {
    await close();
  }
});
