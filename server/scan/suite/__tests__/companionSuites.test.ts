import { mkdtempSync, rmSync } from 'node:fs';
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

beforeEach(async () => {
  runsDir = mkdtempSync(join(tmpdir(), 'bh-runs-'));
  handle = await startScanCompanionServer({ port: 0, pairingToken: 'secret-token', allowedExtensionOrigin: EXT, runsDir, suiteRunner: fakeRunner as never });
});
afterEach(async () => {
  release?.();
  await handle.close();
  rmSync(runsDir, { recursive: true, force: true });
});

const call = (path: string, init: { method?: string; body?: unknown; token?: string | null; origin?: string } = {}) =>
  fetch(`${handle.baseUrl}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(init.token === null ? {} : { Authorization: `Bearer ${init.token ?? 'secret-token'}` }),
      ...(init.origin ? { Origin: init.origin } : {}),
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
