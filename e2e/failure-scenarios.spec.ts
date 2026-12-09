import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlaywrightSpec } from '../src/services/exportService';
import { KANBAN } from './fixtures-kanban';

// Each automation failure scenario, replayed for real: the exported spec must pass against a page that
// behaves the way real apps do (script popups, native dialogs, banners, dynamic data...).
test.use({ headless: true });

const run = promisify(execFile);

/** Pages served by path. Tests add their own. */
const PAGES: Record<string, string> = {
  '/opener': `<!doctype html><title>opener</title>
<button data-testid="open">Open report</button><p data-testid="state">idle</p>
<script>document.querySelector('[data-testid=open]').onclick=()=>{ setTimeout(()=>window.open('/report','_blank'),150); };</script>`,
  '/report': `<!doctype html><title>report</title><h1>Report</h1>
<button data-testid="done">Done</button>
<script>document.querySelector('[data-testid=done]').onclick=()=>{ window.opener.document.querySelector('[data-testid=state]').textContent='done'; window.close(); };</script>`,
  '/dialogs': `<!doctype html><title>dialogs</title>
<button data-testid="del">Delete</button><button data-testid="name">Rename</button><button data-testid="save">Save</button>
<a data-testid="dl" href="/file.csv" download="orders.csv">Export</a><button data-testid="where">Locate</button>
<p data-testid="out">-</p><p data-testid="geo">-</p>
<script>
const out = document.querySelector('[data-testid=out]');
document.querySelector('[data-testid=del]').onclick=()=>{ out.textContent = confirm('Delete order?') ? 'deleted' : 'kept'; };
document.querySelector('[data-testid=name]').onclick=()=>{ out.textContent = 'name:' + prompt('New name?'); };
document.querySelector('[data-testid=save]').onclick=()=>{ alert('Saved'); out.textContent = 'saved'; };
document.querySelector('[data-testid=where]').onclick=()=>{ navigator.geolocation.getCurrentPosition((p)=>{ document.querySelector('[data-testid=geo]').textContent='lat:'+p.coords.latitude; }, ()=>{ document.querySelector('[data-testid=geo]').textContent='denied'; }); };
</script>`,
  // A consent banner that covers the whole page a moment after load, only when ?banner=1.
  '/banner': `<!doctype html><title>banner</title>
<button data-testid="buy">Buy</button><p data-testid="out">-</p>
<script>
document.querySelector('[data-testid=buy]').onclick=()=>{ document.querySelector('[data-testid=out]').textContent='bought'; };
if (location.search.includes('banner=1')) (()=>{
  const b=document.createElement('div'); b.id='cookie-notice';
  b.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:9';
  b.innerHTML='<p>We use cookies</p><button>Accept all</button>';
  b.querySelector('button').onclick=()=>b.remove();
  document.body.appendChild(b);
})();
</script>`,
  '/board': `<!doctype html><title>board</title>
<div data-testid="todo" style="min-height:60px;border:1px solid"><div data-testid="card" draggable="true">Fix login</div></div>
<div data-testid="done" style="min-height:60px;border:1px solid"></div>
<input data-testid="search" role="combobox" aria-autocomplete="list"><ul data-testid="opts"><li>Alpha</li><li>Beta</li></ul>
<p data-testid="out">-</p><p data-testid="pick">-</p>
<script>
const card = document.querySelector('[data-testid=card]');
card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'card'));
const done = document.querySelector('[data-testid=done]');
done.addEventListener('dragover', (e) => e.preventDefault());
done.addEventListener('drop', (e) => { e.preventDefault(); done.appendChild(card); });
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); document.querySelector('[data-testid=out]').textContent = 'palette'; } });
let i = -1; const items = [...document.querySelectorAll('[data-testid=opts] li')];
document.querySelector('[data-testid=search]').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') i = Math.min(i + 1, items.length - 1);
  if (e.key === 'Enter') document.querySelector('[data-testid=pick]').textContent = items[i]?.textContent ?? 'none';
});
</script>`,
  // Rejects a username that registered before, like a real app.
  '/signup': `<!doctype html><title>signup</title>
<input data-testid="email" type="email"><input data-testid="user"><button data-testid="create">Create account</button><p data-testid="out">-</p>
<script>
document.querySelector('[data-testid=create]').onclick=async()=>{
  const body = JSON.stringify({ email: document.querySelector('[data-testid=email]').value, user: document.querySelector('[data-testid=user]').value });
  const r = await fetch('/api/register', { method: 'POST', body });
  document.querySelector('[data-testid=out]').textContent = r.ok ? 'Welcome ' + JSON.parse(body).user : 'already exists';
};
</script>`,
  // Only future dates can be booked; the shipping list was reworded since the recording.
  '/booking': `<!doctype html><title>booking</title>
<input data-testid="day" type="date"><select data-testid="ship"><option>Standard</option><option>  Express  delivery </option></select>
<button data-testid="book">Book</button><p data-testid="out">-</p>
<script>
document.querySelector('[data-testid=book]').onclick=()=>{
  const v = document.querySelector('[data-testid=day]').value; const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(v + 'T00:00:00');
  document.querySelector('[data-testid=out]').textContent = d > today ? 'Booked for ' + v + ' by ' + document.querySelector('[data-testid=ship]').value.trim() : 'Pick a future date';
};
</script>`,
  // Every order gets a new number; tracking needs this run's number.
  '/shop': `<!doctype html><title>shop</title>
<button data-testid="place">Place order</button><div data-testid="msg"></div>
<input data-testid="track"><button data-testid="find">Track</button><p data-testid="status">-</p>
<script>
let id = '';
document.querySelector('[data-testid=place]').onclick=()=>{ setTimeout(()=>{ id = String(10000 + Math.floor(Math.random() * 89999)); document.querySelector('[data-testid=msg]').textContent = 'Order #' + id + ' confirmed'; }, 300); };
document.querySelector('[data-testid=find]').onclick=()=>{ const v = document.querySelector('[data-testid=track]').value; document.querySelector('[data-testid=status]').textContent = v === id ? 'Order ' + v + ': packed' : 'No order ' + v; };
</script>`,
  '/greet': `<!doctype html><title>greet</title>
<input data-testid="name"><button data-testid="go">Greet</button><p data-testid="out">-</p>
<script>document.querySelector('[data-testid=go]').onclick=async()=>{ const n = document.querySelector('[data-testid=name]').value; await fetch('/api/greet?n=' + encodeURIComponent(n)); document.querySelector('[data-testid=out]').textContent = 'Hello ' + n; };</script>`,
  // Wide screens show the Reports link; narrow ones hide it behind a menu. Amounts use the browser's locale.
  '/layout': `<!doctype html><title>layout</title>
<style>@media (max-width: 1365px) { [data-testid=reports] { display: none } }</style>
<a data-testid="reports" href="#">Reports</a><p data-testid="amount"></p><p data-testid="clock"></p>
<script>
document.querySelector('[data-testid=amount]').textContent = (100000).toLocaleString();
document.querySelector('[data-testid=clock]').textContent = String(new Date(0).getTimezoneOffset());
</script>`,
  // Some accounts get a KYC prompt and a survey before they can pay.
  '/pay': `<!doctype html><title>pay</title>
<div data-testid="kyc" hidden><p>Verify your Aadhaar</p><button data-testid="kyc-later">Verify later</button></div>
<div data-testid="survey" hidden><button data-testid="survey-no">Not now</button></div>
<button data-testid="pay">Pay</button><p data-testid="out">-</p>
<script>
const flags = new URLSearchParams(location.search);
if (flags.get('kyc')) document.querySelector('[data-testid=kyc]').hidden = false;
if (flags.get('kyc')) setTimeout(() => { document.querySelector('[data-testid=survey]').hidden = false; }, 300);
document.querySelector('[data-testid=kyc-later]').onclick = (e) => { e.target.parentElement.hidden = true; };
document.querySelector('[data-testid=survey-no]').onclick = (e) => { e.target.parentElement.hidden = true; };
document.querySelector('[data-testid=pay]').onclick = () => {
  const blocked = !document.querySelector('[data-testid=kyc]').hidden || !document.querySelector('[data-testid=survey]').hidden;
  document.querySelector('[data-testid=out]').textContent = blocked ? 'blocked' : 'paid';
};
</script>`,
};

