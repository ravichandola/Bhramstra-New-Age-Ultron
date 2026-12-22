// @vitest-environment node
import { createServer } from 'node:net';
import { startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import type { ExecutionEvent, RequestDefinition } from '@bhramastra/api-contracts';
import { createRunner } from '@bhramastra/api-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createUndiciTransport, type UndiciTransportOptions } from './transport.ts';

let fixture: WorkbenchFixtureServer;
beforeAll(async () => { fixture = await startWorkbenchFixtureServer(); });
afterAll(async () => { await fixture.close(); });

const timeouts = { connectMs: 1000, headersMs: 2000, totalMs: 4000 };
const get = (url: string, t = timeouts): RequestDefinition => ({
  id: 'x', revision: 1, method: 'GET', url, query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: t },
});

function setup(options: Partial<UndiciTransportOptions> = {}) {
  const transport = createUndiciTransport({ isApproved: () => true, ...options });
  const runner = createRunner({
    transport, secrets: { resolve: async () => undefined }, checkDestination: async () => true,
  });
  const send = async (definition: RequestDefinition) => {
    const events: ExecutionEvent[] = [];
    const result = await runner.execute({ executionId: 't', definition }, { emit: (e) => { events.push(e); } }, new AbortController().signal);
    return { result, events, timings: events.filter((e) => e.type === 'timing').map((e) => e.data) };
  };
  return { transport, send };
}

describe('undici transport phase timing', () => {
  it('marks what it measured, what it could not see and what a reused connection skipped', async () => {
    const { transport, send } = setup();
    try {
      const first = await send(get(`${fixture.origin}/echo`));
      const by = (timings: typeof first.timings, phase: string) => timings.find((t) => t.phase === phase);
      expect(by(first.timings, 'dns')).toEqual({ phase: 'dns', state: 'unavailable' }); // an IP address: nothing to look up
      expect(by(first.timings, 'tcp')).toMatchObject({ state: 'measured' });
      expect(by(first.timings, 'tls')).toEqual({ phase: 'tls', state: 'unavailable' }); // plain http
      expect(by(first.timings, 'ttfb')).toMatchObject({ state: 'measured' });
      expect(by(first.timings, 'transfer')).toMatchObject({ state: 'measured' });
      expect(by(first.timings, 'wait')).toMatchObject({ state: 'measured' });

      await new Promise((ok) => setTimeout(ok, 50)); // undici frees the connection a moment after the body closes
      const second = await send(get(`${fixture.origin}/echo`));
      for (const phase of ['dns', 'tcp', 'tls']) expect(by(second.timings, phase)).toEqual({ phase, state: 'reused' });
    } finally { await transport.close(); }
  });

  it('measures DNS when the host is a name, and connects only to the address it resolved', async () => {
    const resolve = vi.fn(async () => '127.0.0.1');
    const { transport, send } = setup({ resolve });
    try {
      const port = new URL(fixture.origin).port;
      const { result, timings, events } = await send(get(`http://named.fixture.test:${port}/echo`));
      expect(result).toMatchObject({ outcome: 'response', status: 200 });
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledWith('named.fixture.test', expect.any(AbortSignal));
      expect(timings.find((t) => t.phase === 'dns')).toMatchObject({ state: 'measured' });
      const echo = JSON.parse(events.filter((e) => e.type === 'preview_chunk').map((e) => e.data.text).join('')) as { rawHeaders: string[] };
      expect(echo.rawHeaders[echo.rawHeaders.findIndex((h) => h.toLowerCase() === 'host') + 1]).toBe(`named.fixture.test:${port}`);
    } finally { await transport.close(); }
  });
});

describe('undici transport failures', () => {
  it('refuses a destination that is not approved, without connecting', async () => {
    const resolve = vi.fn(async () => '127.0.0.1');
    const { transport, send } = setup({ isApproved: () => false, resolve });
    try {
      expect((await send(get('http://named.fixture.test/echo'))).result).toEqual({ outcome: 'config_error', code: 'destination_denied' });
      expect(resolve).not.toHaveBeenCalled();
    } finally { await transport.close(); }
  });

  it('reports a refused connection as a TCP failure that sent nothing', async () => {
    const closed = createServer();
    await new Promise<void>((ok) => closed.listen(0, '127.0.0.1', ok));
    const { port } = closed.address() as { port: number };
    await new Promise((ok) => closed.close(ok));
    const { transport, send } = setup();
    try {
      expect((await send(get(`http://127.0.0.1:${port}/`))).result).toEqual({ outcome: 'transport_error', phase: 'tcp' });
    } finally { await transport.close(); }
  });

  it('reports a name that does not resolve as a DNS failure', async () => {
    const { transport, send } = setup({ resolve: async () => { throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' }); } });
    try {
      expect((await send(get('http://nope.fixture.test/'))).result).toEqual({ outcome: 'transport_error', phase: 'dns' });
    } finally { await transport.close(); }
  });

  it('stops at the connect deadline when the address never arrives', async () => {
    const { transport, send } = setup({ resolve: () => new Promise(() => undefined) });
    try {
      const result = (await send(get('http://slow.fixture.test/', { connectMs: 60, headersMs: 2000, totalMs: 4000 }))).result;
      expect(result).toEqual({ outcome: 'timeout', deadline: 'connect' });
    } finally { await transport.close(); }
  });

  it('says the outcome is unknown when a POST loses its connection after sending', async () => {
    const { transport, send } = setup();
    try {
      const definition: RequestDefinition = { ...get(`${fixture.origin}/drop`), method: 'POST', body: { kind: 'raw', mime: 'text/plain', text: 'x' } };
      expect((await send(definition)).result).toEqual({ outcome: 'outcome_unknown' });
    } finally { await transport.close(); }
  });

  it('serialises sends, so connection events belong to one request at a time', async () => {
    const { transport, send } = setup();
    try {
      const results = await Promise.all([1, 2, 3].map(() => send(get(`${fixture.origin}/echo`))));
      expect(results.map((r) => r.result)).toEqual(Array(3).fill({ outcome: 'response', status: 200, truncated: false }));
      // Each request's phases describe its own connection: a reused one never also claims a measured TCP time.
      for (const { timings } of results) {
        const states = ['dns', 'tcp', 'tls'].map((phase) => timings.find((t) => t.phase === phase)?.state);
        if (states[1] === 'reused') expect(states).toEqual(['reused', 'reused', 'reused']);
        else expect(states[1]).toBe('measured');
      }
    } finally { await transport.close(); }
  });
});
