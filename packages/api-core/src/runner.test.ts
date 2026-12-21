// @vitest-environment node
import {
  executionEventSchema,
  executionResultSchema,
  type Capabilities,
  type ExecutionEvent,
  type RequestDefinition,
} from '@bhramastra/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createRunner, type ExecuteInput } from './runner.ts';

type Dependencies = Parameters<typeof createRunner>[0];
type Send = Dependencies['transport']['send'];
type TransportResult = Awaited<ReturnType<Send>>;
type Overrides = {
  send?: Send;
  checkDestination?: Dependencies['checkDestination'];
  resolve?: Dependencies['secrets']['resolve'];
  previewBytes?: number;
  capabilities?: Partial<Capabilities>;
};

const fixtureSecret = 'demo-runner-secret';
const capabilities: Capabilities = {
  runner: 'companion',
  protocol: 1,
  forbiddenHeaders: false,
  redirectHops: false,
  cookieJar: false,
  phaseTiming: false,
  http2: false,
  maxBodyBytes: 4096,
  privateNetwork: true,
};

function definition(overrides: Partial<RequestDefinition> = {}): RequestDefinition {
  return {
    id: 'example',
    revision: 1,
    method: 'GET',
    url: 'https://example.test/catalog',
    query: [],
    headers: [],
    auth: { type: 'bearer', values: { token: { secret: 'example-credential' } } },
    body: { kind: 'none' },
    settings: { followRedirects: true, maxRedirects: 3, timeouts: { connectMs: 1000, headersMs: 2000, totalMs: 5000 } },
    ...overrides,
  };
}

function readable(...parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
}

function harness(overrides: Overrides = {}) {
  const send = vi.fn<Send>(overrides.send ?? (async (_request, { onSent }) => {
    onSent();
    return { outcome: 'response', status: 200, headers: [] };
  }));
  const checkDestination = vi.fn<Dependencies['checkDestination']>(overrides.checkDestination ?? (async () => true));
  const resolve = vi.fn<Dependencies['secrets']['resolve']>(overrides.resolve ?? (async () => fixtureSecret));
  const events: ExecutionEvent[] = [];
  const runner = createRunner({
    transport: { capabilities: () => ({ ...capabilities, ...overrides.capabilities }), send },
    secrets: { resolve },
    checkDestination,
    ...(overrides.previewBytes === undefined ? {} : { previewBytes: overrides.previewBytes }),
  });
  const controller = new AbortController();

  return {
    runner, send, checkDestination, resolve, events, controller,
    execute(request = definition(), compileOptions?: ExecuteInput['compileOptions']) {
      return runner.execute(
        { executionId: 'run-example', definition: request, compileOptions },
        { emit: (event) => { events.push(event); } },
        controller.signal,
      );
    },
  };
}

function previewText(events: readonly ExecutionEvent[]): string | undefined {
  return events.find((event) => event.type === 'preview_chunk')?.data.text;
}

