import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlaywrightSpec } from '../src/services/exportService';

// Replay verification: the exported spec must actually pass when run by Playwright.
test.use({ headless: true });

const run = promisify(execFile);

const PAGE = `<!doctype html><title>t</title>
<button data-testid="add">Add to cart</button>
<p data-testid="total">Total: $5</p>
<div role="alert" aria-label="Saved" style="display:none">Saved</div>
<script>document.querySelector('[data-testid=add]').onclick=()=>{
  history.pushState({}, '', '/cart?id=1.2');
  document.querySelector('[role=alert]').style.display='block';
};</script>`;

const PAGE2 = `<!doctype html><title>t2</title>
<a data-testid="go" href="/next?x=1">Next</a>
<button data-testid="row">Row</button><p data-testid="dbl">0</p><p data-testid="ctx">no</p>
<input type="file" data-testid="file"><p data-testid="fname">none</p>
<a data-testid="docs" href="/popup" target="_blank">Docs</a>
<script>
let d=0;
document.querySelector('[data-testid=row]').ondblclick=()=>{d++;document.querySelector('[data-testid=dbl]').textContent=String(d)};
document.querySelector('[data-testid=row]').oncontextmenu=(e)=>{e.preventDefault();document.querySelector('[data-testid=ctx]').textContent='yes'};
document.querySelector('[data-testid=file]').onchange=(e)=>{document.querySelector('[data-testid=fname]').textContent=e.target.files[0].name};
</script>`;
// The same page after a redesign: the button's test id changed, its role and name did not.
const REDESIGNED = `<!doctype html><title>t</title>
<button data-testid="add-v2">Add to cart</button>
<div role="alert" aria-label="Saved" style="display:none">Saved</div>
<script>document.querySelector('button').onclick=()=>{document.querySelector('[role=alert]').style.display='block'};</script>`;
// A closed component placed away from the page's top, so a point recorded at another size would miss it.
const CLOSED = `<!doctype html><title>closed</title><p data-testid="out">idle</p>
<pay-widget id="w" style="position:absolute;left:30px;top:200px"></pay-widget>
<script>
const root = document.getElementById('w').attachShadow({ mode: 'closed' });
root.innerHTML = '<button>Pay now</button>';
root.querySelector('button').onclick = () => { document.querySelector('[data-testid=out]').textContent = 'paid'; };
</script>`;
const NEXT = `<!doctype html><title>next</title><h1 data-testid="next">Next page</h1>`;
const POPUP = `<!doctype html><title>popup</title><h1 data-testid="popup">Popup page</h1><button data-testid="popup-btn">Popup button</button>`;

