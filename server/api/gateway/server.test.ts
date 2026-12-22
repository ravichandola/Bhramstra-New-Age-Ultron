// @vitest-environment node
import type { AddressInfo } from 'node:net';
import { executionEventSchema, type ExecutionEvent } from '@bhramastra/api-contracts';
import { SSRF_PUBLIC_ADDRESS } from '@bhramastra/api-testing/ssrf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeAuthorizer, fakeResolver, fakeTransport, memoryLogger, textResponse } from './fakes.ts';
import { createGatewayServer, type GatewayOptions } from './server.ts';

const WORKSPACE = '0b9f3b0e-7a4e-4f4e-9d0e-2f6a3c1f5a11';
const OTHER_WORKSPACE = '1c0a4c1f-8b5f-4a5f-8e1f-3a7b4d2a6b22';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.CANARY_JWT_PAYLOAD.CANARY_JWT_SIG';

const definition = (url = 'https://example.com/a?token=CANARY_QUERY') => ({
  id: 'r1', revision: 1, method: 'POST', url, query: [],
  headers: [{ key: 'X-Canary', value: 'CANARY_HEADER', enabled: true }],
  auth: { type: 'none' }, body: { kind: 'raw', mime: 'text/plain', text: 'CANARY_BODY' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 5000, totalMs: 10_000 } },
});
const executeBody = (overrides: Record<string, unknown> = {}) => ({
  executionId: 'exec-1', workspaceId: WORKSPACE, definition: definition(), ...overrides,
});

const open: { close(): Promise<void> }[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((item) => item.close())); });

async function start(overrides: Partial<GatewayOptions> = {}, parts: { transport?: ReturnType<typeof fakeTransport>; resolver?: ReturnType<typeof fakeResolver> } = {}) {
  const auth = fakeAuthorizer();
  const transport = parts.transport ?? fakeTransport();
  const resolver = parts.resolver ?? fakeResolver();
  const log = memoryLogger();
  let time = 1_000;
  const server = createGatewayServer({
    authorizer: auth.authorizer, transport: transport.transport, resolver: resolver.resolver, logger: log.logger,
    now: () => time, allowedOrigins: ['https://console.example.test'], ...overrides,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.push({ close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = { authorization: `Bearer ${JWT}` }) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  return { base, post, auth, transport, resolver, log, advance: (ms: number) => { time += ms; } };
}

async function events(response: Response): Promise<ExecutionEvent[]> {
  const text = await response.text();
  return text.split('\n').filter(Boolean).map((line) => executionEventSchema.parse(JSON.parse(line)));
}

describe('health', () => {
  it('answers without a token and says nothing about the setup', async () => {
    const { base } = await start();
    const response = await fetch(`${base}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('answers 404 for unknown paths and 405 for the wrong method', async () => {
    const { base, post } = await start();
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/v1/execute`)).status).toBe(405);
    expect((await post('/health', {})).status).toBe(405);
  });
});

describe('authorization', () => {
  it('stops an open execution when current membership is revoked', async () => {
    let active = true;
    const authorizer = { authorize: async () => active
      ? { ok: true as const, userId: 'user-1', role: 'tester' }
      : { ok: false as const, reason: 'forbidden' as const } };
    const hang = fakeTransport(({ options }) => new Promise((resolve) => options.signal.addEventListener('abort', () => resolve({ outcome: 'transport_error', phase: 'transfer' }))));
    const { post } = await start({ authorizer, authorizationRecheckMs: 10 }, { transport: hang });
    const running = post('/v1/execute', executeBody());
    await vi.waitFor(() => expect(hang.calls).toHaveLength(1));
    active = false;
    const list = await events(await running);
    expect(list.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'cancelled' } });
  });
  it.each([
    ['no header', {}],
    ['not a bearer token', { authorization: 'Basic abc' }],
    ['empty token', { authorization: 'Bearer ' }],
  ])('refuses %s with 401 before reading the body or asking the authorizer', async (_name, headers) => {
    const { post, auth, transport } = await start();
    const response = await post('/v1/execute', executeBody(), headers);
    expect(response.status).toBe(401);
    expect(auth.calls).toEqual([]);
    expect(transport.calls).toEqual([]);
  });

  it.each([
    [{ ok: false, reason: 'unauthenticated' }, 401],
    [{ ok: false, reason: 'forbidden' }, 403],
    [{ ok: false, reason: 'unavailable' }, 503],
  ] as const)('maps %j to %i and never sends', async (verdict, status) => {
    const auth = fakeAuthorizer(verdict);
    const { post, transport } = await start({ authorizer: auth.authorizer });
    expect((await post('/v1/execute', executeBody())).status).toBe(status);
    expect(transport.calls).toEqual([]);
  });

  it('refuses when the authorizer throws', async () => {
    const { post, transport } = await start({ authorizer: { authorize: async () => { throw new Error('rpc down'); } } });
    expect((await post('/v1/execute', executeBody())).status).toBe(503);
    expect(transport.calls).toEqual([]);
  });

  it('passes the token and the workspace to the authorizer', async () => {
    const { post, auth } = await start();
    await (await post('/v1/execute', executeBody())).text();
    expect(auth.calls.length).toBeGreaterThanOrEqual(3);
    expect(auth.calls.every((call) => call.token === JWT && call.workspaceId === WORKSPACE)).toBe(true);
  });
});

