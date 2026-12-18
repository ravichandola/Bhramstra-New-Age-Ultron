import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunEvent } from '../src/regression/protocol';
import { startScanCompanionServer, type CompanionServerHandle } from '../server/scan/companion';
import { authorizedTestCase } from '../server/scan/suite/__tests__/fixtures';

// Phase 3: a suite of authorized tests runs through the real companion in ONE `playwright test` run.
test.use({ headless: true });

const PAGE = (body: string) => `<!doctype html><title>t</title><button data-testid="go">Go</button><div data-testid="result"></div><script>${body}</script>`;
const SHOWS = `document.querySelector('[data-testid=go]').onclick = () => { document.querySelector('[data-testid=result]').setAttribute('role','alert'); document.querySelector('[data-testid=result]').textContent = 'Done'; };`;
const NEVER = `document.querySelector('[data-testid=go]').onclick = () => {};`;
const LATE = `document.querySelector('[data-testid=go]').onclick = () => { setTimeout(() => { document.querySelector('[data-testid=result]').textContent = 'Done'; }, 60000); };`;

let app: Server;
let appUrl = '';
let flakyHits = 0;
let companion: CompanionServerHandle;
let authDir: string;
let logins = 0;
let sessionValid = true;
let runsDir: string;
const token = 'e2e-token';

test.beforeAll(async () => {
  app = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    res.setHeader('content-type', 'text/html');
    const signedIn = /(?:^|; )sid=ok(?:;|$)/.test(req.headers.cookie ?? '') && sessionValid;
    if (path === '/login' && req.method === 'GET') {
      res.end('<!doctype html><title>Sign in</title><form method="post" action="/login"><input name="username"><input type="password" name="password"><button type="submit">Sign in</button></form>');
      return;
    }
    if (path === '/login' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        // A security check for automated browsers: no redirect, just a refusal page.
        if (new URLSearchParams(body).get('username') === 'bot') { res.end("<!doctype html><title>Sign in</title><h1>Couldn't sign you in</h1><p>This browser or app may not be secure.</p>"); return; }
        const ok = new URLSearchParams(body).get('password') === 'S3cret!pw';
        if (ok) { logins += 1; sessionValid = true; }
        res.writeHead(302, { Location: ok ? '/app' : '/login', ...(ok ? { 'Set-Cookie': 'sid=ok; Path=/' } : {}) });
        res.end();
      });
      return;
    }
    if (path === '/app') {
      if (!signedIn) { res.writeHead(302, { Location: '/login' }); res.end(); return; }
      res.end(PAGE(SHOWS));
      return;
    }
    if (path === '/fail') res.end(PAGE(NEVER));
    else if (path === '/mask') res.end(`<!doctype html><title>m</title><body style="margin:0;background:#fff"><input type="password" value="hunter2" style="position:absolute;left:20px;top:20px;width:240px;height:60px;background:#00aa00;border:0"><button data-testid="go" style="position:absolute;left:20px;top:200px">Go</button><div data-testid="result"></div><script>document.querySelector('[data-testid=go]').onclick = () => {};</script></body>`);
    else if (path === '/late') res.end(PAGE(LATE));
    // The server ended the session mid-run: every page is now the sign-in form.
    else if (path === '/dies') res.end('<!doctype html><title>Sign in</title><form><input name="username"><input type="password" name="password"></form>');
    else if (path === '/flaky') { flakyHits += 1; res.end(PAGE(flakyHits === 1 ? NEVER : SHOWS)); }
    else res.end(PAGE(SHOWS));
  });
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  const addr = app.address();
  appUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  runsDir = mkdtempSync(join(tmpdir(), 'bh-e2e-runs-'));
  authDir = join(mkdtempSync(join(tmpdir(), 'bh-e2e-auth-')), 'auth');
  companion = await startScanCompanionServer({ port: 0, pairingToken: token, runsDir, authDir });
});
test.afterAll(async () => {
  await companion.close();
  app.close();
  rmSync(runsDir, { recursive: true, force: true });
  rmSync(join(authDir, '..'), { recursive: true, force: true });
});

