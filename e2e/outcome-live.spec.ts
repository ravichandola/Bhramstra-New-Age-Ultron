import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const PENDING_KEY = 'bhramastra:pendingLiveEvents';
const LIVE_KEY = 'bhramastra:liveCapture';

async function serve(handler: (url: string) => string) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(handler(req.url ?? '/'));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

// The button lives in a cross-origin iframe and shows its message only after a slow "API call".
const FRAME = `<button id="go" onclick="setTimeout(()=>{const a=document.createElement('div');a.setAttribute('role','alert');a.id='msg';a.textContent='Saved';document.body.append(a)},1200)">Save</button>`;

test('outcome from a cross-origin iframe is flushed on demand and a slow response is still caught', async () => {
  const frameSite = await serve(() => FRAME);
  const appSite = await serve(() => `<h1>app</h1><iframe id="f" src="http://localhost:${frameSite.port}/"></iframe>`);
  const appOrigin = `http://127.0.0.1:${appSite.port}`;

  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    await page.goto(`${appOrigin}/`);
    const tabId = await sw.evaluate(async (origin) => (await chrome.tabs.query({ url: `${origin}/*` }))[0]!.id!, appOrigin);
    await sw.evaluate(
      async ({ key, tabId, origin }) => {
        await chrome.storage.local.set({
          [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 },
        });
      },
      { key: LIVE_KEY, tabId, origin: appOrigin }
    );
    // Content scripts read the binding when they start, so reload to pick up the recording.
    await page.reload();
    const frame = page.frameLocator('#f');
    await frame.locator('#go').waitFor();
    await page.waitForTimeout(500);

    const pending = () =>
      sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY);
    const outcomes = async () => (await pending()).filter((e) => e.kind === 'outcome');

    // 1) Slow response: the message appears ~1.2s after the click, later than the old fixed 700ms wait.
    await frame.locator('#go').click();
    await expect.poll(async () => (await outcomes()).length, { timeout: 8000 }).toBe(1);
    expect((await outcomes())[0].outcome.appeared).toEqual([expect.objectContaining({ role: 'alert', text: 'Saved' })]);

    // 2) Stop right after a click: ask every frame to flush, like the panel does before Stop.
    await sw.evaluate(async (key) => chrome.storage.local.set({ [key]: [] }), PENDING_KEY);
    await page.reload();
    await frame.locator('#go').waitFor();
    await page.waitForTimeout(500);
    await frame.locator('#go').click();
    await page.waitForTimeout(1300); // alert (at ~1.2s) is in the DOM, but the 350ms quiet window has not closed yet
    await sw.evaluate(async (tabId) => {
      const frames = (await chrome.webNavigation.getAllFrames({ tabId })) ?? [];
      await Promise.allSettled(frames.map((f) => chrome.tabs.sendMessage(tabId, { type: 'BHRAMASTRA_FLUSH_OUTCOMES' }, { frameId: f.frameId })));
    }, tabId);
    const flushed = await outcomes();
    expect(flushed.length).toBeGreaterThanOrEqual(1);
    expect(flushed[0].outcome.appeared[0]).toMatchObject({ text: 'Saved' });
  } finally {
    await context.close();
    await appSite.close();
    await frameSite.close();
  }
});
