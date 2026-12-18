import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import { KANBAN } from './fixtures-kanban';

// Live extension: what the recorder captures beyond plain clicks. Native dialogs are recorded with the user's answer, and the page keeps its own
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

const BOARD = `<!doctype html><title>board</title>
<div data-testid="todo"><div data-testid="card" draggable="true">Fix login</div></div>
<div data-testid="done" style="min-height:80px;border:1px solid">Done</div><p id="out">-</p>
<script>
document.querySelector('[data-testid=card]').addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'c'));
const done = document.querySelector('[data-testid=done]');
done.addEventListener('dragover', (e) => e.preventDefault());
done.addEventListener('drop', (e) => { e.preventDefault(); done.appendChild(document.querySelector('[data-testid=card]')); });
</script>`;

test('a drag and drop and a Cmd/Ctrl shortcut are recorded as replayable steps', async () => {
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(BOARD); });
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
    await page.waitForTimeout(500);
    await page.getByTestId('card').dragTo(page.getByTestId('done'));
    await page.locator('#out').click();
    await page.keyboard.press('ControlOrMeta+K');
    const actions = async () => ((await sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY)))
      .filter((e) => e.kind === 'action').map((e) => e.payload);
    await expect.poll(async () => (await actions()).some((a) => /^Press ControlOrMeta\+K in "/.test(a.label)), { timeout: 5000 }).toBe(true);
    const drag = (await actions()).find((a) => a.dropTarget);
    expect(drag.label).toMatch(/^Drag "Fix login"/);
    expect(drag.locator.candidates.find((c: any) => c.id === drag.locator.selectedId).steps).toEqual([{ kind: 'testId', value: 'card' }]);
    expect(drag.dropTarget.locator.candidates.find((c: any) => c.id === drag.dropTarget.locator.selectedId).steps).toEqual([{ kind: 'testId', value: 'done' }]);
  } finally {
    await context.close();
    server.close();
  }
});

test('a drag on a board that follows the mouse is recorded with its drop point; selecting text is not a drag', async () => {
  const page2 = KANBAN.replace('<p data-testid="order">-</p>', '<p data-testid="order">-</p><p id="prose">Some plain text to select with the mouse</p>');
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page2); });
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
    await page.waitForTimeout(500);
    // A hand: press on "Fix login", move, release on the top part of "Ship".
    const from = (await page.getByTestId('card-b').boundingBox())!;
    const to = (await page.getByTestId('card-c').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height * 0.25, { steps: 15 });
    await page.mouse.up();
    await expect(page.getByTestId('order')).toHaveText('Fix login > Ship');
    // Selecting text by dragging is not a drag step.
    const prose = (await page.locator('#prose').boundingBox())!;
    await page.mouse.move(prose.x + 2, prose.y + prose.height / 2);
    await page.mouse.down();
    await page.mouse.move(prose.x + prose.width - 2, prose.y + prose.height / 2, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(500);

    const actions = ((await sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY)))
      .filter((e) => e.kind === 'action').map((e) => e.payload);
    const drags = actions.filter((a) => a.dropTarget);
    expect(drags).toHaveLength(1);
    expect(drags[0].dropTarget.mode).toBe('mouse');
    expect(drags[0].locator.candidates.find((c: any) => c.id === drags[0].locator.selectedId).steps).toEqual([{ kind: 'testId', value: 'card-b' }]);
    expect(drags[0].dropTarget.locator.candidates.find((c: any) => c.id === drags[0].dropTarget.locator.selectedId).steps).toEqual([{ kind: 'testId', value: 'card-c' }]);
    expect(drags[0].dropTarget.position.y).toBeLessThan(0.5);
    // The browser's follow-up click is not a separate step.
    expect(actions.filter((a) => a.kind === 'click' && !a.dropTarget)).toHaveLength(0);
  } finally {
    await context.close();
    server.close();
  }
});

