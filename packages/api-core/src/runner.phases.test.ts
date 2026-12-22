// @vitest-environment node
import type { ExecutionEvent, RequestDefinition } from '@bhramastra/api-contracts';
import { expect, it } from 'vitest';
import { createRunner, type Transport } from './runner.ts';

const definition: RequestDefinition = {
  id: 'phases', revision: 1, method: 'GET', url: 'https://api.example.test/a', query: [], headers: [],
  auth: { type: 'none' }, body: { kind: 'none' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 1000, totalMs: 1000 } },
};

const capabilities: ReturnType<Transport['capabilities']> = {
  runner: 'companion', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true,
  http2: true, maxBodyBytes: 1024, privateNetwork: true, cookieHeader: true, rawCapture: false, concurrentSends: false,
};

function run(transport: Partial<Extract<Awaited<ReturnType<Transport['send']>>, { outcome: 'response' }>>, body?: string) {
  const events: ExecutionEvent[] = [];
  const runner = createRunner({
    transport: {
      capabilities: () => capabilities,
      send: async (_request, { onSent }) => {
        onSent();
        return {
          outcome: 'response', status: 200, headers: [],
          ...(body === undefined ? {} : { body: new Blob([body]).stream() }),
          ...transport,
        };
      },
    },
    secrets: { resolve: async () => undefined },
    checkDestination: async () => true,
  });
  return runner.execute({ executionId: 'x', definition }, { emit: (event) => { events.push(event); } }, new AbortController().signal)
    .then((result) => ({ result, timings: events.filter((e) => e.type === 'timing').map((e) => e.data) }));
}

it('emits the phases the transport measured, then the transfer time after the body is read', async () => {
  const { result, timings } = await run({
    headerWaitMs: 12,
    phases: [
      { phase: 'dns', state: 'measured', ms: 1 }, { phase: 'tcp', state: 'measured', ms: 2 },
      { phase: 'tls', state: 'unavailable' }, { phase: 'ttfb', state: 'measured', ms: 9 },
    ],
    transferTiming: () => ({ phase: 'transfer', state: 'measured', ms: 3 }),
  }, 'hello');
  expect(result).toMatchObject({ outcome: 'response', status: 200 });
  expect(timings).toEqual([
    { phase: 'dns', state: 'measured', ms: 1 }, { phase: 'tcp', state: 'measured', ms: 2 },
    { phase: 'tls', state: 'unavailable' }, { phase: 'ttfb', state: 'measured', ms: 9 },
    { phase: 'wait', state: 'measured', ms: 12 },
    { phase: 'transfer', state: 'measured', ms: 3 },
  ]);
});

it('emits transfer time even when there is no body', async () => {
  const { timings } = await run({ transferTiming: () => ({ phase: 'transfer', state: 'measured', ms: 0 }) });
  expect(timings).toEqual([{ phase: 'transfer', state: 'measured', ms: 0 }]);
});

it('emits nothing extra for a transport that reports no phases', async () => {
  const { timings } = await run({}, 'x');
  expect(timings).toEqual([]);
});