const api = (path: string, body?: unknown) =>
  fetch(`${companion.baseUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function events(runId: string): Promise<RunEvent[]> {
  return (await (await api(`/v1/runs/${runId}/events`)).text()).trim().split('\n').map((l) => JSON.parse(l) as RunEvent);
}

const tc = (id: string, route: string) => ({ testCase: authorizedTestCase(id, appUrl, { title: `Journey ${id}` }, route) });

test('pass, fail and flaky tests run in one Playwright run and are reported separately', async () => {
  flakyHits = 0;
  const started = await api('/v1/suites', { suiteId: 'default-suite', items: [tc('pass1', '/'), tc('fail1', '/fail'), tc('flaky1', '/flaky')] });
  expect(started.status).toBe(202);
  const { runId } = (await started.json()) as { runId: string };

  const all = await events(runId);
  const types = all.map((e) => e.type);
  expect(types[0]).toBe('run-start');
  expect(types.at(-1)).toBe('run-end');
  expect(types.filter((t) => t === 'test-end')).toHaveLength(3);

  const byId = new Map(all.flatMap((e) => (e.type === 'test-end' ? [[e.result.testCaseId, e.result] as const] : [])));
  expect(byId.get('pass1')).toMatchObject({ status: 'passed', attempts: 1, coverage: { steps: 1, asserted: 1 } });
  expect(byId.get('fail1')).toMatchObject({ status: 'failed', attempts: 2 });
  expect(byId.get('fail1')!.error).toBeTruthy();
  expect(byId.get('flaky1')).toMatchObject({ status: 'flaky', attempts: 2 });
  // The first failed attempt of the flaky test keeps its evidence even though the retry passed.
  expect(byId.get('flaky1')!.artifacts.some((a) => a.kind === 'screenshot' && a.attempt === 0)).toBe(true);
  for (const a of byId.get('fail1')!.artifacts) expect(existsSync(join(runsDir, runId, a.path))).toBe(true);

  const end = all.at(-1)!;
  expect(end).toMatchObject({ type: 'run-end', outcome: 'completed', summary: { total: 3, passed: 1, failed: 1, flaky: 1 } });

  // The failing test's screenshot is in the HTML report, with its step, error and context evidence.
  const report = await api(`/v1/runs/${runId}/report.html`);
  expect(report.status).toBe(200);
  const html = await report.text();
  expect(html).toContain('Journey fail1');
  expect(html).toContain('src="data:image/jpeg;base64,');
  expect(html).toContain('Failed step');
  const ctxRef = byId.get('fail1')!.artifacts.find((a) => a.kind === 'context')!;
  const ctx = (await (await api(`/v1/runs/${runId}/${ctxRef.path.replace(/^artifacts\//, 'artifacts/')}`)).json()) as { url: string; aria: string; consoleErrors: string[] };
  expect(ctx.url).toBe(`${appUrl}/fail`);
  expect(ctx.aria).toContain('button');
  expect(Array.isArray(ctx.consoleErrors)).toBe(true);
  expect(byId.get('fail1')!.artifacts.some((a) => a.kind === 'trace')).toBe(true);
  // Every step is listed with what it did and expected; the failed one is marked and the ones after it did not run.
  const failedSteps = byId.get('fail1')!.steps ?? [];
  const failedAt = failedSteps.findIndex((st) => st.status === 'failed');
  expect(failedAt).toBeGreaterThanOrEqual(0);
  expect(failedSteps.slice(0, failedAt).every((st) => st.status === 'passed' && typeof st.durationMs === 'number')).toBe(true);
  expect(failedSteps.slice(failedAt + 1).every((st) => st.status === 'not-run')).toBe(true);
  expect(failedSteps.every((st) => typeof st.action === 'string' && st.action.length > 0)).toBe(true);
  expect(failedSteps.at(-1)).toMatchObject({ type: 'safety', status: 'not-run' });
  const passedSteps = byId.get('pass1')!.steps ?? [];
  expect(passedSteps.length).toBeGreaterThan(1);
  expect(passedSteps.every((st) => st.status === 'passed')).toBe(true);
  expect(passedSteps.at(-1)).toMatchObject({ type: 'safety', status: 'passed' });
  expect(html).toContain('<th>Data used</th><th>Expected</th><th>Result</th>');
  expect(html).toContain('did not run because an earlier step failed');
  const jsonReport = JSON.parse(await (await api(`/v1/runs/${runId}/report.json`)).text());
  expect(jsonReport.results.find((r: { testCaseId: string }) => r.testCaseId === 'fail1').steps).toEqual(failedSteps);
  const junit = await (await api(`/v1/runs/${runId}/report.xml`)).text();
  expect(junit).toMatch(/step (Failed|Not met):/);
  expect(junit).toContain('step Not run:');
  expect(JSON.parse(await (await api(`/v1/runs/${runId}/report.json`)).text()).run.summary).toMatchObject({ failed: 1, flaky: 1, passed: 1 });
  expect(await (await api(`/v1/runs/${runId}/report.xml`)).text()).toContain('<failure');
  const zip = Buffer.from(await (await api(`/v1/runs/${runId}/bundle.zip`)).arrayBuffer());
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  expect(zip.includes(Buffer.from('report.html'))).toBe(true);
});

test('a 300-step test case that takes over 60 s runs to the end, because its time budget grows with its length', async () => {
  test.setTimeout(240_000);
  // Three steps wait 25 s each, so the run needs about 80 s: more than the 60 s every test used to get.
  const base = authorizedTestCase('long300', appUrl, { title: 'Journey long300' });
  const click = base.recording!.actions[0]!;
  const actions = Array.from({ length: 300 }, (_, i) => ({ ...click, id: `long300-${i}`, step: i + 1, timestamp: i + 1, ...(i % 100 === 50 ? { pauseSec: 25 } : {}) }));
  const long = { ...base, recording: { ...base.recording!, actions }, steps: actions.map((a, i) => ({ ...base.steps[0]!, id: `s${i}`, actionId: a.id, step: i + 1 })) };
  const started = await api('/v1/suites', { suiteId: 'default-suite', items: [{ testCase: long }] });
  expect(started.status).toBe(202);
  const { runId } = (await started.json()) as { runId: string };
  const all = await events(runId);
  const result = all.flatMap((e) => (e.type === 'test-end' ? [e.result] : []))[0]!;
  expect(result).toMatchObject({ status: 'passed', attempts: 1 });
  expect(result.durationMs).toBeGreaterThan(60_000);
  expect(all.at(-1)).toMatchObject({ type: 'run-end', outcome: 'completed', summary: { total: 1, passed: 1 } });
});

test('failure screenshots hide password fields', async ({ page }) => {
  const started = await api('/v1/suites', { suiteId: 'default-suite', items: [tc('mask1', '/mask')] });
  const { runId } = (await started.json()) as { runId: string };
  const result = (await events(runId)).flatMap((e) => (e.type === 'test-end' ? [e.result] : []))[0]!;
  expect(result.status).toBe('failed');
  const shot = result.artifacts.find((a) => a.kind === 'screenshot' && a.attempt === 0)!;
  const bytes = Buffer.from(await (await api(`/v1/runs/${runId}/${shot.path}`)).arrayBuffer());
  const pixel = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return Array.from(ctx.getImageData(100, 50, 1, 1).data);
  }, bytes.toString('base64'));
  // The page painted this box green; the screenshot covers it with the mask colour instead.
  const [r, g, b] = pixel as [number, number, number];
  expect(r).toBeGreaterThan(180);
  expect(g).toBeLessThan(90);
  expect(b).toBeGreaterThan(180);
});

