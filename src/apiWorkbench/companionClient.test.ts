// @vitest-environment node
import type { CompanionExecute, ExecutionEvent } from '@bhramastra/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import { createCompanionClient } from './companionClient';

const ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const connection = { baseUrl: 'http://127.0.0.1:4179', pairingToken: 'tok' };
const request = { protocol: 1, environmentId: 'e', approvedOrigins: ['https://a.test'], execute: { executionId: ID } } as unknown as CompanionExecute;
const line = (seq: number, type: string, data: object) => `${JSON.stringify({ executionId: ID, seq, type, data })}\n`;
const stream = (...parts: string[]) => new Response(new ReadableStream({
  start(controller) { for (const part of parts) controller.enqueue(new TextEncoder().encode(part)); controller.close(); },
}), { status: 200 });

function run(fetchImpl: typeof fetch, signal = new AbortController().signal, conn: typeof connection | null = connection) {
  const events: ExecutionEvent[] = [];
  const client = createCompanionClient({ connection: async () => conn ?? undefined, extensionOrigin: () => 'chrome-extension://abc', fetch: fetchImpl, cancelGraceMs: 20 });
  return { client, events, done: client.execute(request, { emit: (e) => { events.push(e); } }, signal) };
}

describe('companion client execute', () => {
  it('relays the companion events in order, even when a line is split across chunks', async () => {
    const accepted = line(1, 'accepted', {});
    const completed = line(2, 'completed', { outcome: 'response', status: 200, truncated: false });
    const fetchImpl = vi.fn(async () => stream(accepted.slice(0, 10), accepted.slice(10) + completed.slice(0, 5), completed.slice(5)));
    const { events, done } = run(fetchImpl as never);
    await done;
    expect(events.map((e) => e.type)).toEqual(['accepted', 'completed']);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe('http://127.0.0.1:4179/v1/api/execute');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(init.headers['X-Bhramastra-Extension-Origin']).toBe('chrome-extension://abc');
    expect(init.redirect).toBe('error');
  });

  it('drops events that are malformed, from another execution, or out of order', async () => {
    const other = `${JSON.stringify({ executionId: '3b241101-e2bb-4255-8caf-4136c566a999', seq: 2, type: 'accepted', data: {} })}\n`;
    const { events, done } = run((async () => stream(
      line(1, 'accepted', {}), 'not json\n', other, line(1, 'accepted', {}), '{"seq":5}\n',
      line(2, 'completed', { outcome: 'response', status: 204, truncated: false }),
    )) as never);
    await done;
    expect(events.map((e) => e.seq)).toEqual([1, 2]);
  });

  it('reports a tool error, not an API error, when the companion stops mid-send', async () => {
    const { events, done } = run((async () => stream(line(1, 'accepted', {}), line(2, 'headers', { status: 200, headers: [] }))) as never);
    await done;
    expect(events.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'tool_error', traceId: ID } });
    expect(events.at(-1)?.seq).toBe(3);
  });

  it('reports a tool error when the companion cannot be reached or was never set up', async () => {
    const down = run((async () => { throw new TypeError('fetch failed'); }) as never);
    await down.done;
    expect(down.events.map((e) => e.type)).toEqual(['accepted', 'error']);
    expect(down.events[1]).toMatchObject({ data: { outcome: 'tool_error' } });

    const none = run(vi.fn() as never, undefined, null);
    await none.done;
    expect(none.events[1]).toMatchObject({ data: { outcome: 'tool_error' } });
  });

  it('reports a tool error when the companion refuses', async () => {
    const { events, done } = run((async () => new Response('{"error":"x"}', { status: 403 })) as never);
    await done;
    expect(events.at(-1)).toMatchObject({ data: { outcome: 'tool_error' } });
  });

  it('says cancelled without calling the companion when already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn();
    const { events, done } = run(fetchImpl as never, controller.signal);
    await done;
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(events.at(-1)).toMatchObject({ data: { outcome: 'cancelled', sent: false } });
  });

  it('asks the companion to cancel, and gives up on its stream after a short wait', async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(url);
      if (url.endsWith('/cancel')) return new Response('{"cancelled":true}');
      return new Response(new ReadableStream({
        start(c) { c.enqueue(new TextEncoder().encode(line(1, 'accepted', {}))); init.signal?.addEventListener('abort', () => c.error(new Error('aborted'))); },
      }));
    });
    const { events, done } = run(fetchImpl as never, controller.signal);
    await vi.waitFor(() => expect(events).toHaveLength(1));
    controller.abort();
    await done;
    expect(calls).toEqual(['http://127.0.0.1:4179/v1/api/execute', 'http://127.0.0.1:4179/v1/api/cancel']);
    expect(events.at(-1)).toMatchObject({ data: { outcome: 'cancelled', sent: true } });
  });
});

describe('companion client status', () => {
  const body = {
    protocol: 1, keyring: 'unavailable',
    capabilities: {
      runner: 'companion', protocol: 1, forbiddenHeaders: true, redirectHops: true, cookieJar: true, phaseTiming: true,
      http2: true, maxBodyBytes: 10, privateNetwork: true,
    },
  };
  const make = (fetchImpl: typeof fetch, conn: typeof connection | null = connection) =>
    createCompanionClient({ connection: async () => conn ?? undefined, extensionOrigin: () => 'chrome-extension://abc', fetch: fetchImpl });

  it('returns the status when the companion answers', async () => {
    expect(await make((async () => Response.json(body)) as never).status()).toMatchObject({ keyring: 'unavailable' });
  });

  it.each([
    ['an error status', async () => new Response('x', { status: 500 })],
    ['an answer it does not understand', async () => Response.json({ hello: 1 })],
    ['no connection', async () => { throw new TypeError('down'); }],
  ])('is undefined for %s', async (_name, impl) => {
    expect(await make(impl as never).status()).toBeUndefined();
  });

  it('is undefined when the companion was never set up', async () => {
    const fetchImpl = vi.fn();
    expect(await make(fetchImpl as never, null).status()).toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
