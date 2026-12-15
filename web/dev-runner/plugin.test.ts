// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FunctionalSpec } from '../src/domain/functionalTests';
import { TOKEN_HEADER } from './guard';
import { runnerEnabled } from './plugin';
import { functionalRoutes, MAX_BODY, type RouteDeps } from './routes';
import { RunnerBusyError } from './runner';
import { newRun, publicRun } from './runState';

const TOKEN = 't'.repeat(43);
const ID = '20261216T101530Z-abc123';
const SPECS: FunctionalSpec[] = [{ path: 'admin/members.spec.ts', area: 'admin', label: 'Members', tests: 5 }];
const RUN = publicRun(newRun(ID, { specs: [], grep: null, headed: false, rebuild: false }, new Date('2026-12-16T10:15:30Z'), 's1'));

const runner = {
  start: vi.fn(),
  list: vi.fn(),
  progress: vi.fn(),
  cancel: vi.fn(),
  activeId: vi.fn(() => null),
};

let server: Server;
let port: number;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'fr-plugin-'));
  mkdirSync(join(dir, ID, 'report'), { recursive: true });
  writeFileSync(join(dir, ID, 'report', 'index.html'), '<html>report</html>');
  const deps: RouteDeps = { runner, listSpecs: async () => SPECS, runsDir: dir, token: TOKEN, port: () => port };
  const handle = functionalRoutes(deps);
  server = createServer((req, res) => handle(req, res, () => { res.statusCode = 299; res.end('vite'); }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  vi.clearAllMocks();
});

interface Answer { status: number; body: string; headers: Record<string, string | string[] | undefined> }

/** A request with full control of the headers (fetch would not let us set Host). */
function call(method: string, path: string, opts: { headers?: Record<string, string>; body?: string; token?: boolean } = {}): Promise<Answer> {
  const headers: Record<string, string> = { host: `127.0.0.1:${port}`, ...(opts.token === false ? {} : { [TOKEN_HEADER]: TOKEN }), ...opts.headers };
  if (opts.body !== undefined && !headers['content-type']) headers['content-type'] = 'application/json';
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let body = '';
      res.on('data', (d: Buffer) => { body += d.toString(); });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}
const json = (a: Answer) => JSON.parse(a.body) as Record<string, unknown>;

describe('runnerEnabled', () => {
  it('is on only for vite in development', () => {
    expect(runnerEnabled({ command: 'serve', mode: 'development', isPreview: false }, {})).toBe(true);
  });
  it.each([
    ['a build', { command: 'build', mode: 'production', isPreview: false }, {}],
    ['vite preview', { command: 'serve', mode: 'production', isPreview: true }, {}],
    ['preview in development mode', { command: 'serve', mode: 'development', isPreview: true }, {}],
    ["the suite's console (mode e2e)", { command: 'serve', mode: 'e2e', isPreview: false }, {}],
    ['CI', { command: 'serve', mode: 'development', isPreview: false }, { CI: 'true' }],
    ['a functional run', { command: 'serve', mode: 'development', isPreview: false }, { BHRAMASTRA_FUNCTIONAL: '1' }],
  ] as const)('is off for %s', (_name, env, processEnv) => {
    expect(runnerEnabled(env, processEnv)).toBe(false);
  });
});