test('a base URL override points every test at another address', async () => {
  const started = await api('/v1/suites', { suiteId: 'default-suite', baseUrl: appUrl, items: [tc('override1', '/')] });
  const { runId } = (await started.json()) as { runId: string };
  const end = (await events(runId)).at(-1)!;
  expect(end).toMatchObject({ type: 'run-end', summary: { passed: 1 } });
});

test('Stop ends a long run, marks the rest skipped and frees the lock', async () => {
  const started = await api('/v1/suites', { suiteId: 'default-suite', items: [tc('late1', '/late'), tc('late2', '/late'), tc('late3', '/late')] });
  const { runId } = (await started.json()) as { runId: string };
  expect((await api('/v1/suites', { suiteId: 'default-suite', items: [tc('x', '/')] })).status).toBe(409);
  await new Promise((r) => setTimeout(r, 3000));
  const t0 = Date.now();
  const stopped = await api(`/v1/runs/${runId}/stop`, {});
  expect(stopped.status).toBe(200);
  expect(Date.now() - t0).toBeLessThan(20_000);
  const all = await events(runId);
  expect(all.at(-1)).toMatchObject({ type: 'run-end', outcome: 'stopped' });
  const results = all.flatMap((e) => (e.type === 'test-end' ? [e.result] : []));
  expect(results).toHaveLength(3);
  expect(results.every((r) => r.status === 'skipped' || r.status === 'failed')).toBe(true);
  const next = await api('/v1/suites', { suiteId: 'default-suite', items: [tc('after', '/')] });
  expect(next.status).toBe(202);
  const nextEnd = (await events(((await next.json()) as { runId: string }).runId)).at(-1)!;
  expect(nextEnd).toMatchObject({ type: 'run-end', summary: { passed: 1 } });
});

