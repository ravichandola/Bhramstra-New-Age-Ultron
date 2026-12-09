import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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
let runsDir: string;
const token = 'e2e-token';

test.beforeAll(async () => {
  app = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    res.setHeader('content-type', 'text/html');
    if (path === '/fail') res.end(PAGE(NEVER));
    else if (path === '/late') res.end(PAGE(LATE));
    else if (path === '/flaky') { flakyHits += 1; res.end(PAGE(flakyHits === 1 ? NEVER : SHOWS)); }
    else res.end(PAGE(SHOWS));
  });
  await new Promise<void>((resolve) => app.listen(0, '127.0.0.1', resolve));
  const addr = app.address();
  appUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  runsDir = mkdtempSync(join(tmpdir(), 'bh-e2e-runs-'));
  companion = await startScanCompanionServer({ port: 0, pairingToken: token, runsDir });
});
test.afterAll(async () => {
  await companion.close();
  app.close();
  rmSync(runsDir, { recursive: true, force: true });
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
