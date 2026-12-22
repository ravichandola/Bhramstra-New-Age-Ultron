// @vitest-environment node
import { startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import type { SuiteStep } from '@bhramastra/api-contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRunner, type Transport } from '../runner.ts';
import {
  createSentTransport, isRepeatSafe, runSuite, type AssertionRecord, type LoadedStep, type ResumeEntry, type StepRecord, type SuiteRunnerPorts,
} from './run.ts';

let fixture: WorkbenchFixtureServer;
beforeAll(async () => { fixture = await startWorkbenchFixtureServer(); });
afterAll(async () => { await fixture.close(); });

const caps = {
  runner: 'cli' as const, protocol: 1, forbiddenHeaders: false, redirectHops: false, cookieJar: false, phaseTiming: false,
  http2: false, maxBodyBytes: 4096, privateNetwork: true, cookieHeader: false, rawCapture: true, concurrentSends: false,
};

/** A real HTTP transport. `failBeforeSend` makes the first N sends fail before any byte left. */
function httpTransport(opts: { failBeforeSend?: number; onSend?: () => void } = {}): Transport & { sends: number } {
  let failures = opts.failBeforeSend ?? 0;
  const t = {
    sends: 0,
    capabilities: () => caps,
    send: async (request, { signal, onSent }) => {
      if (failures > 0) { failures--; return { outcome: 'transport_error' as const, phase: 'tcp' as const }; }
      t.sends++;
      opts.onSend?.();
      onSent();
      try {
        const response = await fetch(request.url, {
          method: request.method, headers: request.headers, redirect: 'manual', signal,
          ...(request.body?.kind === 'raw' ? { body: request.body.text } : {}),
        });
        return { outcome: 'response' as const, status: response.status, headers: Array.from(response.headers.entries()), body: response.body ?? undefined };
      } catch {
        if (signal.aborted) return { outcome: 'cancelled' as never };
        return { outcome: 'outcome_unknown' as const };
      }
    },
  } as Transport & { sends: number };
  return t;
}

const def = (method: string, path: string, over: Record<string, unknown> = {}) => ({
  id: 'r', revision: 1, method, url: `${fixture.origin}${path}`, query: [], headers: [],
  auth: { type: 'none' }, body: method === 'GET' ? { kind: 'none' } : { kind: 'raw', text: 'x', mime: 'text/plain' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 2000, totalMs: 3000 } },
  ...over,
});
const step = (id: string, over: Partial<SuiteStep> = {}): SuiteStep => ({
  id, requestId: '00000000-0000-4000-8000-000000000001', requestRevision: 1, onFail: 'stop', ...over,
});

function setup(loaded: Record<string, LoadedStep>, transport: Transport = httpTransport(), extra: Partial<SuiteRunnerPorts> = {}) {
  const { transport: wrapped, probe } = createSentTransport(transport);
  const steps: StepRecord[] = [];
  const results: AssertionRecord[] = [];
  const events: { type: string; data: unknown }[] = [];
  let tick = 0;
  const ports: SuiteRunnerPorts = {
    runner: createRunner({ transport: wrapped, secrets: { resolve: async () => undefined }, checkDestination: async () => true }),
    probe,
    loadStep: async (s) => loaded[s.id]!,
    sink: { event: (type, data) => { events.push({ type, data }); }, step: (r) => { steps.push(r); }, assertions: (r) => { results.push(...r); } },
    clock: { now: () => (tick += 5) },
    ...extra,
  };
  return { ports, steps, results, events };
}
const last = (steps: StepRecord[], id: string, row = 0) => steps.filter((s) => s.step === id && s.rowIndex === row).at(-1)!;

describe('isRepeatSafe', () => {
  it('lets reads repeat, and a PUT only when flagged', () => {
    for (const m of ['GET', 'head', 'OPTIONS']) expect(isRepeatSafe(m)).toBe(true);
    for (const m of ['POST', 'PATCH', 'DELETE', 'PUT', 'PROPFIND']) expect(isRepeatSafe(m)).toBe(false);
    expect(isRepeatSafe('PUT', true)).toBe(true);
    expect(isRepeatSafe('POST', true)).toBe(false);
  });
});