describe('execute', () => {
  it('streams NDJSON events ending in completed, connecting to the checked address only', async () => {
    const transport = fakeTransport(() => textResponse('hello'));
    const resolver = fakeResolver();
    const { post } = await start({}, { transport, resolver });
    const response = await post('/v1/execute', executeBody());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/x-ndjson');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const list = await events(response);
    expect(list.map((event) => event.type)).toEqual(['accepted', 'headers', 'preview_chunk', 'completed']);
    expect(list.map((event) => event.seq)).toEqual([1, 2, 3, 4]);
    expect(list.every((event) => event.executionId === 'exec-1')).toBe(true);
    expect(resolver.calls).toEqual(['example.com']);
    expect(transport.calls[0]?.options.destination.address).toBe(SSRF_PUBLIC_ADDRESS);
  });

  it('refuses a private destination: no connection, config_error destination_guard, and the attempt is counted', async () => {
    const transport = fakeTransport();
    const resolver = fakeResolver({ 'example.com': ['10.0.0.5'] });
    const { post, log } = await start({}, { transport, resolver });
    const list = await events(await post('/v1/execute', executeBody()));
    expect(list.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'config_error', code: 'destination_guard' } });
    expect(transport.calls).toEqual([]);
    expect(log.entries).toContainEqual({ event: 'guard_refused', executionId: 'exec-1', workspaceId: WORKSPACE, host: 'example.com', reason: 'blocked:private' });
  });

  it('says the same thing for a missing name and a private one, so internal names cannot be probed', async () => {
    const privateName = fakeResolver({ 'a.test': ['10.0.0.5'] });
    const missing = fakeResolver({});
    const one = await start({}, { resolver: privateName });
    const two = await start({}, { resolver: missing });
    const body = (host: string) => executeBody({ definition: definition(`https://${host}/`) });
    expect(await (await one.post('/v1/execute', body('a.test'))).text()).toEqual(await (await two.post('/v1/execute', body('a.test'))).text());
  });

  it('stops a cloud send that uses a secret', async () => {
    const { post, transport } = await start();
    const auth = { type: 'bearer', values: { token: { secret: 'API_TOKEN' } } };
    const response = await post('/v1/execute', executeBody({ definition: { ...definition(), auth } }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'cloud_secrets_unavailable', message: 'Cloud sends need hosted secrets.' });
    expect(transport.calls).toEqual([]);
  });

  it.each([
    ['not json', '{nope'],
    ['not an object', '[]'],
    ['missing fields', '{}'],
  ])('answers 400 for %s', async (_name, body) => {
    const { post, transport } = await start();
    expect((await post('/v1/execute', body)).status).toBe(400);
    expect(transport.calls).toEqual([]);
  });

  it('answers 413 for a body over the limit', async () => {
    const { post } = await start({ maxBodyBytes: 200 });
    expect((await post('/v1/execute', executeBody())).status).toBe(413);
  });

  it('limits the sixth send to one host in a second with 429 and a clear message', async () => {
    const { post, advance, log } = await start();
    for (let index = 1; index <= 5; index += 1) {
      expect((await post('/v1/execute', executeBody({ executionId: `e${index}` }))).status).toBe(200);
    }
    const sixth = await post('/v1/execute', executeBody({ executionId: 'e6' }));
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get('retry-after')).toBe('1');
    expect(await sixth.json()).toMatchObject({ code: 'rate_limited', message: expect.stringMatching(/example\.com.*5 per second/) });
    expect(log.entries).toContainEqual(expect.objectContaining({ event: 'rate_limited', host: 'example.com', scope: 'host' }));
    advance(1000);
    expect((await post('/v1/execute', executeBody({ executionId: 'e7' }))).status).toBe(200);
  });

  it('refuses a second live execution with the same id and caps live executions per workspace', async () => {
    const hang = fakeTransport(({ options }) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const { post, base } = await start({ maxConcurrentPerWorkspace: 1 }, { transport: hang });
    const first = post('/v1/execute', executeBody());
    await vi.waitFor(() => expect(hang.calls.length).toBe(1));
    expect((await post('/v1/execute', executeBody())).status).toBe(409);
    expect((await post('/v1/execute', executeBody({ executionId: 'other', definition: definition('https://example.com/b') }))).status).toBe(429);
    await post('/v1/cancel', { executionId: 'exec-1', workspaceId: WORKSPACE });
    await (await first).text();
    expect(base).toBeTruthy();
  });
});