PAGES['/kanban'] = KANBAN;
const greeted: string[] = [];
const registered = new Set<string>();
let server: Server;
let baseUrl = '';
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (path === '/api/greet') {
      greeted.push(new URL(req.url ?? '/', 'http://x').searchParams.get('n') ?? '');
      res.end('ok');
      return;
    }
    if (path === '/api/register') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const { email, user } = JSON.parse(body) as { email: string; user: string };
        const taken = registered.has(email) || registered.has(user);
        registered.add(email).add(user);
        res.statusCode = taken ? 409 : 200;
        res.end(taken ? 'exists' : 'ok');
      });
      return;
    }
    if (path === '/file.csv') {
      res.setHeader('content-type', 'text/csv');
      res.end('id,total\n1,5\n');
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(PAGES[path] ?? '<!doctype html><title>404</title>not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
test.afterAll(() => { server.close(); });

export async function runExported(spec: string, name: string, extraEnv: Record<string, string> = {}) {
  const dir = join(process.cwd(), '.replay-tmp', `fs-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'exported.spec.ts'), spec);
  writeFileSync(join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test'; export default defineConfig({ testDir: '.', timeout: 20000, use: { headless: true } });`);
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

const plan = (steps: unknown[]) => ({
  version: 1, selector: '', selectedId: 'c0', frames: [], documentId: 'd',
  candidates: [{ id: 'c0', steps, matchCount: 1, fragile: false, reason: '' }],
});
const loc = (value: string) => plan([{ kind: 'testId', value }]);
const at = (step: number, t: number, over: Record<string, unknown>): any => ({
  id: `a${step}`, sessionId: 's', step, kind: 'click', label: `Click ${step}`, timestamp: t, selector: '#x', durationMs: 0, result: 'Clicked', ...over,
});
const session = (entryRoute: string, over: Record<string, unknown> = {}): any => ({ id: 's', origin: baseUrl, targetLabel: 'Replay', entryRoute, ...over });
const textCheck = (id: string, createdAt: number, value: string, testId: string): any => ({
  id, sessionId: 's', kind: 'text_equals', selector: '#x', locator: loc(testId), expectedValue: value, actualValue: value, status: 'pass', createdAt,
});
const cpAction = (step: number, c: any): any => ({
  id: `cp${step}`, sessionId: 's', step, kind: 'checkpoint', label: 'cp', timestamp: c.createdAt, selector: c.selector, durationMs: 0, result: 'Passed',
});

test('a tab opened by window.open is followed, and the replay returns to the opener after it closes', async () => {
  const done = textCheck('c1', 4000, 'done', 'state');
  const actions = [
    at(1, 1000, { sourceTabId: 10, locator: loc('open') }),
    at(2, 2000, { sourceTabId: 77, locator: loc('done') }),
    { ...cpAction(3, done), sourceTabId: 10 },
  ];
  const spec = buildPlaywrightSpec(session('/opener'), actions, [done]);
  const result = await runExported(spec, 'window-open');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});

test('native dialogs replay the recorded answers; downloads and permissions do not block the run', async () => {
  const checks = [textCheck('c1', 1500, 'kept', 'out'), textCheck('c2', 2500, 'name:Asha', 'out'), textCheck('c3', 3500, 'saved', 'out'), textCheck('c4', 5500, 'lat:12.5', 'geo')];
  const actions = [
    at(1, 1000, { locator: loc('del'), dialogs: [{ type: 'confirm', message: 'Delete order?', accepted: false }] }),
    cpAction(2, checks[0]),
    at(3, 2000, { locator: loc('name'), dialogs: [{ type: 'prompt', message: 'New name?', accepted: true, promptText: 'Asha' }] }),
    cpAction(4, checks[1]),
    at(5, 3000, { locator: loc('save'), dialogs: [{ type: 'alert', message: 'Saved', accepted: true }] }),
    cpAction(6, checks[2]),
    at(7, 4000, { locator: loc('dl'), result: 'Clicked link "Export" (starts a download)' }),
    at(8, 5000, { locator: loc('where'), permissions: ['geolocation'] }),
    cpAction(9, checks[3]),
  ];
  for (const regression of [false, true]) {
    const spec = buildPlaywrightSpec(session('/dialogs'), actions, checks, { regression });
    const result = await runExported(spec, `dialogs-${regression}`, { GEOLOCATION: '12.5,77.1' });
    expect(result.output).toBe('');
    expect(result.passed).toBe(true);
  }
});

test('a recorded dialog that no longer appears fails the step with a clear message', async () => {
  const actions = [at(1, 1000, { locator: loc('save'), dialogs: [{ type: 'confirm', message: 'Are you sure?', accepted: true }, { type: 'alert', message: 'x', accepted: true }] })];
  const result = await runExported(buildPlaywrightSpec(session('/dialogs'), actions, []), 'dialog-missing');
  expect(result.passed).toBe(false);
  expect(result.output).toContain('Expected the recorded dialog to appear');
});

test('a cookie banner that covers the page is dismissed, and a recorded banner click never fails when it does not show', async () => {
  const bought = textCheck('c1', 3000, 'bought', 'out');
  // Recorded on a run where the banner did not show: nothing in the steps knows about it.
  const plain = [at(1, 1000, { locator: loc('buy') }), cpAction(2, bought)];
  const covered = await runExported(buildPlaywrightSpec(session('/banner?banner=1'), plain, [bought]), 'banner-covers');
  expect(covered.output).toBe('');
  expect(covered.passed).toBe(true);
  // Proof the handler is what made it pass: with it off, the banner intercepts the click.
  const kept = await runExported(buildPlaywrightSpec(session('/banner?banner=1'), plain, [bought]), 'banner-kept', { KEEP_BANNERS: '1' });
  expect(kept.passed).toBe(false);
  // Recorded on a run where it did show and was clicked; replayed where it does not.
  const consent = at(1, 500, { label: 'Click on "Accept all" button', selector: '#cookie-notice > button', locator: plan([{ kind: 'css', value: '#cookie-notice > button' }]) });
  const withClick = [consent, { ...at(2, 1000, { locator: loc('buy') }) }, cpAction(3, bought)];
  const absent = await runExported(buildPlaywrightSpec(session('/banner'), withClick, [bought]), 'banner-absent');
  expect(absent.output).toBe('');
  expect(absent.passed).toBe(true);
});

test('drag and drop, a Cmd/Ctrl shortcut and arrow-key selection replay', async () => {
  const inDone = { id: 'c1', sessionId: 's', kind: 'count', selector: '#x', locator: plan([{ kind: 'testId', value: 'done' }, { kind: 'testId', value: 'card' }]), expectedValue: '1', actualValue: '1', status: 'pass', createdAt: 1500 };
  const checks = [inDone, textCheck('c2', 2500, 'palette', 'out'), textCheck('c3', 4500, 'Beta', 'pick')];
  const actions = [
    at(1, 1000, { locator: loc('card'), label: 'Drag "Fix login" element to "done"', dropTarget: { selector: '#x', locator: loc('done'), label: 'done' } }),
    cpAction(2, checks[0]),
    at(3, 2000, { locator: loc('out'), label: 'Press ControlOrMeta+K in "out" element' }),
    cpAction(4, checks[1]),
    at(5, 3000, { locator: loc('search'), label: 'Press ArrowDown in "search" field' }),
    at(6, 3100, { locator: loc('search'), label: 'Press ArrowDown in "search" field' }),
    at(7, 3200, { locator: loc('search'), label: 'Press Enter in "search" field' }),
    cpAction(8, checks[2]),
  ];
  const result = await runExported(buildPlaywrightSpec(session('/board'), actions, checks), 'drag-keys');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});

test('sign-up data is unique per run, and dates recorded days ago still mean "tomorrow"', async () => {
  const fill = (step: number, t: number, testId: string, field: string, value: string, over: Record<string, unknown> = {}) =>
    at(step, t, { kind: 'input', locator: loc(testId), label: `Enter "${value}" in "${field}" field`, inputValue: value, ...over });
  const welcome = textCheck('c1', 3500, 'Welcome ravi01', 'out');
  const signup = [
    fill(1, 1000, 'email', 'Email', 'ravi@example.com', { elementType: 'email' }),
    fill(2, 1500, 'user', 'Username', 'ravi01'),
    at(3, 2000, { locator: loc('create'), label: 'Click on "Create account" button' }),
    cpAction(4, welcome),
  ];
  const spec = buildPlaywrightSpec(session('/signup'), signup, [welcome]);
  for (const attempt of ['first', 'second']) {
    const result = await runExported(spec, `signup-${attempt}`);
    expect(result.output).toBe('');
    expect(result.passed).toBe(true);
  }
  // Proof: with the recorded values typed as-is, the second run meets "already exists".
  expect((await runExported(spec, 'signup-literal-1', { UNIQUE_DATA: '0' })).passed).toBe(true);
  expect((await runExported(spec, 'signup-literal-2', { UNIQUE_DATA: '0' })).passed).toBe(false);
  // Recorded three days ago: "tomorrow" then is in the past now. The recorded option was "Express delivery".
  const recordedAt = Date.now() - 3 * 86_400_000;
  const tomorrowThen = new Date(recordedAt + 86_400_000);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const booked = textCheck('c2', 9000, `Booked for ${iso(tomorrowThen)} by Express delivery`, 'out');
  const booking = [
    fill(1, recordedAt, 'day', 'Day', iso(tomorrowThen)),
    fill(2, recordedAt + 1, 'ship', 'Ship', 'Express delivery', { elementType: 'dropdown' }),
    at(3, recordedAt + 2, { locator: loc('book') }),
    cpAction(4, booked),
  ];
  const bookingResult = await runExported(buildPlaywrightSpec(session('/booking', { startedAt: recordedAt }), booking, [booked]), 'booking');
  expect(bookingResult.output).toBe('');
  expect(bookingResult.passed).toBe(true);
  // An option that is gone names the options that are there.
  booking[1] = fill(2, recordedAt + 1, 'ship', 'Ship', 'Drone', { elementType: 'dropdown' });
  const gone = await runExported(buildPlaywrightSpec(session('/booking', { startedAt: recordedAt }), booking, [booked]), 'booking-gone');
  expect(gone.passed).toBe(false);
  expect(gone.output).toContain('Dropdown option "Drone" is not in the list. Options now: Standard | Express delivery');
});

test('an order number the app generates is read from the page, not replayed from the recording', async () => {
  const packed = textCheck('c1', 5000, 'Order 48213: packed', 'status');
  const actions = [
    at(1, 1000, { locator: loc('place'), outcome: { appeared: [{ role: 'alert', text: 'Order #48213 confirmed' }], disappeared: [] } }),
    at(2, 2000, { kind: 'input', locator: loc('track'), label: 'Enter "48213" in "Order number" field', inputValue: '48213' }),
    at(3, 3000, { locator: loc('find') }),
    cpAction(4, packed),
  ];
  const result = await runExported(buildPlaywrightSpec(session('/shop'), actions, [packed]), 'captured');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});

test('a data file runs the test once per row, and text checks follow each row', async () => {
  const hello = textCheck('c1', 3000, 'Hello Asha', 'out');
  const actions = [
    at(1, 1000, { kind: 'input', locator: loc('name'), label: 'Enter "Asha" in "Customer name" field', inputValue: 'Asha' }),
    at(2, 2000, { locator: loc('go') }),
    cpAction(3, hello),
  ];
  const spec = buildPlaywrightSpec(session('/greet'), actions, [hello], { dataDriven: {} });
  const dir = join(process.cwd(), '.replay-tmp', 'fs-rows-data');
  mkdirSync(dir, { recursive: true });
  const csv = join(dir, 'rows.csv');
  writeFileSync(csv, 'Customer name\nRavi Kumar\n"Meera, S"\n\n');
  greeted.length = 0;
  const result = await runExported(spec, 'rows', { DATA_FILE: csv });
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
  expect(greeted.sort()).toEqual(['Meera, S', 'Ravi Kumar']);
  // No file: one run with the recorded value.
  greeted.length = 0;
  expect((await runExported(spec, 'rows-none')).passed).toBe(true);
  expect(greeted).toEqual(['Asha']);
});

test('the replay uses the recorded window size, language and time zone', async () => {
  const checks = [textCheck('c1', 2000, '1,00,000', 'amount'), textCheck('c2', 2100, '-330', 'clock')];
  const actions = [at(1, 1000, { locator: loc('reports') }), cpAction(2, checks[0]), cpAction(3, checks[1])];
  const recorded = session('/layout', { browserContext: { viewport: { width: 1440, height: 900 }, locale: 'en-IN', timezoneId: 'Asia/Kolkata' } });
  const result = await runExported(buildPlaywrightSpec(recorded, actions, checks), 'context');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
  // Proof: in Playwright's default 1280px window the link is hidden and the click fails.
  const plain = await runExported(buildPlaywrightSpec(session('/layout'), [actions[0]], []), 'context-default');
  expect(plain.passed).toBe(false);
});

test('a prompt shown to some accounts only is handled when it shows and skipped when it does not', async () => {
  const paid = textCheck('c1', 5000, 'paid', 'out');
  const actions = [
    at(1, 1000, { locator: loc('kyc-later'), label: 'Click on "Verify later" button', optional: true }),
    at(2, 2000, { locator: loc('survey-no'), label: 'Click on "Not now" button' }),
    at(3, 3000, { locator: loc('pay') }),
    cpAction(4, paid),
  ];
  for (const route of ['/pay?kyc=1', '/pay']) {
    const result = await runExported(buildPlaywrightSpec(session(route), actions, [paid]), `optional-${route.length}`);
    expect(result.output).toBe('');
    expect(result.passed).toBe(true);
  }
});

test('a board that drags with the mouse (no HTML5 drag events) replays at the recorded drop point', async () => {
  // Card "Fix login" was dropped on the top half of "Ship": it goes before it.
  const ordered = textCheck('c1', 2000, 'Fix login > Ship', 'order');
  const drag = (position: { x: number; y: number }) => [
    at(1, 1000, { locator: loc('card-b'), label: 'Drag "Fix login" element to "Ship"', dropTarget: { selector: '#x', locator: loc('card-c'), label: 'Ship', mode: 'mouse', position } }),
    cpAction(2, ordered),
  ];
  const result = await runExported(buildPlaywrightSpec(session('/kanban'), drag({ x: 0.5, y: 0.2 }), [ordered]), 'kanban');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
  // The drop point matters: on the bottom half the card lands after "Ship" and the check fails.
  expect((await runExported(buildPlaywrightSpec(session('/kanban'), drag({ x: 0.5, y: 0.9 }), [ordered]), 'kanban-bottom')).passed).toBe(false);
});

test('sign-in through an OAuth provider replays, is skipped when the run starts signed in, and a blocked provider fails clearly', async () => {
  // The provider: another origin, an /authorize page that sends the browser back with a fresh code every time.
  let appOrigin = '';
  const provider = createServer((req, res) => {
    const blocked = (req.url ?? '').includes('blocked=1');
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><title>Acme ID</title>${blocked ? "<h1>Couldn't sign you in</h1><p>This browser or app may not be secure.</p>" : ''}
<input aria-label="Email"><input aria-label="Password" type="password"><button>Continue</button>
<script>document.querySelector('button').onclick=()=>{ location.href='${'${APP}'}/callback?code='+Math.random().toString(36).slice(2)+'&state=s1'; };</script>`.replace('${APP}', appOrigin));
  });
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r));
  const providerOrigin = `http://localhost:${(provider.address() as { port: number }).port}`;
  const app = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const signedIn = (req.headers.cookie ?? '').includes('sid=ok');
    res.setHeader('content-type', 'text/html');
    if (url.pathname === '/callback' && url.searchParams.get('code')) res.setHeader('set-cookie', 'sid=ok; Path=/');
    const welcome = url.pathname === '/callback' || signedIn;
    res.end(welcome
      ? '<!doctype html><title>app</title><p data-testid="msg">Welcome</p>'
      : `<!doctype html><title>app</title><a href="${providerOrigin}/authorize?state=s1${url.searchParams.get('blocked') ? '&blocked=1' : ''}">Sign in with Acme</a>`);
  });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  appOrigin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
  const field = (label: string) => plan([{ kind: 'label', value: label }]);
  const welcome = textCheck('c1', 9000, 'Welcome', 'msg');
  const journey = [
    at(1, 1000, { locator: plan([{ kind: 'role', role: 'link', name: 'Sign in with Acme' }]), label: 'Click on "Sign in with Acme" link', externalOrigin: providerOrigin }),
    at(2, 2000, { kind: 'input', locator: field('Email'), label: 'Enter "asha@example.com" in "Email" field', inputValue: 'asha@example.com', pageOrigin: providerOrigin, pageFlow: 'sign-in' }),
    at(3, 3000, { kind: 'input', locator: field('Password'), label: 'Enter password in "Password" field', inputValue: 'pw', pageOrigin: providerOrigin, pageFlow: 'sign-in' }),
    at(4, 4000, { locator: plan([{ kind: 'role', role: 'button', name: 'Continue' }]), label: 'Click on "Continue" button', pageOrigin: providerOrigin, pageFlow: 'sign-in' }),
    at(5, 9000 - 1, { kind: 'navigation', label: 'Navigate to /callback', result: 'Route changed → /callback?code=REDACTED&state=s1' }),
    cpAction(6, welcome),
  ];
  const dir = join(process.cwd(), '.replay-tmp', 'fs-oauth-state');
  mkdirSync(dir, { recursive: true });
  const state = join(dir, 'state.json');
  writeFileSync(state, JSON.stringify({ cookies: [{ name: 'sid', value: 'ok', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] }));
  try {
    const spec = buildPlaywrightSpec({ ...session('/'), origin: appOrigin }, journey, [welcome]);
    const env = { BASE_URL: appOrigin };
    const fresh = await runExported(spec, 'oauth-fresh', env);
    expect(fresh.output).toBe('');
    expect(fresh.passed).toBe(true);
    const signedIn = await runExported(spec, 'oauth-signed-in', { ...env, AUTH_STATE_PATH: state });
    expect(signedIn.output).toBe('');
    expect(signedIn.passed).toBe(true);
    const blockedSpec = buildPlaywrightSpec({ ...session('/?blocked=1'), origin: appOrigin }, journey, [welcome]);
    const blocked = await runExported(blockedSpec, 'oauth-blocked', env);
    expect(blocked.passed).toBe(false);
    expect(blocked.output).toContain('LOGIN_BLOCKED');
    expect(blocked.output).toContain('Sign in to the app in Chrome and run again');
  } finally {
    provider.close();
    app.close();
  }
});
