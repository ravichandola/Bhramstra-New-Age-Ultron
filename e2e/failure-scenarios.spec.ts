import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlaywrightSpec } from '../src/services/exportService';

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
};

let server: Server;
let baseUrl = '';
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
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