describe('Workbench single-request runner', () => {
  it('approves the destination before loading auth and emits typed events in sequence', async () => {
    const calls: string[] = [];
    const request = definition();
    const { execute, events } = harness({
      checkDestination: async (url) => { calls.push(`approve ${url}`); return true; },
      resolve: async ({ secret }) => { calls.push(`resolve ${secret}`); return fixtureSecret; },
      send: async (prepared, { onSent }) => {
        const auth = prepared.headers.find(([name]) => name.toLowerCase() === 'authorization');
        calls.push(`send ${auth?.[1]}`);
        onSent();
        return { outcome: 'response', status: 201, headers: [['Content-Type', 'text/plain']], body: readable('created') };
      },
    });

    const result = await execute(request);

    expect(calls).toEqual(['approve https://example.test/catalog', 'resolve example-credential', `send Bearer ${fixtureSecret}`]);
    expect(result).toEqual({ outcome: 'response', status: 201, truncated: false });
    expect(executionResultSchema.safeParse(result).success).toBe(true);
    expect(events.map(({ type, seq, executionId }) => ({ type, seq, executionId }))).toEqual([
      { type: 'accepted', seq: 1, executionId: 'run-example' },
      { type: 'headers', seq: 2, executionId: 'run-example' },
      { type: 'preview_chunk', seq: 3, executionId: 'run-example' },
      { type: 'completed', seq: 4, executionId: 'run-example' },
    ]);
    expect(events.every((event) => executionEventSchema.safeParse(event).success)).toBe(true);
    expect(previewText(events)).toBe('created');
    expect(request.headers).toEqual([]);
  });

  it.each([0, 25.5])('emits measured header wait of %s ms after headers', async (headerWaitMs) => {
    const { execute, events } = harness({
      send: async (_request, { onSent }) => {
        onSent();
        return { outcome: 'response', status: 200, headers: [], body: readable('ok'), headerWaitMs };
      },
    });

    await expect(execute()).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'headers', 'timing', 'preview_chunk', 'completed']);
    expect(events[2]).toEqual({
      type: 'timing', executionId: 'run-example', seq: 3, data: { phase: 'wait', state: 'measured', ms: headerWaitMs },
    });
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('ignores invalid header wait metadata (%s)', async (headerWaitMs) => {
    const { execute, events } = harness({
      send: async () => ({ outcome: 'response', status: 200, headers: [], headerWaitMs }),
    });

    await expect(execute()).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'headers', 'completed']);
  });

  it('refuses an invalid request before asking the destination guard', async () => {
    const { execute, checkDestination, resolve, send } = harness();
    await expect(execute(definition({ url: '/catalog' }))).resolves.toMatchObject({ outcome: 'config_error' });
    expect(checkDestination).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a denied destination without loading a secret or sending', async () => {
    const { execute, events, resolve, send } = harness({ checkDestination: async () => false });
    const result = await execute();

    expect(result).toMatchObject({ outcome: 'config_error', code: 'destination_denied' });
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'error']);
    expect(resolve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('stops before transport when a secret reference is missing', async () => {
    const { execute, send } = harness({ resolve: async () => undefined });
    await expect(execute()).resolves.toMatchObject({
      outcome: 'config_error', code: 'missing_secret', name: 'example-credential',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('warns before sending an unresolved query variable in a Postman draft', async () => {
    let beforeSend: ExecutionEvent[] = [];
    const { execute, events, send } = harness({
      send: async (_request, { onSent }) => {
        beforeSend = [...events];
        onSent();
        return { outcome: 'response', status: 200, headers: [] };
      },
    });
    const draft = definition({ query: [{ key: 'q', value: '{{missing}}', enabled: true }] });

    await expect(execute(draft, { profile: 'postman' }))
      .resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
    expect(beforeSend.map(({ type }) => type)).toEqual(['accepted', 'warning']);
    expect(beforeSend.at(-1)).toMatchObject({ type: 'warning', data: { code: 'missing_variable', name: 'missing' } });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://example.test/catalog?q=%7B%7Bmissing%7D%7D' }),
      expect.anything(),
    );
  });

  it('returns a successful HTTP exchange even when the server reports a 5xx status', async () => {
    const { execute, events } = harness({
      send: async (_request, { onSent }) => {
        onSent();
        return { outcome: 'response', status: 503, headers: [] };
      },
    });

    await expect(execute()).resolves.toEqual({ outcome: 'response', status: 503, truncated: false });
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'headers', 'completed']);
  });

  it('returns a redirect response without following it or sending credentials again', async () => {
    const { runner, execute, send, checkDestination } = harness({
      capabilities: { redirectHops: true },
      send: async (_request, { onSent }) => {
        onSent();
        return { outcome: 'response', status: 307, headers: [['Location', 'https://other.example.test/next']] };
      },
    });

    await expect(execute()).resolves.toMatchObject({ outcome: 'response', status: 307 });
    expect(runner.capabilities().redirectHops).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(checkDestination).toHaveBeenCalledTimes(1);
  });

  it('checks transport header restrictions after materializing auth', async () => {
    const { execute, send } = harness();
    const request = definition({
      auth: { type: 'api_key', values: { location: 'header', name: 'Cookie', value: { secret: 'fixture-cookie' } } },
    });

    await expect(execute(request)).resolves.toMatchObject({ outcome: 'config_error' });
    expect(send).not.toHaveBeenCalled();
  });

  it('checks the encoded request body against the transport limit', async () => {
    const { execute, send } = harness({ capabilities: { maxBodyBytes: 7 } });
    const request = definition({ method: 'POST', body: { kind: 'raw', mime: 'text/plain', text: '📦📦' } });

    await expect(execute(request)).resolves.toMatchObject({ outcome: 'config_error' });
    expect(send).not.toHaveBeenCalled();
  });

  it.each<TransportResult>([
    { outcome: 'transport_error', phase: 'tcp' },
    { outcome: 'timeout', deadline: 'headers' },
    { outcome: 'outcome_unknown' },
  ])('keeps a typed $outcome distinct from a completed response', async (transportOutcome) => {
    const { execute, events } = harness({ send: async () => transportOutcome });
    await expect(execute()).resolves.toEqual(transportOutcome);
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'error']);
  });

  it('does not publish adapter exception text', async () => {
    const { execute, events } = harness({ send: async () => { throw new Error(fixtureSecret); } });
    const result = await execute();

    expect(result).toMatchObject({ outcome: 'tool_error' });
    expect(JSON.stringify({ result, events })).not.toContain(fixtureSecret);
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'error']);
  });

  it('does no adapter work when cancelled before execution', async () => {
    const { execute, controller, checkDestination, resolve, send } = harness();
    controller.abort();

    await expect(execute()).resolves.toEqual({ outcome: 'cancelled', sent: false });
    expect(checkDestination).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('cancels promptly before dispatch when the destination guard ignores abort', async () => {
    const checking = Promise.withResolvers<void>();
    const approval = Promise.withResolvers<boolean>();
    const { execute, controller, resolve, send } = harness({
      checkDestination: () => { checking.resolve(); return approval.promise; },
    });
    const execution = execute();
    await checking.promise;
    controller.abort();

    await expect(execution).resolves.toEqual({ outcome: 'cancelled', sent: false });
    approval.resolve(true);
    await approval.promise;
    expect(resolve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('reports sent cancellation when transport already started transmitting', async () => {
    const sent = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<TransportResult>();
    const { execute, controller, events } = harness({
      send: (_request, { onSent }) => { onSent(); sent.resolve(); return pending.promise; },
    });
    const execution = execute();
    await sent.promise;
    controller.abort();

    await expect(execution).resolves.toEqual({ outcome: 'cancelled', sent: true });
    pending.resolve({ outcome: 'response', status: 200, headers: [] });
    await pending.promise;
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'error']);
  });

  it('applies the total timeout to a hung send and disposes its late response', async () => {
    vi.useFakeTimers();
    try {
      const pending = Promise.withResolvers<TransportResult>();
      const sent = Promise.withResolvers<void>();
      const cancelled = Promise.withResolvers<void>();
      const { execute, events } = harness({
        send: (_request, { onSent }) => { onSent(); sent.resolve(); return pending.promise; },
      });
      const execution = execute(definition({
        settings: { followRedirects: true, maxRedirects: 3, timeouts: { connectMs: 10, headersMs: 20, totalMs: 40 } },
      }));
      await sent.promise;
      await vi.advanceTimersByTimeAsync(40);

      await expect(execution).resolves.toEqual({ outcome: 'timeout', deadline: 'total' });
      pending.resolve({
        outcome: 'response', status: 200, headers: [],
        body: new ReadableStream({ cancel: () => { cancelled.resolve(); } }),
      });
      await cancelled.promise;
      expect(events.map(({ type }) => type)).toEqual(['accepted', 'error']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops after the total budget elapses even before the timer callback runs', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const { execute, events, resolve, send } = harness({
        checkDestination: async () => { now = 5001; return true; },
      });

      await expect(execute()).resolves.toEqual({ outcome: 'timeout', deadline: 'total' });
      expect(resolve).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
      expect(events.map(({ type }) => type)).toEqual(['accepted', 'error']);
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it('cancels a stalled body after publishing headers, with no late preview', async () => {
    const reading = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const { execute, controller, events } = harness({
      send: async (_request, { onSent }) => {
        onSent();
        return {
          outcome: 'response', status: 200, headers: [],
          body: new ReadableStream({
            pull() { reading.resolve(); },
            cancel() { cancelled.resolve(); },
          }, { highWaterMark: 0 }),
        };
      },
    });
    const execution = execute();
    await reading.promise;
    controller.abort();

    await expect(execution).resolves.toEqual({ outcome: 'cancelled', sent: true });
    await cancelled.promise;
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'headers', 'error']);
  });

  it('does not complete an HTTP exchange if its response body read fails', async () => {
    const { execute, events } = harness({
      send: async (_request, { onSent }) => {
        onSent();
        return {
          outcome: 'response', status: 200, headers: [],
          body: new ReadableStream({ pull() { throw new Error(fixtureSecret); } }),
        };
      },
    });

    await expect(execute()).resolves.toEqual({ outcome: 'transport_error', phase: 'transfer' });
    expect(events.map(({ type }) => type)).toEqual(['accepted', 'headers', 'error']);
    expect(JSON.stringify(events)).not.toContain(fixtureSecret);
  });

  it('redacts reflected auth in headers and across response body chunks', async () => {
    const { execute, events } = harness({
      send: async (_request, { onSent }) => {
        onSent();
        return {
          outcome: 'response', status: 200,
          headers: [
            ['X-Request-Auth', fixtureSecret],
            ['Set-Cookie', 'fixture-cookie=another-secret'],
            ['X-Reflected-Value', 'another-secret'],
          ],
          body: readable('before demo-runner-', 'secret after; cookie=another-secret'),
        };
      },
    });
    const result = await execute();

    expect(result).toEqual({ outcome: 'response', status: 200, truncated: false });
    expect(previewText(events)).toMatch(/^before .* after; cookie=/);
    expect(JSON.stringify(events)).not.toContain(fixtureSecret);
    expect(JSON.stringify(events)).not.toContain('another-secret');
  });

  it('bounds the preview and does not publish a secret prefix at its cut edge', async () => {
    const { execute, events } = harness({
      previewBytes: 16,
      send: async (_request, { onSent }) => {
        onSent();
        return { outcome: 'response', status: 200, headers: [], body: readable(`prefix ${fixtureSecret} suffix`) };
      },
    });

    await expect(execute()).resolves.toEqual({ outcome: 'response', status: 200, truncated: true });
    const preview = previewText(events) ?? '';
    expect(preview.startsWith('prefix ')).toBe(true);
    expect(preview).not.toContain('demo-run');
    expect(new TextEncoder().encode(preview).byteLength).toBeLessThanOrEqual(16);
  });

  it('bounds the preview by bytes without printing half of a UTF-8 character', async () => {
    const { execute, events } = harness({
      previewBytes: 3,
      send: async (_request, { onSent }) => {
        onSent();
        return { outcome: 'response', status: 200, headers: [], body: readable('A📦B') };
      },
    });

    await expect(execute(definition({ auth: { type: 'none' } })))
      .resolves.toEqual({ outcome: 'response', status: 200, truncated: true });
    expect(previewText(events)).toBe('A');
  });
});
