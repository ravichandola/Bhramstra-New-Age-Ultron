import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

// Live extension: captures that need a real browser (closed shadow roots through chrome.dom, :hover rules,
// press-only options, lists that render while scrolling). Needs `pnpm build` (loads ../dist).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');

const PAGE = `<!doctype html><title>gaps</title>
<style>.act{visibility:hidden}.line:hover .act{visibility:visible}</style>
<div id="pay" style="display:inline-block"></div>
<div role="listbox"><div role="option" id="india">India</div></div>
<div class="line" style="width:300px">Draft <span class="act"><button>Remove</button></span></div>
<table><tbody><tr><td>INV-1</td><td><button>Edit</button></td></tr><tr><td>INV-2</td><td><button id="edit2">Edit</button></td></tr></tbody></table>
<div id="note" contenteditable="true" aria-label="Note" style="border:1px solid;width:300px"></div>
<div id="list" style="height:80px;overflow:auto"><div style="height:600px"></div></div>
<script>
document.getElementById('pay').attachShadow({ mode: 'closed' }).innerHTML = '<button>Pay now</button>';
document.getElementById('india').addEventListener('pointerdown', (e) => e.target.parentElement.remove());
const list = document.getElementById('list');
list.addEventListener('scroll', () => { if (!document.getElementById('row9')) list.insertAdjacentHTML('beforeend', '<button id="row9">Row 9</button>'); });
</script>`;

test('closed shadow, press-only option, hover reveal, table row, rich text and a scrolled list are recorded', async () => {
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
      async ({ tabId, origin }) => {
        await chrome.storage.local.set({ 'bhramastra:liveCapture': { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 } });
      },
      { tabId, origin }
    );
    await page.reload();
    await page.waitForTimeout(500);

    await page.locator('#pay').click();
    await page.locator('#india').click();
    await page.locator('.line').hover();
    await page.getByRole('button', { name: 'Remove' }).click();
    await page.locator('#edit2').click();
    await page.locator('#note').click();
    await page.keyboard.type('call back tomorrow');
    await page.locator('#list').evaluate((el) => { el.scrollTop = 500; });
    await page.locator('#row9').click();

    const actions = async () => (await sw.evaluate(async () => ((await chrome.storage.local.get('bhramastra:pendingLiveEvents'))['bhramastra:pendingLiveEvents'] as any[] | undefined) ?? []))
      .filter((e) => e.kind === 'action').map((e) => e.payload);
    await expect.poll(async () => (await actions()).some((a) => a.label.includes('Row 9')), { timeout: 5000 }).toBe(true);
    const all = await actions();
    const find = (text: string) => all.find((a) => a.label.includes(text));

    expect(find('Pay now')).toMatchObject({ locator: { closedShadow: true, selector: 'role=button[name="Pay now"]' } });
    expect(find('Pay now').position).toBeUndefined();
    // The removed option is written before the next step, however fast that one comes.
    expect(all.findIndex((a) => a.label.includes('India'))).toBeLessThan(all.findIndex((a) => a.kind === 'hover'));
    expect(find('India')).toBeTruthy();
    expect(all.findIndex((a) => a.kind === 'hover')).toBeLessThan(all.findIndex((a) => a.label.includes('"Remove"')));
    expect(all.some((a) => a.selector.includes(':text-is("INV-2")'))).toBe(true);
    expect(find('call back tomorrow')).toMatchObject({ kind: 'input', inputValue: 'call back tomorrow' });
    expect(find('Row 9').scrollReveal).toMatchObject({ container: '#list' });
  } finally {
    await context.close();
    server.close();
  }
});
