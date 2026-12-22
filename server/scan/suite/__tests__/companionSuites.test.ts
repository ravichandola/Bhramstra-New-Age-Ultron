import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RunEvent } from '../../../../src/regression/protocol.ts';
import { startScanCompanionServer, type CompanionServerHandle } from '../../companion.ts';
import type { RunnerOptions, RunnerOutcome } from '../runner.ts';
import { authorizedTestCase } from './fixtures.ts';

const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
let handle: CompanionServerHandle;
let runsDir: string;
let release: (() => void) | undefined;
let authDir: string;
const opened: string[] = [];

/** A runner that finishes when the test says so, or when stopped. No browser. */
async function fakeRunner(req: { items: { testCase: { id: string; title: string } }[] }, opts: RunnerOptions): Promise<RunnerOutcome> {
  const results = req.items.map((i, index) => ({ testCaseId: i.testCase.id, title: i.testCase.title, status: 'passed' as const, attempts: 1, durationMs: 5, artifacts: [], index }));
  opts.onEvent({ type: 'test-start', index: 0, testCaseId: results[0]!.testCaseId, attempt: 0 });
  const stopped = await new Promise<boolean>((resolve) => {
    release = () => resolve(false);
    opts.signal.addEventListener('abort', () => resolve(true), { once: true });
  });
  if (stopped) return { outcome: 'stopped', results: [], durationMs: 5 };
  for (const r of results) opts.onEvent({ type: 'test-end', index: r.index, result: r });
  return { outcome: 'completed', results: [], durationMs: 5 };
}

let releaseReplay: (() => void) | undefined;
/** Sees the signal each replay is given (tests only). */
let replaySignal: ((signal?: AbortSignal) => void) | undefined;
/** A replay that ends when the test says so. No browser. */
async function fakeReplay(_req: unknown, opts: { signal?: AbortSignal }): Promise<{ passed: boolean; durationMs: number; steps: never[] }> {
  replaySignal?.(opts.signal);
  const aborted = await new Promise<boolean>((resolve) => {
    releaseReplay = () => resolve(false);
    opts.signal?.addEventListener('abort', () => resolve(true), { once: true });
  });
  return { passed: !aborted, durationMs: 7, steps: [] };
}

beforeEach(async () => {
  runsDir = mkdtempSync(join(tmpdir(), 'bh-runs-'));
  authDir = join(mkdtempSync(join(tmpdir(), 'bh-authdir-')), 'auth');
  opened.length = 0;
  const loginLauncher = async () => ({
    newContext: async () => ({
      storageState: async () => ({ cookies: [{ name: 'sid', value: 'v' }] }),
      newPage: async () => ({ goto: async (url: string) => { opened.push(url); } }),
      close: async () => {},
      on: () => {},
    }),
    close: async () => {},
  });
  handle = await startScanCompanionServer({ port: 0, pairingToken: 'secret-token', allowedExtensionOrigin: EXT, runsDir, authDir, suiteRunner: fakeRunner as never, replayRunner: fakeReplay as never, loginLauncher });
});
afterEach(async () => {
  release?.();
  replaySignal = undefined;
  await handle.close();
  rmSync(runsDir, { recursive: true, force: true });
  rmSync(join(authDir, '..'), { recursive: true, force: true });
});

