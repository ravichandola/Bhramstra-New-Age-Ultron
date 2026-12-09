import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

// Live extension: native dialogs are recorded with the user's answer, and the page keeps its own
// alert/confirm whenever Bhramastra is not recording. Needs `pnpm build` (loads ../dist).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const PENDING_KEY = 'bhramastra:pendingLiveEvents';
const LIVE_KEY = 'bhramastra:liveCapture';

const PAGE = `<!doctype html><title>dialogs</title><button id="del">Delete</button><p id="out">-</p>
<script>document.getElementById('del').onclick=()=>{ document.getElementById('out').textContent = confirm('Delete order 42?') ? 'deleted' : 'kept'; };</script>`;

test('a confirm answered with Cancel is recorded on its step; outside a recording the page functions stay native', async () => {
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    const isNative = () => page.evaluate(() => /\[native code\]/.test(Function.prototype.toString.call(window.confirm)));
    await page.goto(`${origin}/`);
    await page.waitForTimeout(500);
    expect(await isNative()).toBe(true);

    const tabId = await sw.evaluate(async (o) => (await chrome.tabs.query({ url: `${o}/*` }))[0]!.id!, origin);
    await sw.evaluate(
      async ({ key, tabId, origin }) => {
        await chrome.storage.local.set({ [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 } });
      },
      { key: LIVE_KEY, tabId, origin }
    );
    await page.reload();
    await expect.poll(isNative, { timeout: 5000 }).toBe(false);

    page.once('dialog', (d) => void d.dismiss());
    await page.click('#del');
    await expect(page.locator('#out')).toHaveText('kept');
    const pending = () => sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY);
    await expect.poll(async () => (await pending()).filter((e) => e.kind === 'actionEvent').length, { timeout: 5000 }).toBe(1);
    const events = await pending();
    const click = events.find((e) => e.kind === 'action' && e.payload.kind === 'click');
    const dialog = events.find((e) => e.kind === 'actionEvent');
    expect(dialog.actionId).toBe(click.payload.id);
    expect(dialog.event).toEqual({ kind: 'dialog', dialog: { type: 'confirm', message: 'Delete order 42?', accepted: false } });

    // Stop: the content script switches the hooks off and the page gets its own confirm back.
    await sw.evaluate(async (tabId) => chrome.tabs.sendMessage(tabId, { type: 'BHRAMASTRA_SET_RECORDING', recordingId: null }), tabId);
    await expect.poll(isNative, { timeout: 5000 }).toBe(true);
  } finally {
    await context.close();
    server.close();
  }
});