describe('routes', () => {
  it('leaves other URLs to Vite', async () => {
    expect((await call('GET', '/index.html')).status).toBe(299);
    expect((await call('GET', '/__functionalx')).status).toBe(299);
  });

  it('lists specs as JSON that is never cached', async () => {
    const answer = await call('GET', '/__functional/api/specs');
    expect(answer.status).toBe(200);
    expect(json(answer)).toEqual({ specs: SPECS });
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.headers['content-type']).toMatch(/^application\/json/);
  });

  it.each([
    ['no token', { token: false }],
    ['a rebinding host', { headers: { host: `evil.test:${0}` } }],
    ['a cross-site request', { headers: { 'sec-fetch-site': 'cross-site' } }],
    ['another origin', { headers: { origin: 'http://localhost:3000' } }],
  ])('refuses %s with 403 before doing anything', async (_name, opts) => {
    const answer = await call('GET', '/__functional/api/runs', opts);
    expect(answer.status).toBe(403);
    expect(runner.list).not.toHaveBeenCalled();
  });

  it('lists runs with a limit between 1 and 30', async () => {
    runner.list.mockResolvedValue({ active: null, runs: [RUN] });
    expect(json(await call('GET', '/__functional/api/runs?limit=500'))).toEqual({ active: null, runs: [RUN] });
    await call('GET', '/__functional/api/runs?limit=0');
    await call('GET', '/__functional/api/runs?limit=abc');
    await call('GET', '/__functional/api/runs?limit=5');
    expect(runner.list.mock.calls).toEqual([[30], [30], [30], [5]]);
  });

  it('starts a run with a checked request', async () => {
    runner.start.mockResolvedValue(RUN);
    const answer = await call('POST', '/__functional/api/runs', { body: JSON.stringify({ specs: ['admin/members.spec.ts'], grep: '@positive' }) });
    expect(answer.status).toBe(201);
    expect(json(answer)).toEqual({ run: RUN });
    expect(runner.start).toHaveBeenCalledWith({ specs: ['admin/members.spec.ts'], grep: '@positive', headed: false, rebuild: false });
  });

  it.each([
    ['an unknown spec', JSON.stringify({ specs: ['admin/gone.spec.ts'] }), 400],
    ['broken JSON', '{', 400],
    ['a body over 16 KB', JSON.stringify({ specs: [], pad: 'x'.repeat(MAX_BODY) }), 413],
  ])('refuses %s without starting', async (_name, body, status) => {
    expect((await call('POST', '/__functional/api/runs', { body })).status).toBe(status);
    expect(runner.start).not.toHaveBeenCalled();
  });

  it('refuses a POST that is not JSON (an HTML form from another page)', async () => {
    expect((await call('POST', '/__functional/api/runs', { body: 'specs=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(415);
  });

  it('answers 409 with the active run when one is going', async () => {
    runner.start.mockRejectedValue(new RunnerBusyError(ID));
    const answer = await call('POST', '/__functional/api/runs', { body: JSON.stringify({ specs: [] }) });
    expect(answer.status).toBe(409);
    expect(json(answer)).toEqual({ error: 'A run is already going. Wait for it, or cancel it.', active: ID });
  });

  it('answers 500 without details when the runner breaks', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    runner.start.mockRejectedValue(new Error('disk full at /secret/path'));
    const answer = await call('POST', '/__functional/api/runs', { body: JSON.stringify({ specs: [] }) });
    expect(answer.status).toBe(500);
    expect(answer.body).not.toContain('/secret/path');
    quiet.mockRestore();
  });

  it('reads progress after a sequence number, or 404', async () => {
    runner.progress.mockResolvedValueOnce({ run: RUN, events: [], next: 7 }).mockResolvedValueOnce(null);
    expect(json(await call('GET', `/__functional/api/runs/${ID}?after=7`))).toEqual({ run: RUN, events: [], next: 7 });
    expect(runner.progress).toHaveBeenCalledWith(ID, 7);
    expect((await call('GET', `/__functional/api/runs/${ID}?after=-3`)).status).toBe(404);
    expect(runner.progress).toHaveBeenLastCalledWith(ID, 0);
  });

  it('cancels the active run, or 409', async () => {
    runner.cancel.mockResolvedValueOnce(RUN).mockResolvedValueOnce(null);
    expect((await call('POST', `/__functional/api/runs/${ID}/cancel`, { body: '{}' })).status).toBe(202);
    expect((await call('POST', `/__functional/api/runs/${ID}/cancel`, { body: '{}' })).status).toBe(409);
  });

  it('answers 404 for unknown routes and bad run ids', async () => {
    expect((await call('GET', '/__functional/api/nope')).status).toBe(404);
    expect((await call('GET', '/__functional/api/runs/..%2f..')).status).toBe(404);
    expect((await call('DELETE', '/__functional/api/runs')).status).toBe(404);
    expect(runner.progress).not.toHaveBeenCalled();
  });
});

describe('reports', () => {
  it('serves a report file without the token, read only and not sniffed', async () => {
    const answer = await call('GET', `/__functional/reports/${ID}/`, { token: false, headers: { 'sec-fetch-site': 'same-origin' } });
    expect(answer.status).toBe(200);
    expect(answer.body).toBe('<html>report</html>');
    expect(answer.headers['x-content-type-options']).toBe('nosniff');
    expect(answer.headers['content-type']).toBe('text/html; charset=utf-8');
    expect((await call('HEAD', `/__functional/reports/${ID}/index.html`, { token: false })).body).toBe('');
  });

  it('adds the slash so the relative links work', async () => {
    const answer = await call('GET', `/__functional/reports/${ID}`, { token: false });
    expect(answer.status).toBe(302);
    expect(answer.headers.location).toBe(`/__functional/reports/${ID}/`);
  });

  it.each([
    ['a path out of the report', `/__functional/reports/${ID}/..%2frun.json`, {}, 404],
    ['a bad run id', '/__functional/reports/..%2f..%2fpackage.json/x', {}, 404],
    ['another site', `/__functional/reports/${ID}/`, { 'sec-fetch-site': 'cross-site' }, 403],
    ['a rebinding host', `/__functional/reports/${ID}/`, { host: 'evil.test' }, 403],
  ])('refuses %s', async (_name, path, headers, status) => {
    expect((await call('GET', path, { token: false, headers })).status).toBe(status);
  });

  it('refuses writes', async () => {
    expect((await call('POST', `/__functional/reports/${ID}/`, { token: false, body: '{}' })).status).toBe(405);
  });
});