describe('cancel', () => {
  async function startHanging() {
    const hang = fakeTransport(({ options }) => new Promise((resolve) => options.signal.addEventListener('abort', () => resolve({ outcome: 'transport_error', phase: 'transfer' }))));
    const ctx = await start({}, { transport: hang });
    const running = ctx.post('/v1/execute', executeBody());
    await vi.waitFor(() => expect(hang.calls.length).toBe(1));
    return { ...ctx, running };
  }

  it('cancels a running execution of the same workspace and user and ends its stream', async () => {
    const { post, running } = await startHanging();
    const cancel = await post('/v1/cancel', { executionId: 'exec-1', workspaceId: WORKSPACE });
    expect(cancel.status).toBe(202);
    const list = await events(await running);
    expect(list.at(-1)).toMatchObject({ type: 'error', data: { outcome: 'cancelled', sent: true } });
  });

  it('answers 404 for another workspace, another user or an unknown id, and leaves the run alone', async () => {
    const { post, running, auth } = await startHanging();
    expect((await post('/v1/cancel', { executionId: 'exec-1', workspaceId: OTHER_WORKSPACE })).status).toBe(404);
    expect((await post('/v1/cancel', { executionId: 'nope', workspaceId: WORKSPACE })).status).toBe(404);
    auth.calls.length = 0;
    const second = await start({ authorizer: fakeAuthorizer({ ok: true, userId: 'user-2', role: 'editor' }).authorizer });
    expect((await second.post('/v1/cancel', { executionId: 'exec-1', workspaceId: WORKSPACE })).status).toBe(404);
    await post('/v1/cancel', { executionId: 'exec-1', workspaceId: WORKSPACE });
    await (await running).text();
  });

  it('refuses cancel without a token and with a bad body', async () => {
    const { post } = await start();
    expect((await post('/v1/cancel', { executionId: 'e', workspaceId: WORKSPACE }, {})).status).toBe(401);
    expect((await post('/v1/cancel', { executionId: 5 })).status).toBe(400);
  });
});

describe('cancel by another user inside one gateway', () => {
  it('does not let a second user cancel the first user\'s execution', async () => {
    const users = ['user-1', 'user-2'];
    const authorizer = { authorize: async (token: string) => ({ ok: true as const, userId: token === 'tok2' ? users[1]! : users[0]!, role: 'editor' }) };
    const hang = fakeTransport(({ options }) => new Promise((resolve) => options.signal.addEventListener('abort', () => resolve({ outcome: 'transport_error', phase: 'transfer' }))));
    const { post } = await start({ authorizer }, { transport: hang });
    const running = post('/v1/execute', executeBody(), { authorization: 'Bearer tok1' });
    await vi.waitFor(() => expect(hang.calls.length).toBe(1));
    expect((await post('/v1/cancel', { executionId: 'exec-1', workspaceId: WORKSPACE }, { authorization: 'Bearer tok2' })).status).toBe(404);
    expect((await post('/v1/cancel', { executionId: 'exec-1', workspaceId: WORKSPACE }, { authorization: 'Bearer tok1' })).status).toBe(202);
    await (await running).text();
  });
});