const call = (path: string, init: { method?: string; body?: unknown; token?: string | null; origin?: string; async?: boolean; replayId?: string } = {}) =>
  fetch(`${handle.baseUrl}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(init.token === null ? {} : { Authorization: `Bearer ${init.token ?? 'secret-token'}` }),
      ...(init.origin ? { Origin: init.origin } : {}),
      ...(init.async ? { 'X-Bhramastra-Replay-Async': '1' } : {}),
      ...(init.replayId ? { 'X-Bhramastra-Replay-Id': init.replayId } : {}),
      'Content-Type': 'application/json',
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });

const suiteBody = (ids = ['a', 'b'], baseUrl?: string) => ({
  suiteId: 'default-suite',
  ...(baseUrl ? { baseUrl } : {}),
  items: ids.map((id) => ({ testCase: authorizedTestCase(id) })),
});

describe('regression routes: pairing token and origin policy', () => {
  it.each([
    ['POST', '/v1/suites', {}],
    ['GET', '/v1/runs/abcdefgh-1234', undefined],
    ['GET', '/v1/runs/abcdefgh-1234/events', undefined],
    ['POST', '/v1/runs/abcdefgh-1234/stop', {}],
  ])('%s %s needs the pairing token', async (method, path, body) => {
    expect((await call(path, { method, body, token: null })).status).toBe(401);
    expect((await call(path, { method, body, token: 'wrong' })).status).toBe(401);
  });

  it('refuses a foreign browser origin', async () => {
    expect((await call('/v1/suites', { body: suiteBody(), origin: 'https://evil.example.com' })).status).toBe(403);
  });

  it('allows a local address, and refuses a public one that was not allowed explicitly', async () => {
    expect((await call('/v1/suites', { body: suiteBody(['a']) })).status).toBe(202);
    release?.();
    await new Promise((r) => setTimeout(r, 30));
    const blocked = await call('/v1/suites', { body: suiteBody(['a'], 'https://staging.example.com') });
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).error).toContain('BHRAMASTRA_ALLOWED_ORIGIN=https://staging.example.com');
  });
});

describe('regression routes: validation', () => {
  it('rejects bad bodies without starting anything', async () => {
    expect((await call('/v1/suites', { body: { suiteId: 's', items: [] } })).status).toBe(400);
    expect((await call('/v1/suites', { body: { suiteId: '../x', items: [] } })).status).toBe(400);
    const draft = authorizedTestCase('d', undefined, { status: 'draft' });
    const r = await call('/v1/suites', { body: { suiteId: 's', items: [{ testCase: draft }] } });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toContain('not authorized');
    expect((await fetch(`${handle.baseUrl}/v1/suites`, { method: 'POST', headers: { Authorization: 'Bearer secret-token' }, body: '{nope' })).status).toBe(400);
  });

  it('answers 404 for unknown runs', async () => {
    expect((await call('/v1/runs/00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await call('/v1/runs/00000000-0000-0000-0000-000000000000/stop', { method: 'POST', body: {} })).status).toBe(404);
  });
});

describe('regression routes: run lifecycle', () => {
  it('allows one run at a time, streams events as NDJSON and finishes', async () => {
    const started = await call('/v1/suites', { body: suiteBody() });
    expect(started.status).toBe(202);
    const { runId, tests } = (await started.json()) as { runId: string; tests: unknown[] };
    expect(tests).toHaveLength(2);

    const second = await call('/v1/suites', { body: suiteBody(['c']) });
    expect(second.status).toBe(409);
    expect((await second.json()).activeRunId).toBe(runId);

    const stream = await call(`/v1/runs/${runId}/events`);
    expect(stream.headers.get('content-type')).toContain('application/x-ndjson');
    setTimeout(() => release?.(), 50);
    const lines = (await stream.text()).trim().split('\n').map((l) => JSON.parse(l) as RunEvent);
    expect(lines.map((e) => e.type)).toEqual(['run-start', 'test-start', 'test-end', 'test-end', 'run-end']);
    const end = lines.at(-1)!;
    expect(end).toMatchObject({ type: 'run-end', outcome: 'completed', summary: { total: 2, passed: 2, failed: 0 } });

    // A finished run can be replayed from the start, and a new run may begin.
    const again = await (await call(`/v1/runs/${runId}/events`)).text();
    expect(again.trim().split('\n')).toHaveLength(5);
    const snap = (await (await call(`/v1/runs/${runId}`)).json()).snapshot;
    expect(snap).toMatchObject({ phase: 'completed', statuses: { 0: 'passed', 1: 'passed' } });
    expect((await call('/v1/suites', { body: suiteBody(['c']) })).status).toBe(202);
  });

  it('Stop ends the run and marks it stopped', async () => {
    const { runId } = (await (await call('/v1/suites', { body: suiteBody() })).json()) as { runId: string };
    const stopped = await call(`/v1/runs/${runId}/stop`, { method: 'POST', body: {} });
    expect(stopped.status).toBe(200);
    expect((await stopped.json()).snapshot.phase).toBe('stopped');
    const events = (await (await call(`/v1/runs/${runId}/events`)).text()).trim().split('\n').map((l) => JSON.parse(l) as RunEvent);
    expect(events.at(-1)).toMatchObject({ type: 'run-end', outcome: 'stopped' });
    // Stopping again is harmless and the lock is free.
    expect((await call(`/v1/runs/${runId}/stop`, { method: 'POST', body: {} })).status).toBe(200);
    expect((await call('/v1/suites', { body: suiteBody(['z']) })).status).toBe(202);
  });
});

describe('auth routes', () => {
  it.each([
    ['GET', '/v1/auth/status?profile=p', undefined],
    ['POST', '/v1/auth/login-once', {}],
    ['POST', '/v1/auth/login-once/abcdefgh-1234/finish', {}],
    ['POST', '/v1/auth/forget', {}],
  ])('%s %s needs the pairing token', async (method, path, body) => {
    expect((await call(path, { method, body, token: null })).status).toBe(401);
  });

  it('reports whether a login is saved, and rejects bad profile names', async () => {
    expect((await call('/v1/auth/status?profile=staging.example.com')).status).toBe(200);
    expect(await (await call('/v1/auth/status?profile=staging.example.com')).json()).toEqual({ exists: false });
    expect((await call('/v1/auth/status?profile=../etc')).status).toBe(400);
    expect((await call('/v1/auth/status')).status).toBe(400);
  });

  it('Log in once opens the address, saves on Done with mode 0600, and the status then says saved', async () => {
    const started = await call('/v1/auth/login-once', { body: { baseUrl: 'http://127.0.0.1:5555', loginPath: '/login' } });
    expect(started.status).toBe(202);
    const { loginId, profile } = (await started.json()) as { loginId: string; profile: string };
    expect(profile).toBe('127.0.0.1_5555');
    expect(opened).toEqual(['http://127.0.0.1:5555/login']);
    expect((await call('/v1/auth/login-once', { body: { baseUrl: 'http://127.0.0.1:5555' } })).status).toBe(409);
    expect((await call(`/v1/auth/login-once/${loginId}/finish`, { body: {} })).status).toBe(200);
    expect((statSync(join(authDir, `${profile}.json`)).mode & 0o777)).toBe(0o600);
    expect(await (await call(`/v1/auth/status?profile=${profile}`)).json()).toMatchObject({ exists: true });
    expect((await call(`/v1/auth/login-once/${loginId}/finish`, { body: {} })).status).toBe(404);
    expect((await call('/v1/auth/forget', { body: { profile } })).status).toBe(200);
    expect(await (await call(`/v1/auth/status?profile=${profile}`)).json()).toEqual({ exists: false });
  });

  it('applies the origin policy and validates the body', async () => {
    const blocked = await call('/v1/auth/login-once', { body: { baseUrl: 'https://login.example.com' } });
    expect(blocked.status).toBe(403);
    expect((await call('/v1/auth/login-once', { body: { baseUrl: 'ftp://x' } })).status).toBe(400);
    expect((await call('/v1/auth/login-once', { body: { baseUrl: 'http://127.0.0.1:1', loginPath: 'javascript:alert(1)' } })).status).toBe(400);
    expect((await call('/v1/auth/login-once', { body: { baseUrl: 'http://127.0.0.1:1', profile: '../x' } })).status).toBe(400);
    expect((await call('/v1/auth/login-once', { body: { baseUrl: 'http://u:p@127.0.0.1:1' } })).status).toBe(400);
  });
});

describe('report and artifact routes', () => {
  async function finishedRun() {
    const { runId } = (await (await call('/v1/suites', { body: { ...suiteBody(['a']), suiteName: 'Checkout suite' } })).json()) as { runId: string };
    release?.();
    await (await call(`/v1/runs/${runId}/events`)).text();
    await new Promise((r) => setTimeout(r, 100));
    return runId;
  }

  it('serves the HTML, JSON and JUnit reports of a finished run, and the bundle', async () => {
    const runId = await finishedRun();
    const html = await call(`/v1/runs/${runId}/report.html`);
    expect(html.status).toBe(200);
    expect(html.headers.get('content-type')).toContain('text/html');
    expect(await html.text()).toContain('Checkout suite');
    const json = await (await call(`/v1/runs/${runId}/report.json`)).json();
    expect(json).toMatchObject({ run: { id: runId, summary: { total: 1, passed: 1 } } });
    expect(await (await call(`/v1/runs/${runId}/report.xml`)).text()).toContain('<testsuites');
    const zip = await call(`/v1/runs/${runId}/bundle.zip`);
    expect(zip.status).toBe(200);
    expect(zip.headers.get('content-type')).toBe('application/zip');
    expect((await zip.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });

  it('refuses the bundle while the run is still going, and unknown reports', async () => {
    const { runId } = (await (await call('/v1/suites', { body: suiteBody(['a']) })).json()) as { runId: string };
    expect((await call(`/v1/runs/${runId}/bundle.zip`)).status).toBe(404);
    expect((await call(`/v1/runs/${runId}/report.html`)).status).toBe(404);
    expect((await call(`/v1/runs/${runId}/report.exe`)).status).toBe(404);
  });

  it('serves artifacts from the run folder only, with the token', async () => {
    const runId = await finishedRun();
    const file = join(runsDir, runId, 'artifacts', 't1');
    mkdirSync(file, { recursive: true });
    writeFileSync(join(file, 'screenshot.jpeg'), 'JPEG');
    const ok = await call(`/v1/runs/${runId}/artifacts/t1/screenshot.jpeg`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/jpeg');
    expect(await ok.text()).toBe('JPEG');
    expect((await call(`/v1/runs/${runId}/artifacts/t1/screenshot.jpeg`, { token: null })).status).toBe(401);
    expect((await call(`/v1/runs/${runId}/artifacts/t1/missing.jpeg`)).status).toBe(404);
    expect((await call(`/v1/runs/${runId}/artifacts/t1`)).status).toBe(404);
  });

  it.each([
    '..%2F..%2Frun.json',
    '%2e%2e/%2e%2e/report.html',
    't1/..%2F..%2F..%2Frun.json',
    '..%5C..%5Crun.json',
    '%2Fetc%2Fpasswd',
    't1%00.jpeg',
  ])('does not let %s out of the artifacts folder', async (path) => {
    const runId = await finishedRun();
    const r = await call(`/v1/runs/${runId}/artifacts/${path}`);
    expect([400, 404]).toContain(r.status);
    expect(await r.text()).not.toContain('"suiteId"');
  });
});

describe('purge', () => {
  it('refuses while a run is going, then deletes every run folder', async () => {
    const { runId } = (await (await call('/v1/suites', { body: suiteBody(['a']) })).json()) as { runId: string };
    expect((await call('/v1/runs/purge', { body: {} })).status).toBe(409);
    release?.();
    await (await call(`/v1/runs/${runId}/events`)).text();
    await new Promise((r) => setTimeout(r, 100));
    expect((await call('/v1/runs/purge', { body: {} })).status).toBe(200);
    expect((await call(`/v1/runs/${runId}/report.html`)).status).toBe(404);
    expect((await call(`/v1/runs/${runId}`)).status).toBe(404);
    expect((await call('/v1/runs/purge', { body: {}, token: null })).status).toBe(401);
  });
});

describe('replay routes: long recordings', () => {
  const replayBody = (n: number) => ({
    session: { id: 's', origin: 'http://127.0.0.1:3000', baseUrl: 'http://127.0.0.1:3000', entryRoute: '/', targetLabel: 'App', startedAt: 0, segments: [], gaps: [] },
    actions: Array.from({ length: n }, (_, i) => ({ id: `a${i}`, sessionId: 's', step: i + 1, kind: 'click', label: 'button "Go"', timestamp: i + 1, selector: '#go', durationMs: 0, result: 'Clicked' })),
    checkpoints: [],
  });

  it('lists the long-recordings capability', async () => {
    expect((await (await call('/v1/health')).json()).capabilities).toContain('long-recordings');
  });

  it('keeps a short replay as one request', async () => {
    const pending = call('/v1/replays', { body: replayBody(3) });
    await new Promise((r) => setTimeout(r, 30));
    releaseReplay?.();
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ passed: true });
  });

  it('stops a short replay whose caller closes the request, and frees the companion', async () => {
    let stopped = false;
    let started!: () => void;
    const running = new Promise<void>((resolve) => { started = resolve; });
    replaySignal = (signal) => {
      signal?.addEventListener('abort', () => { stopped = true; }, { once: true });
      started();
    };
    // A raw request, closed by the client the way the extension's worker cancels it.
    const body = JSON.stringify(replayBody(3));
    const req = httpRequest(`${handle.baseUrl}/v1/replays`, { method: 'POST', headers: { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } });
    req.on('error', () => {});
    req.end(body);
    await running;

    req.destroy();

    await expect.poll(() => stopped, { timeout: 2000 }).toBe(true);
    // The stopped replay no longer holds the lock.
    const next = call('/v1/replays', { body: replayBody(3) });
    await new Promise((r) => setTimeout(r, 30));
    releaseReplay?.();
    expect((await next).status).toBe(200);
  });

  it('runs even a short panel replay as a job, so Cancel can stop it by its id', async () => {
    let stopped = false;
    replaySignal = (signal) => signal?.addEventListener('abort', () => { stopped = true; }, { once: true });
    const started = await call('/v1/replays', { body: replayBody(3), async: true });
    expect(started.status).toBe(202);
    const { jobId } = (await started.json()) as { jobId: string };

    expect((await call(`/v1/replays/${jobId}`, { method: 'DELETE' })).status).toBe(200);

    expect(stopped).toBe(true);
  });

  it('names the job after the panel request id, so Cancel can name it before the answer arrives', async () => {
    const started = await call('/v1/replays', { body: replayBody(3), async: true, replayId: 'panel-req-1' });
    expect(await started.json()).toEqual({ jobId: 'panel-req-1' });
    expect((await call('/v1/replays/panel-req-1', { method: 'DELETE' })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 30));
    expect(await (await call('/v1/replays/panel-req-1')).json()).toMatchObject({ status: 'done', result: { passed: false } });
  });

  it('never starts a replay whose Cancel arrived before its request', async () => {
    let ran = false;
    replaySignal = () => { ran = true; };
    expect((await call('/v1/replays/panel-req-2', { method: 'DELETE' })).status).toBe(200);

    const late = await call('/v1/replays', { body: replayBody(3), async: true, replayId: 'panel-req-2' });

    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ error: expect.stringContaining('cancelled before it started') });
    expect(ran).toBe(false);
    // The companion is free for the next replay.
    expect((await call('/v1/replays', { body: replayBody(3), async: true })).status).toBe(202);
  });

  it('stops a running replay when the companion closes', async () => {
    let stopped = false;
    replaySignal = (signal) => signal?.addEventListener('abort', () => { stopped = true; }, { once: true });
    expect((await call('/v1/replays', { body: replayBody(3), async: true })).status).toBe(202);

    await handle.close();

    expect(stopped).toBe(true);
    handle = await startScanCompanionServer({ port: 0, pairingToken: 'secret-token', allowedExtensionOrigin: EXT, runsDir, authDir, replayRunner: fakeReplay as never });
  });

  it('runs a long replay as a job the panel polls, then reports the result', async () => {
    const started = await call('/v1/replays', { body: replayBody(60), async: true });
    expect(started.status).toBe(202);
    const { jobId } = (await started.json()) as { jobId: string };
    expect((await (await call(`/v1/replays/${jobId}`)).json()).status).toBe('running');
    expect((await call('/v1/replays', { body: replayBody(60), async: true })).status).toBe(409);
    releaseReplay?.();
    await new Promise((r) => setTimeout(r, 30));
    expect(await (await call(`/v1/replays/${jobId}`)).json()).toMatchObject({ status: 'done', result: { passed: true } });
  });

  it('answers a caller that did not ask for a job in the same request, however long the replay', async () => {
    const pending = call('/v1/replays', { body: replayBody(60) });
    await new Promise((r) => setTimeout(r, 30));
    releaseReplay?.();
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ passed: true });
  });

  it('cancels a job with DELETE, which frees the companion', async () => {
    const { jobId } = (await (await call('/v1/replays', { body: replayBody(60), async: true })).json()) as { jobId: string };
    expect((await call(`/v1/replays/${jobId}`, { method: 'DELETE' })).status).toBe(200);
    expect((await call(`/v1/replays/${jobId}`, { method: 'DELETE', token: null })).status).toBe(401);
    await new Promise((r) => setTimeout(r, 30));
    expect(await (await call(`/v1/replays/${jobId}`)).json()).toMatchObject({ status: 'done', result: { passed: false } });
    const next = call('/v1/replays', { body: replayBody(3) });
    await new Promise((r) => setTimeout(r, 30));
    releaseReplay?.();
    expect((await next).status).toBe(200);
  });

  it('allows DELETE and the async header in the browser preflight', async () => {
    const res = await fetch(`${handle.baseUrl}/v1/replays/x`, { method: 'OPTIONS', headers: { Origin: EXT } });
    expect(res.headers.get('access-control-allow-methods')).toContain('DELETE');
    expect(res.headers.get('access-control-allow-headers')).toContain('X-Bhramastra-Replay-Async');
  });

  it('does not know a job it never had, so the panel can say the replay was interrupted', async () => {
    const res = await call('/v1/replays/00000000-0000-0000-0000-000000000000');
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('Replay was interrupted');
  });

  it('needs the pairing token for the job routes', async () => {
    expect((await call('/v1/replays/abc', { token: null })).status).toBe(401);
  });

  it('names the limit and the count past 2,000 items', async () => {
    const res = await call('/v1/replays', { body: replayBody(2001) });
    expect(res.status).toBe(400);
    const { error } = await res.json();
    expect(error).toContain('2001');
    expect(error).toContain('2000');
  });

  it('answers 413 for a body past the byte cap', async () => {
    const res = await call('/v1/replays', { body: { ...replayBody(1), pad: 'x'.repeat(25 * 1024 * 1024) } });
    expect(res.status).toBe(413);
    expect((await res.json()).error).toContain('24 MB');
  });
});