let server: Server;
let baseUrl = '';
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    res.setHeader('content-type', 'text/html');
    res.end(path === '/interactions' ? PAGE2 : path === '/next' ? NEXT : path === '/closed' ? CLOSED : path === '/popup' ? POPUP : path === '/redesigned' ? REDESIGNED : PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
test.afterAll(() => { server.close();  });

const plan = (steps: unknown[]) => ({
  version: 1, selector: '', selectedId: 'c0', frames: [], documentId: 'd',
  candidates: [{ id: 'c0', steps, matchCount: 1, fragile: false, reason: '' }],
});

async function runExported(spec: string, name: string, extraEnv: Record<string, string> = {}) {
  const dir = join(process.cwd(), '.replay-tmp', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'exported.spec.ts'), spec);
  writeFileSync(join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test'; export default defineConfig({ testDir: '.', timeout: 15000, use: { headless: true } });`);
  try {
    await run('pnpm', ['exec', 'playwright', 'test', '--config', join(dir, 'playwright.config.ts')], {
      env: { ...process.env, BASE_URL: baseUrl, ...extraEnv }, encoding: 'utf8',
    });
    return { passed: true, output: '' };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { passed: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

const session: any = { id: 's', origin: baseUrl || 'http://127.0.0.1', targetLabel: 'Replay', entryRoute: '/' };
const checkpoint = (id: string, kind: string, createdAt: number, extra: Record<string, unknown>): any => ({
  id, sessionId: 's', kind, selector: '#legacy', expectedValue: '', actualValue: '', status: 'pass', createdAt, ...extra,
});
const cpAction = (step: number, c: any): any => ({
  id: `cp${step}`, sessionId: 's', step, kind: 'checkpoint', label: 'cp', timestamp: c.createdAt, selector: c.selector, durationMs: 0, result: 'Passed',
});

test('exported spec with click + URL/text/visible checkpoints passes in a real browser', async () => {
  const click: any = { id: 'a1', sessionId: 's', step: 1, kind: 'click', label: 'Add to cart', timestamp: 100, selector: '#x', durationMs: 0, result: 'Clicked', locator: plan([{ kind: 'testId', value: 'add' }]) };
  const url = checkpoint('c1', 'url_matches', 200, { expectedValue: '/cart?id=1.2' });
  const visible = checkpoint('c2', 'visible', 210, { locator: plan([{ kind: 'role', role: 'alert', name: 'Saved' }]) });
  const text = checkpoint('c3', 'text_equals', 220, { expectedValue: 'Total: $5', locator: plan([{ kind: 'testId', value: 'total' }]) });
  const spec = buildPlaywrightSpec({ ...session, origin: baseUrl }, [click, cpAction(2, url), cpAction(3, visible), cpAction(4, text)], [url, visible, text]);
  const result = await runExported(spec, 'happy');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});

test('exported spec fails when a checkpoint no longer holds (assertions are real)', async () => {
  const text = checkpoint('c1', 'text_equals', 200, { expectedValue: 'Total: $999', locator: plan([{ kind: 'testId', value: 'total' }]) });
  const spec = buildPlaywrightSpec({ ...session, origin: baseUrl }, [cpAction(1, text)], [text]);
  const result = await runExported(spec, 'negative');
  expect(result.passed).toBe(false);
  // Must fail because of the assertion itself, not because the harness broke.
  expect(result.output).toContain('toHaveText');
  expect(result.output).toContain('Total: $999');
});

test('exported spec replays dblclick, right-click, upload, click-navigation and new tab', async () => {
  const at = (step: number, t: number, over: Record<string, unknown>): any => ({
    id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click ${step}`, timestamp: t, selector: '#x', durationMs: 0, result: 'Clicked', ...over,
  });
  const loc = (value: string) => plan([{ kind: 'testId', value }]);
  const actions = [
    at(1, 1000, { locator: loc('row'), selector: '#row' }),
    at(2, 1100, { locator: loc('row'), selector: '#row', label: 'Double-click on "Row" element', result: 'Double-clicked' }),
    at(3, 3000, { locator: loc('row'), label: 'Right-click on "Row" element', result: 'Right-clicked' }),
    at(4, 4000, { kind: 'input', elementType: 'file', inputValue: 'hello.txt', locator: loc('file'), label: 'Upload "hello.txt"' }),
    at(5, 5000, { locator: loc('docs'), result: 'Clicked link "Docs" (opens in new tab)' }),
    at(6, 5100, { kind: 'navigation', label: 'Navigate to /popup', result: 'Route changed → /popup' }),
    at(7, 6000, { kind: 'checkpoint', label: 'cp', locator: loc('popup') }),
  ];
  const popupCheck = checkpoint('c1', 'visible', 6000, { selector: '#x', locator: loc('popup') });
  actions[6].selector = '#x';
  const spec = buildPlaywrightSpec({ ...session, origin: baseUrl, entryRoute: '/interactions' }, actions, [popupCheck]);
  // Assertions on the interactions page are checked from the spec's own steps; add explicit expects
  // for dblclick/context/upload by appending them to the generated test body.
  const withChecks = spec.replace(
    '  await test.step("Step 5',
    `  await expect(page.getByTestId('dbl')).toHaveText('1');\n  await expect(page.getByTestId('ctx')).toHaveText('yes');\n  await expect(page.getByTestId('fname')).toHaveText('hello.txt');\n  await test.step("Step 5`
  );
  const dir = join(process.cwd(), '.replay-tmp', 'interactions');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const fixture = join(dir, 'hello.txt');
  writeFileSync(fixture, 'hi');
  const result = await runExported(withChecks, 'interactions', { UPLOAD_1: fixture });
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});

test('exported spec returns to the original tab after working in a popup', async () => {
  const at = (step: number, t: number, over: Record<string, unknown>): any => ({
    id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click ${step}`, timestamp: t, selector: '#x', durationMs: 0, result: 'Clicked', ...over,
  });
  const loc = (value: string) => plan([{ kind: 'testId', value }]);
  const actions = [
    at(1, 1000, { sourceTabId: 10, locator: loc('docs'), result: 'Clicked link "Docs" (opens in new tab)' }),
    at(2, 1100, { kind: 'navigation', label: 'Navigate to /popup', result: 'Route changed → /popup' }),
    at(3, 2000, { sourceTabId: 20, locator: loc('popup-btn'), label: 'Click popup button' }),
    // Recorded back in the ORIGINAL tab: replaying this inside the popup would fail.
    at(4, 3000, { sourceTabId: 10, locator: loc('row'), label: 'Double-click on "Row" element', result: 'Double-clicked' }),
  ];
  const spec = buildPlaywrightSpec({ ...session, origin: baseUrl, entryRoute: '/interactions' }, actions, []);
  const result = await runExported(spec, 'tabs');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
  // Prove the switch matters: without it the dblclick targets the popup and fails.
  const broken = spec.replace('    page = pageOrOpen(0);\n    await page.bringToFront();\n', '');
  expect(broken).not.toBe(spec);
  expect((await runExported(broken, 'tabs-broken')).passed).toBe(false);
});

test('companion /v1/replays runs the journey and reports green / red with step results', async () => {
  const { startScanCompanionServer } = await import('../server/scan/companion');
  const companion = await startScanCompanionServer({ port: 0, pairingToken: 'tok', extraAllowedOrigins: [baseUrl] });
  const post = async (payload: unknown) => {
    const res = await fetch(`${companion.baseUrl}/v1/replays`, {
      method: 'POST', headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json() as any };
  };
  try {
    const good = checkpoint('c1', 'text_equals', 200, { expectedValue: 'Total: $5', locator: plan([{ kind: 'testId', value: 'total' }]) });
    const ok = await post({ session: { ...session, origin: baseUrl }, actions: [cpAction(1, good)], checkpoints: [good] });
    expect(ok.status).toBe(200);
    expect(ok.body.passed).toBe(true);
    expect(ok.body.steps.length).toBeGreaterThan(0);

    const bad = checkpoint('c2', 'text_equals', 200, { expectedValue: 'Total: $999', locator: plan([{ kind: 'testId', value: 'total' }]) });
    const red = await post({ session: { ...session, origin: baseUrl }, actions: [cpAction(1, bad)], checkpoints: [bad] });
    expect(red.body.passed).toBe(false);
    expect(red.body.steps.some((s: any) => s.status === 'failed')).toBe(true);

    const blocked = await post({ session: { ...session, origin: 'https://app.example.com' }, actions: [], checkpoints: [] });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toContain('BHRAMASTRA_ALLOWED_ORIGIN=https://app.example.com');
  } finally {
    await companion.close();
  }
});

const PAGE3 = `<!doctype html><title>t3</title>
<button data-testid="ok">Pay now</button><button data-testid="off" disabled>Locked</button>
<div data-testid="gone" style="display:none">secret</div>
<p data-testid="order">Order   #42  confirmed</p>`;

test('exported enabled / hidden / text-contains checkpoints pass, and fail when the page disagrees', async () => {
  const server3 = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE3); });
  await new Promise<void>((r) => server3.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server3.address() as { port: number }).port}`;
  try {
    const t = (value: string) => plan([{ kind: 'testId', value }]);
    const build = (cps: any[]) => buildPlaywrightSpec({ ...session, origin }, cps.map((c, i) => cpAction(i + 1, c)), cps);
    const good = [
      checkpoint('c1', 'enabled', 100, { locator: t('ok') }),
      checkpoint('c2', 'hidden', 110, { locator: t('gone') }),
      checkpoint('c3', 'hidden', 120, { locator: t('never-rendered'), requireExists: false }),
      checkpoint('c4', 'text_contains', 130, { expectedValue: 'Order #42', locator: t('order') }),
    ];
    const ok = await runExported(build(good), 'new-kinds-ok', { BASE_URL: origin });
    expect(ok.output).toBe('');
    expect(ok.passed).toBe(true);

    const bad = [
      checkpoint('c1', 'enabled', 100, { locator: t('off') }),
    ];
    const r1 = await runExported(build(bad), 'new-kinds-enabled-bad', { BASE_URL: origin });
    expect(r1.passed).toBe(false);
    expect(r1.output).toContain('toBeEnabled');
    const r2 = await runExported(build([checkpoint('c1', 'hidden', 100, { locator: t('ok') })]), 'new-kinds-hidden-bad', { BASE_URL: origin });
    expect(r2.passed).toBe(false);
    expect(r2.output).toContain('toBeHidden');
    // A stale/wrong locator on a default Hidden check must now turn the run red, not green.
    const stale = await runExported(build([checkpoint('c1', 'hidden', 100, { locator: t('never-rendered') })]), 'new-kinds-hidden-stale', { BASE_URL: origin });
    expect(stale.passed).toBe(false);
    expect(stale.output).toContain('element must exist');
    const r3 = await runExported(build([checkpoint('c1', 'text_contains', 100, { expectedValue: 'refunded', locator: t('order') })]), 'new-kinds-text-bad', { BASE_URL: origin });
    expect(r3.passed).toBe(false);
    expect(r3.output).toContain('toContainText');
  } finally {
    server3.close();
  }
});

test('companion replays local dev origins without an allow-list but refuses public and metadata hosts', async () => {
  const { startScanCompanionServer } = await import('../server/scan/companion');
  const companion = await startScanCompanionServer({ port: 0, pairingToken: 'tok' });
  const post = async (origin: string, steps: { actions: any[]; checkpoints: any[] }) => {
    const res = await fetch(`${companion.baseUrl}/v1/replays`, {
      method: 'POST', headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: { ...session, origin }, ...steps }),
    });
    return { status: res.status, body: await res.json() as any };
  };
  try {
    const good = checkpoint('c1', 'text_equals', 200, { expectedValue: 'Total: $5', locator: plan([{ kind: 'testId', value: 'total' }]) });
    const local = await post(baseUrl, { actions: [cpAction(1, good)], checkpoints: [good] });
    expect(local.status).toBe(200);
    expect(local.body.passed).toBe(true);
    for (const origin of ['https://shop.example.com', 'http://169.254.169.254', 'http://metadata.google.internal', 'http://8.8.8.8', 'http://172.32.0.1']) {
      const res = await post(origin, { actions: [], checkpoints: [] });
      expect(res.status, origin).toBe(403);
    }
  } finally {
    await companion.close();
  }
});

/** Runs a spec with the JSON reporter, so a test can read the annotations the spec added. */
async function runForReport(spec: string, name: string) {
  const dir = join(process.cwd(), '.replay-tmp', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'exported.spec.ts'), spec);
  writeFileSync(join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test'; export default defineConfig({ testDir: '.', timeout: 45000, retries: 0, use: { headless: true } });`);
  const out = await run('pnpm', ['exec', 'playwright', 'test', '--config', join(dir, 'playwright.config.ts'), '--reporter=json'], {
    env: { ...process.env, BASE_URL: baseUrl }, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  }).then((r) => r.stdout, (e: { stdout?: string }) => e.stdout ?? '');
  const report = JSON.parse(out.slice(out.indexOf('{')));
  const result = report.suites[0].specs[0].tests[0].results[0];
  return { status: result.status as string, annotations: (report.suites[0].specs[0].tests[0].annotations ?? []) as { type: string; description?: string }[], error: result.error?.message as string | undefined };
}

const redesignSession = () => ({ ...session, origin: baseUrl, entryRoute: '/redesigned' });
const addToCart = (candidates: unknown[]): any => ({
  id: 'a1', sessionId: 's', step: 1, kind: 'click', label: 'Add to cart', timestamp: 100, selector: '[data-testid="add"]', durationMs: 0, result: 'Clicked',
  locator: { version: 1, selector: '[data-testid="add"]', selectedId: 'c0', frames: [], documentId: 'd', candidates },
});
const byTestId = { id: 'c0', steps: [{ kind: 'testId', value: 'add' }], matchCount: 1, fragile: false, reason: '' };
const byRole = { id: 'c1', steps: [{ kind: 'role', role: 'button', name: 'Add to cart' }], matchCount: 1, fragile: false, reason: '' };

test('a regression spec heals a changed test id through another recorded locator, and says so', async () => {
  const saved = checkpoint('c1', 'visible', 200, { locator: plan([{ kind: 'role', role: 'alert', name: 'Saved' }]) });
  const spec = buildPlaywrightSpec(redesignSession(), [addToCart([byTestId, byRole]), cpAction(2, saved)], [saved], { regression: true });
  const result = await runForReport(spec, 'heal');
  expect(result.error).toBeUndefined();
  expect(result.status).toBe('passed');
  const heal = result.annotations.find((a) => a.type === 'bhramastra-heal');
  expect(JSON.parse(heal?.description ?? '{}')).toMatchObject({ actionId: 'a1', candidateId: 'c1' });
});

test('a regression spec with no working fallback still fails on the changed element', async () => {
  test.setTimeout(90_000); // the spec waits for the missing element until its own 45 s limit
  const spec = buildPlaywrightSpec(redesignSession(), [addToCart([byTestId])], [], { regression: true });
  const result = await runForReport(spec, 'no-heal');
  expect(result.status).not.toBe('passed');
  expect(result.annotations.some((a) => a.type === 'bhramastra-heal')).toBe(false);
});

// Suggestions arrive late, and Enter opens the highlighted one: without a wait the key press does nothing.
const SEARCH = `<!doctype html><title>s</title><input data-testid="q" type="search" role="combobox" aria-label="Search" aria-controls="list"><ul id="list" role="listbox"></ul>
<script>const q=document.querySelector('input'),list=document.getElementById('list');
q.oninput=()=>setTimeout(()=>{list.innerHTML='<li id="o1" role="option">Result</li>';q.setAttribute('aria-activedescendant','o1')},1500);
q.onkeydown=(e)=>{if(e.key==='Enter'&&list.children.length)history.pushState({},'','/found')};</script>`;
// A documentation page with an example password box, whose button is missing.
const DOCS = `<!doctype html><title>Locators</title><h1>Locators</h1><h3>Sign up</h3><input type="password" aria-label="Password">`;
const SIGN_IN = `<!doctype html><title>Sign in</title><input type="password" aria-label="Password">`;

async function servePages(pages: Record<string, string>) {
  const s = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(pages[(req.url ?? '/').split('?')[0]!] ?? ''); });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { server: s, origin: `http://127.0.0.1:${(s.address() as { port: number }).port}` };
}

test('Enter in a search box waits for late suggestions', async () => {
  const { server: s, origin } = await servePages({ '/': SEARCH });
  try {
    const q = plan([{ kind: 'testId', value: 'q' }]);
    const at = (step: number, over: Record<string, unknown>): any => ({ id: `a${step}`, sessionId: 's', step, kind: 'click', label: 'x', timestamp: step * 100, selector: '#x', durationMs: 0, result: 'Clicked', locator: q, ...over });
    const found = checkpoint('c1', 'url_matches', 300, { expectedValue: '/found' });
    const spec = buildPlaywrightSpec({ ...session, origin }, [at(1, { kind: 'input', inputValue: 'loc', label: 'Enter "loc" in "Search" search box' }), at(2, { label: 'Press Enter in "Search" search box' }), cpAction(3, found)], [found]);
    const ok = await runExported(spec, 'suggest', { BASE_URL: origin });
    expect(ok.output).toBe('');
    // The wait is what makes it pass.
    const broken = spec.replace(/\n {4}await suggestionsReady\([^\n]*\);/, '');
    expect(broken).not.toBe(spec);
    expect((await runExported(broken, 'suggest-nowait', { BASE_URL: origin })).passed).toBe(false);
  } finally {
    s.close();
  }
});

test('a password box on an ordinary page is not reported as an expired login; a sign-in page is', async () => {
  test.setTimeout(180_000);
  const { server: s, origin } = await servePages({ '/docs': DOCS, '/dies': SIGN_IN });
  try {
    const gone: any = { id: 'a1', sessionId: 's', step: 1, kind: 'click', label: 'Buy', timestamp: 100, selector: '#x', durationMs: 0, result: 'Clicked', locator: plan([{ kind: 'testId', value: 'buy' }]) };
    const run = async (route: string, name: string) => {
      const previous = baseUrl;
      baseUrl = origin;
      try {
        return await runForReport(buildPlaywrightSpec({ ...session, origin, entryRoute: route }, [gone], [], { regression: true }), name);
      } finally {
        baseUrl = previous;
      }
    };
    expect((await run('/docs', 'not-expired')).annotations.some((a) => a.type === 'session-expired')).toBe(false);
    expect((await run('/dies', 'expired')).annotations.some((a) => a.type === 'session-expired')).toBe(true);
  } finally {
    s.close();
  }
});

test('a step inside a closed component replays by role and name, and only because the spec opens it', async () => {
  const click: any = {
    id: 'a1', sessionId: 's', step: 1, kind: 'click', label: 'Click on "Pay now"', timestamp: 100, selector: '#w', durationMs: 0, result: 'Clicked',
    locator: { ...plan([{ kind: 'css', value: 'pay-widget' }, { kind: 'role', role: 'button', name: 'Pay now' }]), closedShadow: true },
  };
  const text = checkpoint('c1', 'text_equals', 200, { expectedValue: 'paid', locator: plan([{ kind: 'testId', value: 'out' }]) });
  const spec = buildPlaywrightSpec({ ...session, origin: baseUrl, entryRoute: '/closed' }, [click, cpAction(2, text)], [text]);
  const withInit = await runExported(spec, 'closed-open');
  expect(withInit.output).toBe('');
  expect(withInit.passed).toBe(true);
  // Without the init script the roots stay closed, so the same spec cannot find the button.
  const without = await runExported(spec.replace("{ ...init, mode: 'open' }", 'init'), 'closed-shut');
  expect(without.passed).toBe(false);
});
