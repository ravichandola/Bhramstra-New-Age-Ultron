// @vitest-environment node
import { createRunner, createSentTransport, type Transport } from '@bhramastra/api-core';
import { startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeQueue } from './fakeQueue.ts';
import type { JobQueue } from './queue.ts';
import { createSuiteRunHandler } from './suiteRunHandler.ts';
import { HandlerTable, createWorker } from './worker.ts';

let fixture: WorkbenchFixtureServer;
beforeAll(async () => { fixture = await startWorkbenchFixtureServer(); });
afterAll(async () => { await fixture.close(); });

const caps = {
  runner: 'cloud' as const, protocol: 1, forbiddenHeaders: false, redirectHops: false, cookieJar: false, phaseTiming: false,
  http2: false, maxBodyBytes: 4096, privateNetwork: true, cookieHeader: false, rawCapture: true, concurrentSends: false,
};
const id = '00000000-0000-4000-8000-000000000001';
const suite = (steps: object[]) => ({ steps: steps.map((s, i) => ({ id: `s${i + 1}`, requestId: id, requestRevision: 1, onFail: 'continue', ...s })), data: null });
const def = (method: string, path: string) => ({
  id: 'r', revision: 1, method, url: `${fixture.origin}${path}`, query: [], headers: [], auth: { type: 'none' },
  body: method === 'GET' ? { kind: 'none' } : { kind: 'raw', mime: 'text/plain', text: 'x' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 2000, totalMs: 3000 } },
});
const requests: Record<string, { method: string; path: string }> = { s1: { method: 'POST', path: '/echo' }, s2: { method: 'GET', path: '/echo' } };

/** Handler over the real fixture server. `hold` is a promise a send waits on after `onSent`, to stage a crash. */
function handlerWith(sends: { n: number }, hold?: { until: Promise<void>; reached: () => void }) {
  return createSuiteRunHandler((job, sink) => {
    const real: Transport = {
      capabilities: () => caps,
      send: async (request, { signal, onSent }) => {
        sends.n++;
        onSent();
        if (hold) { hold.reached(); await hold.until; return { outcome: 'outcome_unknown' }; }
        try {
          const r = await fetch(request.url, { method: request.method, headers: request.headers, signal, redirect: 'manual', ...(request.body?.kind === 'raw' ? { body: request.body.text } : {}) });
          return { outcome: 'response', status: r.status, headers: [...r.headers.entries()], body: r.body ?? undefined };
        } catch { return { outcome: 'outcome_unknown' }; }
      },
    };
    const { transport, probe } = createSentTransport(real);
    return {
      runner: createRunner({ transport, secrets: { resolve: async () => undefined }, checkDestination: async () => true }),
      probe, sink, clock: { now: () => Date.now() },
      loadStep: async (s) => ({ method: requests[s.id]!.method, definition: def(requests[s.id]!.method, requests[s.id]!.path) }),
    };
  });
}
const table = (h: ReturnType<typeof handlerWith>) => new HandlerTable().register('suite_run', h);

describe('worker', () => {
  it('claims a job, runs it through its handler and finishes it', async () => {
    const clock = { now: 1_000 };
    const fake = createFakeQueue(suite([{}, {}]), clock);
    const sends = { n: 0 };
    const worker = createWorker({ workerId: 'w1', queue: fake.queue, handlers: table(handlerWith(sends)), heartbeatMs: 5 });
    expect(await worker.tick()).toBe(true);
    expect(await worker.tick()).toBe(false);
    expect(fake.results).toEqual([{ verdict: 'passed', errorClass: null, cancelSent: null }]);
    expect(sends.n).toBe(2);
    expect(fake.events.map((e) => e.type)).toContain('step_finished');
  });

  it('finishes a job with an unknown handler as needing attention, without running anything', async () => {
    const fake = createFakeQueue(suite([{}]), { now: 0 });
    const worker = createWorker({ workerId: 'w', queue: fake.queue, handlers: new HandlerTable() });
    await worker.tick();
    expect(fake.results).toEqual([{ verdict: 'needs_attention', errorClass: 'unknown_handler', cancelSent: null }]);
  });

  it('refuses two handlers with one name', () => {
    expect(() => new HandlerTable().register('a', async () => ({ verdict: 'passed', cancelSent: null })).register('a', async () => ({ verdict: 'passed', cancelSent: null }))).toThrow(/already/);
  });

  it('stops the run when the next heartbeat says it was cancelled', async () => {
    const fake = createFakeQueue(suite([{}, {}]), { now: 0 });
    fake.job.cancelRequested = true;
    const sends = { n: 0 };
    let release!: () => void;
    const until = new Promise<void>((r) => { release = r; });
    const worker = createWorker({ workerId: 'w', queue: fake.queue, handlers: table(handlerWith(sends, { until, reached: () => undefined })), heartbeatMs: 5 });
    const done = worker.tick();
    await new Promise((r) => setTimeout(r, 30));
    release();
    await done;
    expect(fake.results[0]).toMatchObject({ verdict: 'cancelled', cancelSent: true });
    expect(sends.n).toBe(1);
  });

  it('chaos: a worker killed between onSent and the response never makes the write twice', async () => {
    const clock = { now: 1_000 };
    const fake = createFakeQueue(suite([{}, {}]), clock);
    const sends = { n: 0 };

    let reached!: () => void;
    const sentSeen = new Promise<void>((r) => { reached = r; });
    const never = new Promise<void>(() => undefined);
    const first = createWorker({ workerId: 'w1', queue: fake.queue, handlers: table(handlerWith(sends, { until: never, reached })), heartbeatMs: 1_000 });
    void first.tick();
    await sentSeen;
    await new Promise((r) => setTimeout(r, 10));
    expect(fake.steps.get('0:s1:1')).toMatchObject({ outcome: 'pending', sent: true });
    first.kill();

    clock.now += 61_000; // the lease runs out
    const second = createWorker({ workerId: 'w2', queue: fake.queue, handlers: table(handlerWith(sends)), heartbeatMs: 1_000 });
    expect(await second.tick()).toBe(true);

    expect(sends.n).toBe(2); // the POST once (first worker), then only the GET (second worker)
    expect(fake.steps.get('0:s1:1')).toMatchObject({ outcome: 'unknown', sent: true, verdict: 'needs_attention' });
    expect(fake.steps.get('0:s2:1')).toMatchObject({ outcome: 'response', verdict: 'passed' });
    expect(fake.results).toEqual([{ verdict: 'needs_attention', errorClass: null, cancelSent: null }]);
  });

  it('a stale worker cannot write after its lease was taken over', async () => {
    const clock = { now: 1_000 };
    const fake = createFakeQueue(suite([{}]), clock);
    const stale = (await fake.queue.claim('w1'))!;
    clock.now += 61_000;
    const fresh = (await fake.queue.claim('w2'))!;
    expect(fresh.attempt).toBe(2);
    const q: JobQueue = fake.queue;
    await expect(q.record(stale, { events: [{ type: 'row_started', data: {} }] })).rejects.toThrow(/no longer yours/);
    await expect(q.finish(stale, { verdict: 'passed', errorClass: null, cancelSent: null })).rejects.toThrow(/no longer yours/);
    await q.record(fresh, { events: [{ type: 'row_started', data: {} }] });
  });
});