test('typing into a card field inside a cross-origin payment frame records a replayable frame path', async () => {
  const provider = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<input aria-label="Card number">'); });
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r));
  const providerPort = (provider.address() as { port: number }).port;
  // The app is on 127.0.0.1; the payment frame on localhost: another origin.
  const app = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<h1>Checkout</h1><iframe src="http://localhost:${providerPort}/card"></iframe><button>Pay</button>`); });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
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
    const card = page.frameLocator('iframe').getByLabel('Card number');
    await card.fill('4242 4242 4242 4242');
    await page.getByRole('button', { name: 'Pay' }).click();
    const actions = async () => ((await sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY)))
      .filter((e) => e.kind === 'action').map((e) => e.payload);
    await expect.poll(async () => (await actions()).some((a) => a.kind === 'input'), { timeout: 5000 }).toBe(true);
    const typed = (await actions()).find((a) => a.kind === 'input');
    expect(typed.locator.frames).toEqual([`iframe:is([src="http://localhost:${providerPort}"], [src^="http://localhost:${providerPort}/"], [src^="http://localhost:${providerPort}?"], [src^="http://localhost:${providerPort}#"]) >> nth=0`]);
    expect(typed.locator.unsupported).toBeUndefined();
  } finally {
    await context.close();
    app.close();
    provider.close();
  }
});

test('clicks inside srcdoc and script-made about:blank frames are recorded with a frame path', async () => {
  const app = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<h1>Host</h1><iframe id="docframe" srcdoc="<button>Inside srcdoc</button>"></iframe><div id="slot"></div>
<script>const f=document.createElement('iframe');f.id='blankframe';document.getElementById('slot').appendChild(f);f.contentDocument.body.innerHTML='<button>Inside blank</button>';</script>`);
  });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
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
    await page.frameLocator('#docframe').getByRole('button', { name: 'Inside srcdoc' }).click();
    await page.frameLocator('#blankframe').getByRole('button', { name: 'Inside blank' }).click();
    const actions = async () => ((await sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY)))
      .filter((e) => e.kind === 'action').map((e) => e.payload);
    await expect.poll(async () => (await actions()).length, { timeout: 5000 }).toBeGreaterThanOrEqual(2);
    const all = await actions();
    expect(all.find((a) => a.label.includes('Inside srcdoc')).locator.frames).toEqual(['#docframe']);
    expect(all.find((a) => a.label.includes('Inside blank')).locator.frames).toEqual(['#blankframe']);
  } finally {
    await context.close();
    app.close();
  }
});

test('the browser Back, Forward and Reload buttons are recorded as such', async () => {
  const app = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(req.url === '/b' ? '<h1>Page B</h1><button onclick="history.back()">Back by page</button>' : '<a href="/b">Go to B</a>');
  });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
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
        await chrome.storage.local.set({ [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1, lastRoute: '/' } });
      },
      { key: LIVE_KEY, tabId, origin }
    );
    // No reload to start the recorder: the session begins on a page that is already open.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(800);
    await page.getByRole('link', { name: 'Go to B' }).click();
    await page.waitForURL('**/b');
    await page.waitForTimeout(800);
    await page.goBack();
    await page.waitForTimeout(800);
    await page.goForward();
    await page.waitForTimeout(800);
    await page.reload();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Back by page' }).click();
    await page.waitForURL(`${origin}/`);
    await page.waitForTimeout(800);
    const labels = async () => ((await sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY)))
      .filter((e) => e.kind === 'action' && e.payload.kind === 'navigation').map((e) => e.payload.label as string);
    await expect.poll(async () => (await labels()).includes('Reload'), { timeout: 5000 }).toBe(true);
    const all = await labels();
    expect(all).toContain('Back → /');
    expect(all).toContain('Forward → /b');
    // The page's own Back button is the click that caused it, not a browser Back.
    expect(all.filter((l) => l.startsWith('Back'))).toHaveLength(1);
    expect(all[all.length - 1]).toBe('Navigate to /');
  } finally {
    await context.close();
    app.close();
  }
});

test('recording follows the app to its sign-in provider and back', async () => {
  let appOrigin = '';
  const provider = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<title>Acme ID</title><input aria-label="Email"><button>Continue</button><script>document.querySelector('button').onclick=()=>{ location.href='${appOrigin}/callback?code=abc&state=s1'; };</script>`);
  });
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r));
  const providerOrigin = `http://localhost:${(provider.address() as { port: number }).port}`;
  const app = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end((req.url ?? '').startsWith('/callback') ? '<p id="msg">Welcome</p><button>Open orders</button>' : `<a href="${providerOrigin}/authorize?state=s1">Sign in with Acme</a>`);
  });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  appOrigin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  const context = await chromium.launchPersistentContext('', {
    headless: false,
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    await page.goto(`${appOrigin}/`);
    const tabId = await sw.evaluate(async (o) => (await chrome.tabs.query({ url: `${o}/*` }))[0]!.id!, appOrigin);
    await sw.evaluate(
      async ({ key, tabId, origin }) => {
        await chrome.storage.local.set({ [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 } });
      },
      { key: LIVE_KEY, tabId, origin: appOrigin }
    );
    await page.reload();
    await page.waitForTimeout(500);
    await page.getByText('Sign in with Acme').click();
    await page.getByLabel('Email').waitFor();
    await page.waitForTimeout(800);
    await page.getByLabel('Email').fill('asha@example.com');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.locator('#msg').waitFor();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Open orders' }).click();
    const actions = async () => ((await sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY)))
      .filter((e) => e.kind === 'action').map((e) => e.payload);
    await expect.poll(async () => (await actions()).some((a) => a.label.includes('Open orders')), { timeout: 5000 }).toBe(true);
    const all = await actions();
    const typed = all.find((a) => a.kind === 'input');
    expect(typed).toMatchObject({ pageOrigin: providerOrigin, pageFlow: 'sign-in' });
    expect(all.find((a) => a.label.includes('Continue'))).toMatchObject({ pageOrigin: providerOrigin });
    expect(all.find((a) => a.kind === 'navigation' && a.result.includes('/callback'))?.result).toContain('code=REDACTED');
    expect(all.find((a) => a.label.includes('Open orders')).pageOrigin).toBeUndefined();
  } finally {
    await context.close();
    app.close();
    provider.close();
  }
});

