import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');

const PAGE = `<!doctype html><title>cp</title>
<button data-testid="ok">Pay now</button>
<button data-testid="off" disabled>Locked</button>
<button data-testid="aria-off" aria-disabled="true">Aria locked</button>
<fieldset disabled><button data-testid="in-fieldset">Nested</button></fieldset>
<div data-testid="gone" style="display:none">secret</div>
<div data-testid="invisible" style="visibility:hidden">ghost</div>
<p data-testid="order">Order   #42  confirmed</p>`;

test('live checkpoint evaluation agrees with the exported Playwright assertions', async () => {
  const server = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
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

    const evaluate = async (kind: string, testId: string | null, expectedValue = '', requireExists?: boolean) => {
      const steps = testId ? [{ kind: 'testId', value: testId }] : undefined;
      return sw.evaluate(
        async (a) => {
          // The content script registers its listener shortly after document_idle.
          for (let i = 0; i < 20; i += 1) {
            try {
              return await chrome.tabs.sendMessage(a.tabId, { type: 'BHRAMASTRA_EVALUATE_CHECKPOINT', kind: a.kind, selector: '', steps: a.steps, expectedValue: a.expectedValue, requireExists: a.requireExists }, { frameId: 0 });
            } catch { await new Promise((r) => setTimeout(r, 250)); }
          }
          throw new Error('content script never answered');
        },
        { tabId, kind, steps, expectedValue, requireExists }
      ) as Promise<{ status: string; actualValue: string }>;
    };

    const cases: Array<[string, string | null, string, 'pass' | 'fail', boolean?]> = [
      ['enabled', 'ok', '', 'pass'],
      ['enabled', 'off', '', 'fail'],
      ['enabled', 'aria-off', '', 'fail'],
      ['enabled', 'in-fieldset', '', 'fail'],
      ['hidden', 'gone', '', 'pass'],
      ['hidden', 'invisible', '', 'pass'],
      ['hidden', 'never-rendered', '', 'fail'],
      ['hidden', 'never-rendered', '', 'fail', true],
      ['hidden', 'never-rendered', '', 'pass', false],
      ['hidden', 'ok', '', 'fail'],
      ['visible', 'invisible', '', 'fail'],
      ['visible', 'ok', '', 'pass'],
      ['text_contains', 'order', 'Order #42', 'pass'],
      ['text_contains', 'order', 'refunded', 'fail'],
      ['text_equals', 'order', 'Order #42', 'fail'],
    ];
    for (const [kind, testId, value, want, requireExists] of cases) {
      const got = await evaluate(kind, testId, value, requireExists);
      expect(got.status, `${kind} on ${testId} (${got.actualValue})`).toBe(want);
    }
  } finally {
    await context.close();
    server.close();
  }
});
