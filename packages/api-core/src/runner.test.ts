// @vitest-environment node
import {
  executionEventSchema,
  executionResultSchema,
  type Capabilities,
  type ExecutionEvent,
  type RequestDefinition,
} from '@bhramastra/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import type { TokenProvider, TokenResult } from './auth.ts';
import { createRedactor } from './responseRedaction.ts';
import { createRunner, type ExecuteInput, type RunnerOptions } from './runner.ts';

type Dependencies = Parameters<typeof createRunner>[0];
type Send = Dependencies['transport']['send'];
type TransportResult = Awaited<ReturnType<Send>>;
type Overrides = {
  send?: Send;
  checkDestination?: Dependencies['checkDestination'];
  resolve?: Dependencies['secrets']['resolve'];
  previewBytes?: number;
  capabilities?: Partial<Capabilities>;
  tokens?: TokenProvider;
  authProfiles?: RunnerOptions['authProfiles'];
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
  cookieHeader: false,
  rawCapture: false,
  concurrentSends: false,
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
    ...(overrides.authProfiles === undefined ? {} : { authProfiles: overrides.authProfiles }),
    ...(overrides.tokens === undefined ? {} : { tokens: overrides.tokens }),
    ...(overrides.previewBytes === undefined ? {} : { previewBytes: overrides.previewBytes }),
  });
  const controller = new AbortController();

  return {
    runner, send, checkDestination, resolve, events, controller,
    execute(request = definition(), compileOptions?: ExecuteInput['compileOptions'], attachments?: ExecuteInput['attachments']) {
      return runner.execute(
        { executionId: 'run-example', definition: request, compileOptions, attachments },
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

  it('returns a redirect response without following it when followRedirects is false', async () => {
    const { runner, execute, send, checkDestination } = harness({
      capabilities: { redirectHops: true },
      send: async (_request, { onSent }) => {
        onSent();
        return { outcome: 'response', status: 307, headers: [['Location', 'https://other.example.test/next']] };
      },
    });

    await expect(execute(definition({ settings: { ...definition().settings, followRedirects: false } }))).resolves.toMatchObject({ outcome: 'response', status: 307 });
    expect(runner.capabilities().redirectHops).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(checkDestination).toHaveBeenCalledTimes(1);
  });

  it('follows 301 POST -> GET across origins, strips Authorization, approves every hop, and detects loops', async () => {
    const seen: { method: string; url: string; auth?: string }[] = [];
    const { execute, events, checkDestination } = harness({
      capabilities: { redirectHops: true },
      send: async (request, { onSent }) => {
        onSent();
        seen.push({
          method: request.method,
          url: request.url,
          auth: request.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1],
        });
        if (seen.length === 1) {
          return { outcome: 'response', status: 301, headers: [['Location', 'https://other.example.test/final']] };
        }
        return { outcome: 'response', status: 200, headers: [], body: readable('done') };
      },
    });
    const post = definition({ method: 'POST', body: { kind: 'raw', mime: 'application/json', text: '{"a":1}' } });
    await expect(execute(post)).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
    expect(seen).toEqual([
      { method: 'POST', url: 'https://example.test/catalog', auth: `Bearer ${fixtureSecret}` },
      { method: 'GET', url: 'https://other.example.test/final', auth: undefined },
    ]);
    expect(checkDestination).toHaveBeenCalledTimes(2);
    expect(events.find((e) => e.type === 'redirect')).toMatchObject({
      type: 'redirect',
      data: { status: 301, url: 'https://other.example.test/final', hop: 1, methodAfter: 'GET' },
    });

    const leakingHop = harness({
      capabilities: { redirectHops: true },
      send: async (r, { onSent }) => {
        onSent();
        if (r.url.includes('/catalog')) {
          return { outcome: 'response', status: 302, headers: [['Location', `https://other.example.test/cb?access_token=tok-leak&echo=${fixtureSecret}`]] };
        }
        return { outcome: 'response', status: 200, headers: [], body: readable('ok') };
      },
    });
    await leakingHop.execute();
    const leakText = JSON.stringify(leakingHop.events);
    expect(leakText).not.toContain('tok-leak');
    expect(leakText).not.toContain(fixtureSecret);

    const denied = harness({
      capabilities: { redirectHops: true },
      checkDestination: async (url) => url.startsWith('https://example.test'),
      send: async (_r, { onSent }) => { onSent(); return { outcome: 'response', status: 302, headers: [['Location', 'https://blocked.test/']] }; },
    });
    await expect(denied.execute()).resolves.toEqual({ outcome: 'config_error', code: 'redirect_not_approved' });

    const loop = harness({
      capabilities: { redirectHops: true },
      send: async (_r, { onSent }) => { onSent(); return { outcome: 'response', status: 302, headers: [['Location', '/catalog']] }; },
    });
    await expect(loop.execute(definition({ settings: { ...definition().settings, maxRedirects: 2 } })))
      .resolves.toEqual({ outcome: 'config_error', code: 'too_many_redirects' });
  });

  it('uses the injected CookieStore to apply Set-Cookie, send Cookie, and redact cookie values', async () => {
    const cookieCanary = 'jar-canary-9876';
    const jar: import('./cookieJar.ts').StoredCookie[] = [];
    const cookies: import('./runner.ts').CookieStore = {
      read: async () => jar,
      apply: async (_url, headers) => {
        if (headers.some((h) => h.includes(cookieCanary))) {
          jar.push({
            name: 'sid', value: cookieCanary, domain: 'example.test', hostOnly: true,
            path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expiresAt: null, createdAt: 1,
          });
        }
      },
    };
    const send = vi.fn<Send>(async (request, { onSent }) => {
      onSent();
      const sentCookie = request.headers.find(([k]) => k.toLowerCase() === 'cookie')?.[1] ?? '';
      return {
        outcome: 'response',
        status: 200,
        headers: [['Set-Cookie', `sid=${cookieCanary}; Path=/; Secure`]],
        body: readable(`echo:${sentCookie}`),
      };
    });
    const events: ExecutionEvent[] = [];
    const runner = createRunner({
      transport: { capabilities: () => ({ ...capabilities, forbiddenHeaders: true, cookieJar: true }), send },
      secrets: { resolve: async () => fixtureSecret },
      cookies,
      checkDestination: async () => true,
    });
    await runner.execute({ executionId: 'c1', definition: definition() }, { emit: (e) => events.push(e) }, new AbortController().signal);
    await runner.execute({ executionId: 'c2', definition: definition() }, { emit: (e) => events.push(e) }, new AbortController().signal);
    expect(send.mock.calls[1]?.[0].headers).toContainEqual(['Cookie', `sid=${cookieCanary}`]);
    expect(JSON.stringify(events)).not.toContain(cookieCanary);
  });

  it('reports jar Cookie as dropped across origins, taints SameSite on cross-site redirects, and redacts hop Set-Cookie values', async () => {
    const hop0Secret = 'hop0-set-cookie-canary';
    const baseCookie = {
      hostOnly: true, path: '/', secure: true, httpOnly: true, expiresAt: null, createdAt: 1,
    } as const;
    const jarByOrigin = new Map<string, import('./cookieJar.ts').StoredCookie[]>([
      ['https://example.test', [{ ...baseCookie, name: 'a', value: 'alpha-jar-canary', domain: 'example.test', sameSite: 'Strict' }]],
      ['https://other.test', [
        { ...baseCookie, name: 'strict', value: 'strict-canary', domain: 'other.test', sameSite: 'Strict' },
        { ...baseCookie, name: 'lax', value: 'lax-canary', domain: 'other.test', sameSite: 'Lax' },
        { ...baseCookie, name: 'none', value: 'none-canary', domain: 'other.test', sameSite: 'None' },
      ]],
    ]);
    const sentCookies: string[] = [];
    const send = vi.fn<Send>(async (request, { onSent }) => {
      onSent();
      sentCookies.push(request.headers.find(([k]) => k.toLowerCase() === 'cookie')?.[1] ?? '');
      if (request.url === 'https://example.test/catalog') {
        return {
          outcome: 'response',
          status: 302,
          headers: [
            ['Location', 'https://other.test/bounce'],
            ['Set-Cookie', `scoped=${hop0Secret}; Path=/only-here; Secure`],
          ],
        };
      }
      if (request.url === 'https://other.test/bounce') {
        return { outcome: 'response', status: 302, headers: [['Location', 'https://example.test/final']] };
      }
      return { outcome: 'response', status: 200, headers: [], body: readable(`leaked:${hop0Secret}`) };
    });
    const events: ExecutionEvent[] = [];
    const runner = createRunner({
      transport: { capabilities: () => ({ ...capabilities, forbiddenHeaders: true, redirectHops: true, cookieJar: true }), send },
      secrets: { resolve: async () => fixtureSecret },
      cookies: {
        read: async (url) => jarByOrigin.get(url.origin) ?? [],
        apply: async () => undefined,
      },
      checkDestination: async () => true,
    });
    await runner.execute(
      { executionId: 'xsite', definition: definition() },
      { emit: (e) => events.push(e) },
      new AbortController().signal,
    );
    expect(sentCookies).toEqual(['a=alpha-jar-canary', 'none=none-canary', '']);
    const firstRedirect = events.find((e) => e.type === 'redirect' && e.data.hop === 1);
    expect(firstRedirect).toMatchObject({ data: { droppedHeaders: expect.arrayContaining(['Authorization', 'Cookie']) } });
    expect(JSON.stringify(events)).not.toContain(hop0Secret);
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

  // WB-EXE-05
  describe('OAuth 2.0', () => {
    const oauthAuth: RequestDefinition['auth'] = {
      type: 'oauth2',
      values: {
        grant: 'client_credentials', tokenUrl: 'https://auth.example.test/token', authUrl: '', clientId: 'workbench',
        clientSecret: { secret: 'client_secret' }, scopes: 'read', audience: '', clientAuth: 'basic',
      },
    };
    const oauthRequest = (overrides: Partial<RequestDefinition> = {}) => definition({ auth: oauthAuth, ...overrides });
    const authorization = (request: { headers: [string, string][] }) =>
      request.headers.find(([name]) => name.toLowerCase() === 'authorization')?.[1];

    function provider(...results: TokenResult[]) {
      const accessToken = vi.fn<TokenProvider['accessToken']>(async () => results.shift() ?? { ok: false, error: { code: 'oauth_token_unreachable' } });
      return { accessToken } satisfies TokenProvider;
    }
    const cached = (token: string): TokenResult => ({ ok: true, token, fresh: false, redact: [token] });
    const fresh = (token: string): TokenResult => ({ ok: true, token, fresh: true, redact: [token] });
    const status = (code: number): TransportResult => ({ outcome: 'response', status: code, headers: [] });

    it('checks the destination first, then gets a token and sends it as a Bearer header', async () => {
      const calls: string[] = [];
      const tokens = { accessToken: vi.fn<TokenProvider['accessToken']>(async () => { calls.push('token'); return cached('tok-1'); }) };
      const { execute, send } = harness({
        tokens,
        checkDestination: async () => { calls.push('approve'); return true; },
        send: async (request, { onSent }) => { calls.push(`send ${authorization(request)}`); onSent(); return status(200); },
      });
      await expect(execute(oauthRequest())).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
      expect(calls).toEqual(['approve', 'token', 'send Bearer tok-1']);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('does not ask for a token when the destination is refused', async () => {
      const tokens = provider(fresh('tok-1'));
      const { execute, send } = harness({ tokens, checkDestination: async () => false });
      await expect(execute(oauthRequest())).resolves.toMatchObject({ outcome: 'config_error', code: 'destination_denied' });
      expect(tokens.accessToken).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    });

    it('masks the token and the refresh token in an echoed response', async () => {
      const tokens = provider({ ok: true, token: 'access-token-value', fresh: true, redact: ['access-token-value', 'refresh-token-value'] });
      const { execute, events } = harness({
        tokens,
        send: async (_request, { onSent }) => {
          onSent();
          return {
            outcome: 'response', status: 200, headers: [['X-Echo', 'Bearer access-token-value']],
            body: readable('you sent access-token-', 'value and refresh-token-value'),
          };
        },
      });
      await execute(oauthRequest());
      expect(JSON.stringify(events)).not.toContain('access-token-value');
      expect(JSON.stringify(events)).not.toContain('refresh-token-value');
    });

    it('renews the token once when a cached token gets 401, and says so', async () => {
      const tokens = provider(cached('old'), fresh('new'));
      const seen: (string | undefined)[] = [];
      const { execute, events, send } = harness({
        tokens,
        send: async (request, { onSent }) => {
          onSent();
          seen.push(authorization(request));
          return seen.length === 1 ? { ...status(401), body: readable('expired') } : status(200);
        },
      });
      await expect(execute(oauthRequest())).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
      expect(seen).toEqual(['Bearer old', 'Bearer new']);
      expect(send).toHaveBeenCalledTimes(2);
      expect(tokens.accessToken.mock.calls.map(([, , options]) => options)).toEqual([{ renew: false }, { renew: true }]);
      expect(events.filter((event) => event.type === 'warning').map((event) => event.data)).toEqual([{ code: 'token_renewed' }]);
      expect(JSON.stringify(events)).not.toContain('expired');
    });

    it('does not retry a 401 for a token that was just obtained', async () => {
      const tokens = provider(fresh('new'));
      const { execute, send } = harness({ tokens, send: async (_request, { onSent }) => { onSent(); return status(401); } });
      await expect(execute(oauthRequest())).resolves.toMatchObject({ outcome: 'response', status: 401 });
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('retries at most once, even when the new token also gets 401', async () => {
      const tokens = provider(cached('old'), cached('still-cached'), cached('third'));
      const { execute, send, events } = harness({ tokens, send: async (_request, { onSent }) => { onSent(); return status(401); } });
      await expect(execute(oauthRequest())).resolves.toMatchObject({ outcome: 'response', status: 401 });
      expect(send).toHaveBeenCalledTimes(2);
      expect(tokens.accessToken).toHaveBeenCalledTimes(2);
      expect(events.filter((event) => event.type === 'warning')).toHaveLength(1);
    });

    it('does not retry other statuses, or other kinds of auth', async () => {
      const forbidden = provider(cached('old'));
      const a = harness({ tokens: forbidden, send: async (_request, { onSent }) => { onSent(); return status(403); } });
      await a.execute(oauthRequest());
      expect(a.send).toHaveBeenCalledTimes(1);

      const b = harness({ tokens: provider(), send: async (_request, { onSent }) => { onSent(); return status(401); } });
      await b.execute(definition());
      expect(b.send).toHaveBeenCalledTimes(1);
    });

    it('stops with missing_file or body_too_large and remaps enabled multipart attachment indices', async () => {
      const multi = definition({
        method: 'POST',
        body: {
          kind: 'multipart',
          parts: [
            { kind: 'file', key: 'ignored', fileRef: 'skip.bin', enabled: false },
            { kind: 'text', key: 'label', value: 'hello', enabled: true },
            { kind: 'file', key: 'doc', fileRef: 'paper.pdf', enabled: true, contentType: 'application/pdf' },
          ],
        },
      });
      const missing = harness();
      await expect(missing.execute(multi)).resolves.toEqual({ outcome: 'config_error', code: 'missing_file', name: 'doc' });
      expect(missing.checkDestination).not.toHaveBeenCalled();
      expect(missing.send).not.toHaveBeenCalled();

      const ok = harness();
      const canaryBytes = new TextEncoder().encode('file-canary-bytes-999');
      await expect(ok.execute(multi, undefined, [
        { partIndex: 2, fileName: 'paper.pdf', contentType: 'application/pdf', bytes: canaryBytes },
      ])).resolves.toEqual({ outcome: 'response', status: 200, truncated: false });
      expect(ok.send.mock.calls[0]?.[1].attachments).toEqual([
        { partIndex: 1, fileName: 'paper.pdf', contentType: 'application/pdf', bytes: canaryBytes },
      ]);
      expect(JSON.stringify(ok.events)).not.toContain('file-canary-bytes-999');

      const missingBin = harness();
      await expect(missingBin.execute(definition({ method: 'POST', body: { kind: 'binary', fileRef: 'blob.bin' } })))
        .resolves.toEqual({ outcome: 'config_error', code: 'missing_file', name: 'blob.bin' });

      const huge = harness();
      await expect(huge.execute(definition({ method: 'POST', body: { kind: 'binary', fileRef: 'huge.bin' } }), undefined, [
        { partIndex: 0, fileName: 'huge.bin', contentType: 'application/octet-stream', bytes: new Uint8Array(25 * 1024 * 1024 + 1) },
      ])).resolves.toEqual({ outcome: 'config_error', code: 'body_too_large' });
      expect(huge.send).not.toHaveBeenCalled();

      const disabledAtt = harness();
      await expect(disabledAtt.execute(multi, undefined, [
        { partIndex: 0, fileName: 'skip.bin', contentType: 'application/octet-stream', bytes: new Uint8Array([1]) },
        { partIndex: 2, fileName: 'paper.pdf', contentType: 'application/pdf', bytes: new Uint8Array([2]) },
      ])).resolves.toEqual({ outcome: 'config_error', code: 'invalid_body' });
      expect(disabledAtt.checkDestination).not.toHaveBeenCalled();

      const getWithBody = harness();
      await expect(getWithBody.execute(definition({ method: 'GET', body: { kind: 'binary', fileRef: 'blob.bin' } }), undefined, [
        { partIndex: 0, fileName: 'blob.bin', contentType: 'application/octet-stream', bytes: new Uint8Array([1]) },
      ])).resolves.toEqual({ outcome: 'config_error', code: 'invalid_body' });
      expect(getWithBody.checkDestination).not.toHaveBeenCalled();
    });

    it('does not retry a request whose body may not be repeatable', async () => {
      const tokens = provider(cached('old'), fresh('new'));
      const { execute, send } = harness({ tokens, send: async (_request, { onSent }) => { onSent(); return status(401); } });
      await execute(
        oauthRequest({ method: 'POST', body: { kind: 'binary', fileRef: 'f1' } }),
        undefined,
        [{ partIndex: 0, fileName: 'f1', contentType: 'application/octet-stream', bytes: new Uint8Array([1, 2]) }],
      );
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('retries a text body and sends it again unchanged', async () => {
      const tokens = provider(cached('old'), fresh('new'));
      const bodies: unknown[] = [];
      const { execute } = harness({
        tokens,
        send: async (request, { onSent }) => { onSent(); bodies.push(request.body); return bodies.length === 1 ? status(401) : status(200); },
      });
      await execute(oauthRequest({ method: 'POST', body: { kind: 'raw', mime: 'application/json', text: '{"a":1}' } }));
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toEqual(bodies[0]);
    });

    it.each([
      [{ code: 'oauth_token_required' }, undefined], [{ code: 'oauth_not_approved' }, undefined],
      [{ code: 'oauth_token_unreachable' }, undefined], [{ code: 'oauth_token_failed', name: 'invalid_client' }, 'invalid_client'],
      [{ code: 'missing_secret', name: 'client_secret' }, 'client_secret'],
    ] as const)('stops with %j and sends nothing', async (error, name) => {
      const { execute, send } = harness({ tokens: provider({ ok: false, error }) });
      const result = await execute(oauthRequest());
      expect(result).toEqual(name === undefined ? { outcome: 'config_error', code: error.code } : { outcome: 'config_error', code: error.code, name });
      expect(send).not.toHaveBeenCalled();
    });

    it('refuses an OAuth 2.0 request when the runner has no token provider, and sends nothing', async () => {
      const { execute, send, resolve } = harness();
      await expect(execute(oauthRequest())).resolves.toMatchObject({ outcome: 'config_error', code: 'invalid_auth' });
      expect(send).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
    });

    it('stops when a renewed token cannot be obtained, and shows the config error', async () => {
      const tokens = provider(cached('old'), { ok: false, error: { code: 'oauth_token_failed', name: 'invalid_grant' } });
      const { execute, send } = harness({ tokens, send: async (_request, { onSent }) => { onSent(); return status(401); } });
      await expect(execute(oauthRequest())).resolves.toEqual({ outcome: 'config_error', code: 'oauth_token_failed', name: 'invalid_grant' });
      expect(send).toHaveBeenCalledTimes(1);
    });
  });

  // WB-EXT-01, 02, 03, 09
  describe('auth profiles, overrides, late-learned secrets and executeRaw', () => {
    it('resolves named profiles, fails closed on unknown or cyclic profiles, and applies one-shot overrides', async () => {
      const req = definition({
        url: 'https://{{host}}/me',
        auth: { type: 'profile', values: { name: 'admin' } },
      });
      const authProfiles = {
        admin: { type: 'bearer' as const, values: { token: { secret: 'admin_tok' } } },
        user: { type: 'bearer' as const, values: { token: { secret: 'user_tok' } } },
      };

      const missing = harness({ authProfiles });
      await expect(missing.execute(definition({ auth: { type: 'profile', values: { name: 'ghost' } } })))
        .resolves.toEqual({ outcome: 'config_error', code: 'auth_profile_not_found', name: 'ghost' });
      expect(missing.checkDestination).not.toHaveBeenCalled();
      expect(missing.send).not.toHaveBeenCalled();

      const cyclic = harness({
        authProfiles: {
          a: { type: 'profile', values: { name: 'b' } },
          b: { type: 'bearer', values: { token: { secret: 'tok' } } },
        },
      });
      await expect(cyclic.execute(definition({ auth: { type: 'profile', values: { name: 'a' } } })))
        .resolves.toEqual({ outcome: 'config_error', code: 'invalid_auth' });
      expect(cyclic.send).not.toHaveBeenCalled();

      const seen: { url: string; headers: [string, string][] }[] = [];
      const ok = harness({
        authProfiles,
        resolve: async ({ secret }) => (secret === 'user_tok' ? 'user-secret-canary' : 'admin-secret-canary'),
        send: async (r, { onSent }) => {
          seen.push({ url: r.url, headers: r.headers });
          onSent();
          return { outcome: 'response', status: 200, headers: [] };
        },
      });
      const result = await ok.runner.execute(
        {
          executionId: 'ovr-1',
          definition: req,
          compileOptions: { scopes: { environment: { host: 'default.test' } } },
          overrides: {
            authOverride: { type: 'profile', values: { name: 'user' } },
            variablesOverride: { host: 'override.test' },
            extraHeaders: [['X-Trace', 'one-shot']],
          },
        },
        { emit: (e) => ok.events.push(e) },
        ok.controller.signal,
      );
      expect(result).toEqual({ outcome: 'response', status: 200, truncated: false });
      expect(seen[0]).toEqual({
        url: 'https://override.test/me',
        headers: [
          ['X-Trace', 'one-shot'],
          ['Authorization', 'Bearer user-secret-canary'],
        ],
      });
      // Original request definition is untouched.
      expect(req.auth).toEqual({ type: 'profile', values: { name: 'admin' } });
      expect(req.headers).toEqual([]);
    });

    it('masks a late-learned token in subsequent events and error text', async () => {
      const lateCanary = 'late-midrun-token-xyz';
      const redactor = createRedactor();
      redactor.addSecret(lateCanary);
      expect(redactor.text(`Error: invalid ${encodeURIComponent(lateCanary)}`)).toBe('Error: invalid [redacted]');
      expect(redactor.headers([['X-Debug', `tok=${lateCanary}`]])).toEqual([['X-Debug', 'tok=[redacted]']]);

      const tokens: TokenProvider = {
        accessToken: vi.fn<TokenProvider['accessToken']>(async (_v, _s, { renew }) => (
          renew
            ? { ok: true, token: lateCanary, fresh: true, redact: [lateCanary] }
            : { ok: true, token: 'cached-old-tok', fresh: false, redact: ['cached-old-tok'] }
        )),
      };
      const runner = harness({
        tokens,
        capabilities: { redirectHops: true },
        send: async (request, { onSent }) => {
          onSent();
          const auth = request.headers.find(([k]) => k.toLowerCase() === 'authorization')?.[1];
          if (auth === 'Bearer cached-old-tok') return { outcome: 'response', status: 401, headers: [] };
          return {
            outcome: 'response',
            status: 302,
            headers: [['Location', `https://other.test/next?leak=${lateCanary}`]],
          };
        },
      });
      const oauthDef = definition({
        auth: {
          type: 'oauth2',
          values: {
            grant: 'client_credentials', tokenUrl: 'https://auth.test/token', authUrl: '',
            clientId: 'wb', clientSecret: { secret: 'cs' }, scopes: '', audience: '', clientAuth: 'basic',
          },
        },
      });
      await runner.execute(oauthDef);
      expect(JSON.stringify(runner.events)).not.toContain(lateCanary);
    });

    it('returns unredacted rawExchange only from executeRaw while keeping emitted events redacted', async () => {
      const secret = 'raw-exchange-secret-777';
      const ok = harness({
        resolve: async () => secret,
        send: async (_r, { onSent }) => {
          onSent();
          return {
            outcome: 'response',
            status: 200,
            headers: [['Set-Cookie', 'sid=cookie-val-888']],
            body: readable(`echo:${secret}`),
          };
        },
      });
      const res = await ok.runner.executeRaw(
        { executionId: 'raw-1', definition: definition() },
        { emit: (e) => ok.events.push(e) },
        ok.controller.signal,
      );
      expect(res.outcome).toBe('response');
      expect(res.rawExchange?.request.headers).toContainEqual(['Authorization', `Bearer ${secret}`]);
      expect(res.rawExchange?.response?.headers).toContainEqual(['Set-Cookie', 'sid=cookie-val-888']);
      expect(res.rawExchange?.response?.bodyPreview).toBe(`echo:${secret}`);
      expect(JSON.stringify(ok.events)).not.toContain(secret);
      expect(JSON.stringify(ok.events)).not.toContain('cookie-val-888');
    });
  });
});

describe('credential-named variables are masked in responses', () => {
  const echoed = 'echo-SECRET-value-1';
  const run = async (variable: string) => {
    const { execute, events } = harness({
      send: async (_request, { onSent }) => {
        onSent();
        return { outcome: 'response', status: 200, headers: [], body: readable(`got ${echoed} back`) };
      },
    });
    const request = definition({ auth: { type: 'none' }, url: 'https://example.test/{{path}}' });
    await execute(request, { scopes: { local: { path: 'x', [variable]: echoed } } });
    return previewText(events);
  };

  it('masks the value of a variable named like a credential when the API echoes it', async () => {
    const preview = await run('sessionToken');
    expect(preview).not.toContain(echoed);
    expect(preview).toContain('[redacted]');
  });

  it('leaves the value of an ordinary variable alone', async () => {
    expect(await run('color')).toContain(echoed);
  });
});