// Canvas gestures: a stroke on a map and on a signature pad is recorded as one step with its path, the signature is
// marked personal, and the replay helper draws the same stroke at another window size.
const PADS = `<!doctype html><title>pads</title><body style="margin:0">
<canvas id="map" aria-label="Map" style="display:block;width:60vw;height:40vh;border:1px solid"></canvas>
<p>Signature</p><canvas id="sig" aria-label="Signature" style="display:block;width:50vw;height:20vh;border:1px solid"></canvas>
<p id="out">-</p>
<script>
for (const c of document.querySelectorAll('canvas')) {
  let down = false, last = null;
  c.addEventListener('pointerdown', (e) => { down = true; });
  c.addEventListener('pointermove', (e) => { if (down) last = e; });
  window.addEventListener('pointerup', (e) => {
    if (!down) return; down = false; const r = c.getBoundingClientRect();
    document.getElementById('out').textContent = c.id + ' ' + ((e.clientX - r.left) / r.width).toFixed(1) + ',' + ((e.clientY - r.top) / r.height).toFixed(1);
  });
}
</script>`;

async function drag(page: import('@playwright/test').Page, id: string, from: [number, number], to: [number, number]) {
  const box = (await page.locator(`#${id}`).boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 12 });
  await page.mouse.up();
}

test('a stroke on a canvas is one step with a path; a signature is personal; the helper replays it at another size', async () => {
  const server = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PADS); });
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
    await page.waitForTimeout(500);
    await drag(page, 'map', [0.2, 0.3], [0.8, 0.7]);
    await expect(page.locator('#out')).toHaveText('map 0.8,0.7');
    await drag(page, 'sig', [0.2, 0.5], [0.7, 0.2]);
    const actions = async () => ((await sw.evaluate(async (key) => ((await chrome.storage.local.get(key))[key] as any[] | undefined) ?? [], PENDING_KEY)))
      .filter((e) => e.kind === 'action' && e.payload.kind === 'click').map((e) => e.payload);
    await expect.poll(async () => (await actions()).length, { timeout: 5000 }).toBe(2);
    const [map, sig] = await actions();
    expect(map.gesture.type).toBe('path');
    expect(map.gesture.path[0].slice(0, 2)).toEqual([0.2, 0.3]);
    expect(map.gesture.path.at(-1).slice(0, 2)).toEqual([0.8, 0.7]);
    expect(map.gesture.personal).toBeUndefined();
    expect(map.position).toEqual({ x: 0.8, y: 0.7 });
    expect(sig.gesture.personal).toBe(true);

    // The replay helper, written into a spec by the exporter, at a different window size.
    const { gestureCall, gestureHelperLines } = await import('../src/services/gestureLines');
    const fs = await import('node:fs');
    const os = await import('node:os');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bhr-gesture-')), 'helpers.ts');
    fs.writeFileSync(file, ["import type { Locator } from '@playwright/test';", ...gestureHelperLines([map.gesture]), 'export { replayGesture };'].join('\n'));
    const { replayGesture } = await import(file);
    expect(gestureCall('loc', map.gesture)).toContain('replayGesture(loc,');
    const replay = await context.newPage();
    await replay.setViewportSize({ width: 700, height: 500 });
    await replay.goto(`${origin}/`);
    await replayGesture(replay.locator('#map'), map.gesture);
    await expect(replay.locator('#out')).toHaveText('map 0.8,0.7');
  } finally {
    await context.close();
    server.close();
  }
});