describe('browser access', () => {
  it('rejects a real mutation from an unapproved origin before authorization or transport', async () => {
    const { post, auth, transport } = await start();
    const result = await post('/v1/execute', executeBody(), { authorization: `Bearer ${JWT}`, origin: 'https://evil.test' });
    expect(result.status).toBe(403);
    expect(auth.calls).toEqual([]);
    expect(transport.calls).toEqual([]);
  });
  it('answers a preflight only for an allowed console origin', async () => {
    const { base } = await start();
    const allowed = await fetch(`${base}/v1/execute`, { method: 'OPTIONS', headers: { origin: 'https://console.example.test', 'access-control-request-method': 'POST' } });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://console.example.test');
    expect(allowed.headers.get('access-control-allow-headers')).toContain('Authorization');
    const refused = await fetch(`${base}/v1/execute`, { method: 'OPTIONS', headers: { origin: 'https://evil.test', 'access-control-request-method': 'POST' } });
    expect(refused.status).toBe(403);
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('adds the allow header to a real response only for an allowed origin', async () => {
    const { post } = await start();
    const good = await post('/v1/execute', executeBody({ executionId: 'a' }), { authorization: `Bearer ${JWT}`, origin: 'https://console.example.test' });
    expect(good.headers.get('access-control-allow-origin')).toBe('https://console.example.test');
    await good.text();
  });
});

describe('logs', () => {
  it('records execution id, workspace, host, status, bytes and timings, and nothing else', async () => {
    const { post, log } = await start();
    await (await post('/v1/execute', executeBody())).text();
    const entry = log.entries.find((item) => item.event === 'execution');
    expect(entry).toMatchObject({ event: 'execution', executionId: 'exec-1', workspaceId: WORKSPACE, host: 'example.com', status: 200, outcome: 'response' });
    expect(entry).toEqual(expect.objectContaining({ bytes: expect.any(Number), durationMs: expect.any(Number) }));
    expect(Object.keys(entry!).sort()).toEqual(['bytes', 'durationMs', 'event', 'executionId', 'host', 'outcome', 'status', 'workspaceId'].sort());
  });

  it('canary: no URL query, header, body, scope value or token reaches any log line or console output', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const written: string[] = [];
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => { written.push(String(chunk)); return true; }) as never);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => { written.push(String(chunk)); return true; }) as never);
    try {
      const transport = fakeTransport(() => textResponse('CANARY_RESPONSE_BODY', [['x-canary', 'CANARY_RESPONSE_HEADER'], ['set-cookie', 'sid=CANARY_COOKIE']]));
      const { post, log } = await start({}, { transport });
      const scopes = { local: { who: 'CANARY_SCOPE' } };
      await (await post('/v1/execute', executeBody({ scopes }))).text();
      await (await post('/v1/execute', executeBody({ executionId: 'bad', definition: definition('https://example.com/?q=CANARY_QUERY2&u=CANARY_NOT_HOST'), scopes: 'CANARY_BAD' }))).text();
      await (await post('/v1/execute', executeBody({ executionId: 'g' }), { authorization: `Bearer ${JWT}` })).text();
      const blocked = await start({}, { resolver: fakeResolver({ 'example.com': ['10.0.0.5'] }) });
      await (await blocked.post('/v1/execute', executeBody())).text();
      await blocked.post('/v1/execute', '{CANARY_BODY', { authorization: `Bearer ${JWT}` });
      const all = [...log.lines, ...blocked.log.lines, ...written, ...spies.flatMap((spy) => spy.mock.calls.map((call) => JSON.stringify(call)))].join('\n');
      for (const canary of ['CANARY_QUERY', 'CANARY_HEADER', 'CANARY_BODY', 'CANARY_SCOPE', 'CANARY_JWT', 'CANARY_RESPONSE', 'CANARY_COOKIE', 'CANARY_BAD', 'token=']) {
        expect(all).not.toContain(canary);
      }
      expect(log.lines.length).toBeGreaterThan(0);
    } finally {
      [...spies, out, err].forEach((spy) => spy.mockRestore());
    }
  });
});
