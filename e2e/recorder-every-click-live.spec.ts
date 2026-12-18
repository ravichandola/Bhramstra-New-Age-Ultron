import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

// Live extension: every trusted click on a custom control becomes a step, and blank areas, selections and drags do
// not. Needs `pnpm build` (loads ../dist). The page has 8 meaningful gestures and 4 kinds of noise.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const PENDING_KEY = 'bhramastra:pendingLiveEvents';
const LIVE_KEY = 'bhramastra:liveCapture';
const LONG = 'This is a long paragraph of text that nobody would call a control, and a person may select it by dragging across it. '.repeat(2);

const PAGE = `<!doctype html><title>every click</title>
<style>body{font:14px sans-serif;margin:16px} .box{display:inline-block;padding:8px;margin:4px;border:1px solid #888} #blank{height:120px;border:1px dashed #ccc}</style>
<div class="box toggle" id="toggle">Dark mode</div>
<div class="box" id="analytics" style="cursor:pointer">Track me</div>
<table><tbody><tr id="row"><td>Asha</td><td>Admin</td></tr></tbody></table>
<div class="box card" id="card"><p>Premium plan</p></div>
<span class="box" aria-label="Close panel" id="closer"><svg width="16" height="16" id="icon"><circle cx="8" cy="8" r="6"/></svg></span>
<p class="box" id="plain">Welcome back</p>
<div class="box" id="dbl" style="cursor:pointer">Open item</div>
<p class="box" id="stopper">Stopped here</p>
<p id="long">${LONG}</p>
<div class="box" id="drag" style="cursor:pointer">Drag handle</div>
<div id="blank"></div>
<script>document.getElementById('stopper').addEventListener('click', e => e.stopPropagation());</script>`;

test('records the 8 meaningful gestures with their confidence and none of the noise', async () => {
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
    await page.goto(`${origin}/`);
    const tabId = await sw.evaluate(async (o) => (await chrome.tabs.query({ url: `${o}/*` }))[0]!.id!, origin);
    await sw.evaluate(
      async ({ key, tabId, origin }) => {
        await chrome.storage.local.set({ [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 } });
      },
      { key: LIVE_KEY, tabId, origin }
    );
    await page.reload();
    await page.waitForTimeout(800);

    // The meaningful gestures.
    await page.click('#toggle');
    await page.click('#analytics');
    await page.click('#row');
    await page.click('#card');
    await page.click('#icon');
    await page.click('#plain');
    await page.dblclick('#dbl');
    await page.click('#stopper');

    // Noise: a blank area, text selected by dragging, a triple-click on a paragraph, and a drag.
    await page.click('#blank');
    const long = (await page.locator('#long').boundingBox())!;
    await page.mouse.move(long.x + 5, long.y + 5);
    await page.mouse.down();
    await page.mouse.move(long.x + 300, long.y + 8, { steps: 6 });
    await page.mouse.up();
    await page.click('#long', { clickCount: 3 });
    const drag = (await page.locator('#drag').boundingBox())!;
    await page.mouse.move(drag.x + 10, drag.y + 10);
    await page.mouse.down();
    await page.mouse.move(drag.x + 120, drag.y + 60, { steps: 6 });
    await page.mouse.up();

    const pending = () => sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY);
    // A double-click is a click then a double-click step (the exporter collapses the pair), so 8 gestures make 9 steps.
    await expect.poll(async () => (await pending()).filter((e) => e.kind === 'action' && e.payload.kind === 'click').length, { timeout: 8000 }).toBeGreaterThanOrEqual(9);
    await page.waitForTimeout(500);
    const steps = (await pending()).filter((e) => e.kind === 'action' && e.payload.kind === 'click').map((e) => e.payload);
    expect(steps).toHaveLength(9);
    const by = (text: string) => steps.filter((s) => s.label.includes(text));
    expect(by('Dark mode')[0].inferred).toMatchObject({ confidence: 'likely', signals: ['hint'] });
    expect(by('Track me')[0].inferred).toMatchObject({ confidence: 'likely', signals: ['pointer'] });
    expect(by('Asha')[0].inferred).toMatchObject({ confidence: 'likely', signals: ['row'] });
    expect(by('Premium plan')[0].inferred).toMatchObject({ confidence: 'likely', signals: ['hint'] });
    expect(by('Close panel')[0].inferred).toMatchObject({ confidence: 'likely', signals: ['icon'] });
    expect(by('Welcome back')[0].inferred).toMatchObject({ confidence: 'unsure' });
    expect(by('Open item').map((s) => s.label.startsWith('Double-click'))).toEqual([false, true]);
    expect(by('Open item')[1].inferred).toMatchObject({ confidence: 'likely', signals: ['pointer'] });
    expect(by('Stopped here')[0].inferred).toMatchObject({ confidence: 'likely', signals: ['handled'] });
    expect(steps.some((s) => s.label.includes('Drag handle') || s.label.includes('long paragraph'))).toBe(false);
  } finally {
    await context.close();
    server.close();
  }
});