test.describe('a suite behind a login', () => {
  const creds = { username: 'alice', password: 'S3cret!pw' };
  const auth = (withCreds: boolean) => ({ profile: 'e2e-login', loginPath: '/login', probePath: '/app', ...(withCreds ? { credentials: creds } : {}) });
  const run = async (withCreds: boolean) => {
    const started = await api('/v1/suites', { suiteId: 'default-suite', auth: auth(withCreds), items: [tc('secured1', '/app')] });
    expect(started.status).toBe(202);
    const { runId } = (await started.json()) as { runId: string };
    return { runId, all: await events(runId) };
  };
  test.describe.configure({ mode: 'serial' });

  test('signs in once, saves the login with mode 0600 and reuses it on the next run', async () => {
    logins = 0;
    const first = await run(true);
    expect(first.all.at(-1)).toMatchObject({ type: 'run-end', outcome: 'completed', summary: { passed: 1 } });
    expect(first.all.filter((e) => e.type === 'auth').map((e) => (e as { status: string }).status)).toEqual(['checking', 'ok']);
    expect(logins).toBe(1);
    const file = join(authDir, 'e2e-login.json');
    expect(statSync(file).mode & 0o777).toBe(0o600);

    // No credentials this time: the saved login is probed and reused, nobody signs in again.
    const second = await run(false);
    expect(second.all.at(-1)).toMatchObject({ type: 'run-end', outcome: 'completed', summary: { passed: 1 } });
    expect(logins).toBe(1);
    const reused = second.all.find((e) => e.type === 'auth' && e.status === 'ok') as { message?: string } | undefined;
    expect(reused?.message).toContain('still valid');
  });

  test('an expired login is refreshed with the credentials, or fails clearly without them', async () => {
    sessionValid = false; // the server no longer accepts the saved cookie
    const without = await run(false);
    expect(without.all.at(-1)).toMatchObject({ type: 'run-end', outcome: 'error' });
    expect((without.all.at(-1) as { errorMessage?: string }).errorMessage).toContain('SESSION_EXPIRED');
    expect((without.all.at(-1) as { errorMessage?: string }).errorMessage).toContain('Log in again');
    const skipped = without.all.flatMap((e) => (e.type === 'test-end' ? [e.result] : []));
    expect(skipped[0]).toMatchObject({ status: 'skipped' });

    const before = logins;
    const refreshed = await run(true);
    expect(refreshed.all.at(-1)).toMatchObject({ outcome: 'completed', summary: { passed: 1 } });
    expect(logins).toBe(before + 1);
  });

  test('a provider that refuses the automated sign-in fails with what to do', async () => {
    sessionValid = false;
    const started = await api('/v1/suites', { suiteId: 'default-suite', auth: { ...auth(true), credentials: { username: 'bot', password: 'S3cret!pw' } }, items: [tc('blocked1', '/app')] });
    const { runId } = (await started.json()) as { runId: string };
    const end = (await events(runId)).at(-1) as { outcome?: string; errorMessage?: string };
    expect(end.outcome).toBe('error');
    expect(end.errorMessage).toContain('LOGIN_BLOCKED');
    expect(end.errorMessage).toContain('Log in again');
    expect(end.errorMessage).not.toContain('S3cret!pw');
  });

  test('a login that ends in the middle of the run is reported as an expired login, not an app bug', async () => {
    test.setTimeout(120_000); // the click waits 15 s for a button that is gone, on each of two attempts
    const started = await api('/v1/suites', { suiteId: 'default-suite', auth: auth(true), items: [tc('dies', '/dies')] });
    const { runId } = (await started.json()) as { runId: string };
    const all = await events(runId);
    const result = all.flatMap((e) => (e.type === 'test-end' ? [e.result] : []))[0]!;
    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/^SESSION_EXPIRED: the app asked for a sign-in in the middle of the run/);
  });

  test('the password never reaches events, the run folder or the saved login', async () => {
    const { runId, all } = await run(true);
    expect(JSON.stringify(all)).not.toContain(creds.password);
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
    for (const file of walk(join(runsDir, runId))) expect(readFileSync(file).toString('latin1')).not.toContain(creds.password);
    expect(readFileSync(join(authDir, 'e2e-login.json'), 'utf8')).not.toContain(creds.password);
  });
});
