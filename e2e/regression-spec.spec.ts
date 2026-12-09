import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRegressionSpec } from '../src/regression/spec';
import { generateTestCase } from '../src/testcase/generate';
import { snapshotRecording } from '../src/testcase/recording';
import type { ActionItem, CheckpointItem, RecordingSession } from '../src/types/session';

// Phase 2: the regression spec must run in a real browser. A slow API plus a spinner must replay
// without fixed sleeps, and the safety net must fail a run that hits a 5xx or a page error.
test.use({ headless: true });
const run = promisify(execFile);

const SLOW = `<!doctype html><title>slow</title>
<button data-testid="load">Load</button><div data-testid="spinner" hidden>Loading</div><p data-testid="result"></p>
<script>
document.querySelector('[data-testid=load]').onclick = async () => {
  const s = document.querySelector('[data-testid=spinner]'); s.hidden = false;
  const r = await fetch('/api/slow', { method: 'POST' });
  document.querySelector('[data-testid=result]').textContent = (await r.json()).message;
  s.hidden = true;
};
</script>`;
const BROKEN = `<!doctype html><title>broken</title>
<button data-testid="load">Load</button><p data-testid="result">idle</p>
<script>document.querySelector('[data-testid=load]').onclick = () => { fetch('/api/boom'); };</script>`;
const THROWS = `<!doctype html><title>throws</title>
<button data-testid="load">Load</button><p data-testid="result">idle</p>
<script>document.querySelector('[data-testid=load]').onclick = () => { setTimeout(() => { throw new Error('kaboom'); }, 0); };</script>`;
const DIALOG = `<!doctype html><title>dlg</title>
<button data-testid="load">Load</button><p data-testid="result"></p>
<script>document.querySelector('[data-testid=load]').onclick = () => { document.querySelector('[data-testid=result]').textContent = confirm('Sure?') ? 'confirmed' : 'cancelled'; };</script>`;

let server: Server;
let baseUrl = '';
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/api/slow') {
      setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ message: 'Loaded after delay' })); }, 400);
      return;
    }
    if (path === '/api/boom') { res.statusCode = 500; res.end('boom'); return; }
    res.setHeader('content-type', 'text/html');
    res.end(path === '/broken' ? BROKEN : path === '/throws' ? THROWS : path === '/dialog' ? DIALOG : SLOW);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});
test.afterAll(() => { server.close(); });

function authorized(route: string, extra: Partial<ActionItem> = {}, withCheck: CheckpointItem[] = []) {
  const session = {
    id: 's', targetId: 't', targetLabel: 'Fixture', origin: baseUrl, baseUrl, entryRoute: route, status: 'stopped',
    collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
  } as RecordingSession;
  const click = { id: 'a1', sessionId: 's', step: 1, kind: 'click', label: 'button "Load"', timestamp: 100, selector: '[data-testid="load"]', durationMs: 0, result: 'Clicked', ...extra } as ActionItem;
  const draft = generateTestCase(session, [click], withCheck);
  const tc = { ...draft, status: 'approved' as const, reviewer: 'Rita', decidedAt: 1, recording: snapshotRecording(session, [click], withCheck) };
  return buildRegressionSpec(tc)!;
}

async function runSpec(spec: string, name: string) {
  const dir = join(process.cwd(), '.replay-tmp', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'exported.spec.ts'), spec);
  writeFileSync(join(dir, 'playwright.config.ts'), `import { defineConfig } from '@playwright/test'; export default defineConfig({ testDir: '.', timeout: 15000, retries: 0, use: { headless: true } });`);
  try {
    await run('pnpm', ['exec', 'playwright', 'test', '--config', join(dir, 'playwright.config.ts')], { env: { ...process.env, BASE_URL: baseUrl }, encoding: 'utf8' });
    return { passed: true, output: '' };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { passed: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

test('a slow API and a spinner replay without sleeps and the assertion holds', async () => {
  const outcome = { appeared: [{ role: 'alert' as const, text: 'Loaded after delay', selector: '[data-testid="result"]' }], disappeared: [] };
  const built = authorized('/', {
    outcome,
    waits: { responses: [{ method: 'POST', path: '/api/slow' }], loadersHidden: ['[data-testid="spinner"]'] },
  });
  expect(built.spec).not.toMatch(/waitForTimeout/);
  expect(built.coverage).toEqual({ steps: 1, asserted: 1 });
  const result = await runSpec(built.spec, 'reg-slow');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});

test('the safety net fails a run that hits a 5xx from the app, though every step passed', async () => {
  const result = await runSpec(authorized('/broken').spec, 'reg-5xx');
  expect(result.passed).toBe(false);
  expect(result.output).toContain('500 from GET /api/boom');
});

test('the safety net fails a run with an uncaught page error', async () => {
  const result = await runSpec(authorized('/throws').spec, 'reg-throw');
  expect(result.passed).toBe(false);
  expect(result.output).toContain('Uncaught page error: kaboom');
});

test('a confirm dialog is answered instead of hanging the replay', async () => {
  const outcome = { appeared: [{ role: 'alert' as const, text: 'confirmed', selector: '[data-testid="result"]' }], disappeared: [] };
  const result = await runSpec(authorized('/dialog', { outcome }).spec, 'reg-dialog');
  expect(result.output).toBe('');
  expect(result.passed).toBe(true);
});
