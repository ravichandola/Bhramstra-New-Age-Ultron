import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const PENDING_KEY = 'bhramastra:pendingLiveEvents';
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
      sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY);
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
