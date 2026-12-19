import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import { buildPlaywrightSpec } from '../src/services/exportService';
import { pendingEvents } from './pendingEvents';

// A recording that goes to another site and comes back, recorded by the real extension and replayed as the exported spec.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, '../dist');
const LIVE_KEY = 'bhramastra:liveCapture';
const PREFS_KEY = 'bhramastra:recorderPrefs';
const run = promisify(execFile);

type Handler = (url: string) => string | undefined;
async function serve(handler: Handler, host: '127.0.0.1' | 'localhost') {
  const server = http.createServer((req, res) => {
    const body = handler(req.url ?? '/');
    res.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body ?? 'not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { origin: `http://${host}:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

async function runExported(spec: string, name: string, baseUrl: string) {
  const dir = path.join(process.cwd(), '.replay-tmp', `osr-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'exported.spec.ts'), spec);
  writeFileSync(path.join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test'; export default defineConfig({ testDir: '.', timeout: 30000, use: { headless: true } });`);
  try {
    await run('pnpm', ['exec', 'playwright', 'test', '--config', path.join(dir, 'playwright.config.ts')], { env: { ...process.env, BASE_URL: baseUrl }, encoding: 'utf8' });
    return { passed: true, output: '' };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { passed: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

test('a recording that goes to another site and back replays and passes', async () => {
  test.setTimeout(120_000);
  // localhost and 127.0.0.1 are different origins, which gives us a second site on one machine.
  const site = await serve((u) => (u === '/' ? '<!doctype html><title>other site</title><button id="menu">Main menu</button>' : undefined), 'localhost');
  const app = await serve((u) => {
    if (u === '/') return `<!doctype html><title>app</title><h1>app</h1><a id="go" href="PLACEHOLDER">Visit the other site</a>`.replace('PLACEHOLDER', `${site.origin}/`);
    if (u === '/back') return '<!doctype html><title>back</title><p data-testid="state">back home</p>';
    return undefined;
  }, '127.0.0.1');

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
      async ({ key, prefsKey, tabId, origin }) => {
        await chrome.storage.local.set({ [prefsKey]: { recordOtherSites: true } });
        await chrome.storage.local.set({ [key]: { recordingId: 'rec1', tabId, sessionTabIds: [tabId], allowedOrigin: origin, status: 'recording', startedAt: 1 } });
      },
      { key: LIVE_KEY, prefsKey: PREFS_KEY, tabId, origin: app.origin }
    );
    const recorded = async () => (await pendingEvents(sw)).filter((e) => e.kind === 'action').map((e) => e.payload);

    // The link on the app takes the tab to the other site; click there; then type the app's address again.
    await page.waitForTimeout(800);
    await page.click('#go');
    await page.waitForURL(`${site.origin}/`);
    await page.waitForTimeout(800);
    await page.click('#menu');
    await expect.poll(async () => (await recorded()).some((a) => a.kind === 'click' && a.pageOrigin === site.origin && a.pageFlow === 'site'), { timeout: 10_000 }).toBe(true);
    // Long enough that the typed address is not taken for the result of the click before it.
    await page.waitForTimeout(5500);
    await page.goto(`${app.origin}/back`);
    await expect.poll(async () => (await recorded()).some((a) => a.kind === 'navigation' && !a.pageOrigin && /\/back/.test(a.label)), { timeout: 10_000 }).toBe(true);

    const payloads = await recorded();
    expect(payloads.some((a) => a.kind === 'navigation' && a.pageOrigin === site.origin && a.pageFlow === 'site')).toBe(true);
    const actions: any[] = payloads.map((p, i) => ({ ...p, sessionId: 's', step: i + 1 }));
    const last = actions[actions.length - 1]!.timestamp as number;
    const check: any = {
      id: 'c1', sessionId: 's', kind: 'text_equals', selector: '#x', expectedValue: 'back home', actualValue: 'back home', status: 'pass', createdAt: last + 500,
      locator: { version: 1, selector: '', selectedId: 'c0', frames: [], documentId: 'd', candidates: [{ id: 'c0', steps: [{ kind: 'testId', value: 'state' }], matchCount: 1, fragile: false, reason: '' }] },
    };
    actions.push({ id: 'cp1', sessionId: 's', step: actions.length + 1, kind: 'checkpoint', label: 'cp', timestamp: check.createdAt, selector: check.selector, durationMs: 0, result: 'Passed' });

    const spec = buildPlaywrightSpec({ id: 's', origin: app.origin, targetLabel: 'Other site', entryRoute: '/' } as any, actions, [check]);
    expect(spec).toContain(JSON.stringify(site.origin));
    const result = await runExported(spec, 'back-and-forth', app.origin);
    expect(result.output).toBe('');
    expect(result.passed).toBe(true);
  } finally {
    await context.close();
    await app.close();
    await site.close();
  }
});