describe('runSuite', () => {
  it('runs steps in order, passes values forward and judges the checks', async () => {
    const { ports, steps, results } = setup({
      a: { method: 'GET', definition: def('GET', '/echo?tag=one'), extractions: [{ name: 'seen', from: 'jsonPath', expr: '$.target' }],
        assertions: [{ type: 'status', op: 'eq', value: 200 }] },
      b: { method: 'GET', definition: def('GET', '/echo?prev={{seen}}'), assertions: [{ type: 'jsonPath', path: '$.method', op: 'eq', value: 'GET' }] },
    });
    const out = await runSuite({ steps: [step('a'), step('b')], data: null }, ports, new AbortController().signal);
    expect(out.verdict).toBe('passed');
    expect(steps.filter((s) => s.outcome === 'response').map((s) => [s.step, s.status, s.verdict])).toEqual([['a', 200, 'passed'], ['b', 200, 'passed']]);
    expect(results.map((r) => [r.step, r.verdict])).toEqual([['a', 'passed'], ['b', 'passed']]);
  });

  it('runs every data row in sequence and stops a row at its first failure', async () => {
    const { ports, steps } = setup({
      a: { method: 'GET', definition: def('GET', '/echo?u={{data.user}}'),
        assertions: [{ type: 'bodyContains', text: 'u=ann', caseSensitive: true }] },
      b: { method: 'GET', definition: def('GET', '/echo') },
    });
    const data = { columns: ['user'], rows: [{ user: 'ann' }, { user: 'bob' }] };
    const out = await runSuite({ steps: [step('a'), step('b')], data }, ports, new AbortController().signal);
    expect(out.verdict).toBe('failed');
    expect(last(steps, 'a', 0).verdict).toBe('passed');
    expect(last(steps, 'b', 0).verdict).toBe('passed');
    expect(last(steps, 'a', 1).verdict).toBe('failed');
    expect(last(steps, 'b', 1).outcome).toBe('skipped');
  });

  it('keeps going after a failure when the step says continue', async () => {
    const { ports, steps } = setup({
      a: { method: 'GET', definition: def('GET', '/echo'), assertions: [{ type: 'status', op: 'eq', value: 201 }] },
      b: { method: 'GET', definition: def('GET', '/echo') },
    });
    const out = await runSuite({ steps: [step('a', { onFail: 'continue' }), step('b')], data: null }, ports, new AbortController().signal);
    expect(out.verdict).toBe('failed');
    expect(last(steps, 'b').verdict).toBe('passed');
  });

  it('a write whose connection drops after it was sent is unknown and is never sent again', async () => {
    const transport = httpTransport();
    const { ports, steps, events } = setup({
      w: { method: 'POST', definition: def('POST', '/drop') },
      after: { method: 'GET', definition: def('GET', '/echo') },
    }, transport);
    const out = await runSuite({ steps: [step('w', { onFail: 'continue' }), step('after')], data: null }, ports, new AbortController().signal);
    expect(transport.sends).toBe(2);
    expect(steps.filter((s) => s.step === 'w' && s.outcome !== 'pending')).toHaveLength(1);
    expect(last(steps, 'w')).toMatchObject({ outcome: 'unknown', sent: true, verdict: 'needs_attention' });
    expect(out).toMatchObject({ verdict: 'needs_attention', unknownSteps: 1 });
    expect(events.some((e) => e.type === 'step_sent')).toBe(true);
  });

  it('records that the request left before the response came back', async () => {
    const seen: string[] = [];
    const { ports } = setup({ w: { method: 'POST', definition: def('POST', '/drop') } }, httpTransport(), {});
    const sink = ports.sink;
    ports.sink = { ...sink, step: (r) => { seen.push(`${r.outcome}:${r.sent}`); return sink.step(r); } };
    await runSuite({ steps: [step('w')], data: null }, ports, new AbortController().signal);
    expect(seen).toEqual(['pending:false', 'pending:true', 'unknown:true']);
  });

  it('retries a read once when the first try never left, and not a second time', async () => {
    const t1 = httpTransport({ failBeforeSend: 1 });
    const one = setup({ r: { method: 'GET', definition: def('GET', '/echo') } }, t1);
    const out = await runSuite({ steps: [step('r')], data: null }, one.ports, new AbortController().signal);
    expect(out.verdict).toBe('passed');
    expect(t1.sends).toBe(1);
    expect(last(one.steps, 'r').attempt).toBe(2);

    const t2 = httpTransport({ failBeforeSend: 2 });
    const two = setup({ r: { method: 'GET', definition: def('GET', '/echo') } }, t2);
    expect((await runSuite({ steps: [step('r')], data: null }, two.ports, new AbortController().signal)).verdict).toBe('failed');
    expect(t2.sends).toBe(0);
  });

  it('does not retry a read that was sent, and does not retry a write that never left', async () => {
    const t1 = httpTransport();
    const one = setup({ r: { method: 'GET', definition: def('GET', '/drop') } }, t1);
    expect((await runSuite({ steps: [step('r')], data: null }, one.ports, new AbortController().signal)).verdict).toBe('failed');
    expect(t1.sends).toBe(1);

    const t2 = httpTransport({ failBeforeSend: 1 });
    const two = setup({ w: { method: 'POST', definition: def('POST', '/echo') } }, t2);
    expect((await runSuite({ steps: [step('w')], data: null }, two.ports, new AbortController().signal)).verdict).toBe('failed');
    expect(t2.sends).toBe(0);
  });

  it('records whether the request had left when a run is cancelled', async () => {
    const ac = new AbortController();
    const slow = httpTransport({ onSend: () => queueMicrotask(() => ac.abort()) });
    const { ports } = setup({ w: { method: 'POST', definition: def('POST', '/echo') }, n: { method: 'GET', definition: def('GET', '/echo') } }, slow);
    const out = await runSuite({ steps: [step('w'), step('n')], data: null }, ports, ac.signal);
    expect(out.verdict).toBe('cancelled');
    expect(out.cancelSent).toBe(true);
    expect(slow.sends).toBe(1);

    const early = new AbortController();
    early.abort();
    const again = setup({ n: { method: 'GET', definition: def('GET', '/echo') } });
    expect(await runSuite({ steps: [step('n')], data: null }, again.ports, early.signal)).toMatchObject({ verdict: 'cancelled', cancelSent: null });
  });

  describe('resume', () => {
    const suite = { steps: [step('w', { onFail: 'continue' }), step('n')], data: null };
    const mk = (): Record<string, LoadedStep> => ({ w: { method: 'POST', definition: def('POST', '/echo') }, n: { method: 'GET', definition: def('GET', '/echo') } });

    it('skips finished steps and never re-sends a write that may have happened', async () => {
      const t = httpTransport();
      const { ports, steps } = setup(mk(), t);
      const resume: ResumeEntry[] = [{ rowIndex: 0, step: 'w', outcome: 'pending', sent: true, attempt: 1 }];
      const out = await runSuite(suite, ports, new AbortController().signal, resume);
      expect(last(steps, 'w')).toMatchObject({ outcome: 'unknown', verdict: 'needs_attention' });
      expect(t.sends).toBe(1);
      expect(out).toMatchObject({ verdict: 'needs_attention', unknownSteps: 1 });
    });

    it('does not repeat a step an earlier attempt finished, and may start one that never left', async () => {
      const t = httpTransport();
      const { ports } = setup(mk(), t);
      const done: ResumeEntry[] = [{ rowIndex: 0, step: 'w', outcome: 'response', sent: true, verdict: 'passed' }];
      expect((await runSuite(suite, ports, new AbortController().signal, done)).verdict).toBe('passed');
      expect(t.sends).toBe(1);

      const t2 = httpTransport();
      const two = setup(mk(), t2);
      await runSuite(suite, two.ports, new AbortController().signal, [{ rowIndex: 0, step: 'w', outcome: 'pending', sent: false, attempt: 1 }]);
      expect(t2.sends).toBe(2);
    });
  });

  it('puts no header, body or secret value in events or records', async () => {
    const canary = 'canary-secret-value-123';
    const { ports, steps, results, events } = setup({
      a: { method: 'GET', definition: def('GET', '/echo', { headers: [{ key: 'X-Trace', value: canary, enabled: true }] }),
        extractions: [{ name: 'tok', from: 'header', expr: 'x-none' }], assertions: [{ type: 'status', op: 'eq', value: 200 }] },
    }, httpTransport(), { hash: (t) => `len:${t.length}` });
    await runSuite({ steps: [step('a')], data: null }, ports, new AbortController().signal);
    expect(JSON.stringify({ steps, results, events })).not.toContain(canary);
    for (const e of events) for (const v of Object.values(e.data as object)) expect(['string', 'number', 'boolean'].includes(typeof v) || v === null).toBe(true);
    expect(steps.at(-1)!.bodyHash).toMatch(/^len:/);
  });
});
