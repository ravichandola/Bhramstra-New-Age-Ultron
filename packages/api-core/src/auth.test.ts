// @vitest-environment node
import { startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import type { CompiledRequest, RequestDefinition } from '@bhramastra/api-contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { compileRequest, materializeAuth } from './index.ts';

const ref = { secret: 'catalog-credential' };
const bearer = { type: 'bearer', values: { token: ref } } as const;
const apiKeyHeader = { type: 'api_key', values: { location: 'header', name: 'X-API-Key', value: ref } } as const;
const apiKeyQuery = { type: 'api_key', values: { location: 'query', name: 'api_key', value: ref } } as const;
const basic = { type: 'basic', values: { username: 'tést', password: ref } } as const;
const isolatedSurrogate = String.fromCharCode(0xd800);
const settings = { followRedirects: true, maxRedirects: 10, timeouts: { connectMs: 10_000, headersMs: 30_000, totalMs: 120_000 } };

function compiled(auth: RequestDefinition['auth'], fields: Partial<CompiledRequest> = {}): CompiledRequest {
  return { method: 'GET', url: 'https://example.test/echo', headers: [], settings, auth, ...fields };
}

function prepare(request: CompiledRequest, value?: string) {
  return materializeAuth(request, { resolve: async () => value }, new AbortController().signal);
}

describe('Workbench auth materialization (WB-EXE-05)', () => {
  it('leaves manual auth headers intact when the auth mode is none', async () => {
    const request = compiled({ type: 'none' }, { headers: [['Authorization', 'manual-fixture-value']] });
    const resolve = vi.fn();
    const result = await materializeAuth(request, { resolve }, new AbortController().signal);
    expect(result).toEqual({ ok: true, request: {
      method: 'GET', url: request.url, headers: [['Authorization', 'manual-fixture-value']], settings,
    } });
    expect(resolve).not.toHaveBeenCalled();
  });

  // WB-EXE-05: the OAuth 2.0 settings are in the contract, but nothing sends them until a token provider is wired in.
  it('refuses OAuth 2.0 as invalid_auth without asking for a secret or sending anything', async () => {
    const oauth = {
      type: 'oauth2',
      values: {
        grant: 'client_credentials', tokenUrl: 'https://auth.example.test/token', authUrl: '', clientId: 'workbench',
        clientSecret: ref, scopes: '', audience: '', clientAuth: 'basic',
      },
    } as const;
    const resolve = vi.fn();
    await expect(materializeAuth(compiled(oauth), { resolve }, new AbortController().signal))
      .resolves.toEqual({ ok: false, error: { code: 'invalid_auth' } });
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each([
    compiled(bearer, { headers: [['authorization', 'manual-fixture-value']] }),
    compiled(apiKeyHeader, { headers: [['x-API-KEY', 'manual-fixture-value']] }),
    compiled(apiKeyQuery, { url: 'https://example.test/echo?api%5Fkey=manual-fixture-value' }),
  ])('rejects an occupied auth slot before asking for a secret ($auth.type)', async (request) => {
    const resolve = vi.fn();
    await expect(materializeAuth(request, { resolve }, new AbortController().signal))
      .resolves.toEqual({ ok: false, error: { code: 'auth_conflict' } });
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each<RequestDefinition['auth']>([
    { type: 'basic', values: { username: 'bad:name', password: ref } },
    { type: 'basic', values: { username: 'bad\nname', password: ref } },
    { type: 'basic', values: { username: isolatedSurrogate, password: ref } },
    { type: 'api_key', values: { location: 'header', name: 'Host', value: ref } },
    { type: 'api_key', values: { location: 'header', name: 'Transfer-Encoding', value: ref } },
    { type: 'api_key', values: { location: 'header', name: 'Bad Header', value: ref } },
    { type: 'api_key', values: { location: 'query', name: isolatedSurrogate, value: ref } },
  ])('rejects invalid auth settings before reading a secret ($type)', async (auth) => {
    const resolve = vi.fn();
    await expect(materializeAuth(compiled(auth), { resolve }, new AbortController().signal))
      .resolves.toEqual({ ok: false, error: { code: 'invalid_auth' } });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('rejects an invalid compiled request before reading a secret', async () => {
    const resolve = vi.fn();
    const request = compiled(bearer, { url: '/relative' });
    await expect(materializeAuth(request, { resolve }, new AbortController().signal))
      .resolves.toEqual({ ok: false, error: { code: 'invalid_request' } });
    expect(resolve).not.toHaveBeenCalled();
  });

  it.each([
    { auth: bearer, value: '' },
    { auth: bearer, value: 'contains spaces' },
    { auth: apiKeyHeader, value: 'multi\nline' },
    { auth: apiKeyHeader, value: ' leading-space' },
    { auth: apiKeyQuery, value: '' },
    { auth: apiKeyQuery, value: isolatedSurrogate },
    { auth: basic, value: 'multi\rline' },
    { auth: basic, value: isolatedSurrogate },
  ])('rejects an invalid $auth.type credential without exposing its value', async ({ auth, value }) => {
    await expect(prepare(compiled(auth), value)).resolves.toEqual({ ok: false, error: { code: 'invalid_secret' } });
  });

  it('names a missing reference and accepts an empty Basic password (WB-ENV-04)', async () => {
    await expect(prepare(compiled(basic))).resolves.toEqual({
      ok: false, error: { code: 'missing_secret', name: 'catalog-credential' },
    });
    await expect(prepare(compiled(basic), '')).resolves.toMatchObject({
      ok: true, request: { headers: [['Authorization', `Basic ${Buffer.from('tést:').toString('base64')}`]] },
    });
  });

  it('returns a stable diagnostic when the resolver fails (WB-ENV-02)', async () => {
    const resolve = vi.fn().mockRejectedValue(new Error('fixture exception containing a sensitive value'));
    await expect(materializeAuth(compiled(bearer), { resolve }, new AbortController().signal))
      .resolves.toEqual({ ok: false, error: { code: 'secret_lookup_failed' } });
  });

  it('avoids starting a secret lookup after cancellation (WB-EXE-02)', async () => {
    const controller = new AbortController();
    controller.abort('fixture abort reason');
    const resolve = vi.fn();
    await expect(materializeAuth(compiled(bearer), { resolve }, controller.signal))
      .resolves.toEqual({ ok: false, error: { code: 'cancelled' } });
    expect(resolve).not.toHaveBeenCalled();
  });

  it('returns cancellation promptly even if an adapter ignores the signal (WB-EXE-02)', async () => {
    const controller = new AbortController();
    let rejectLookup: (failure: Error) => void = () => {};
    const resolve = vi.fn(() => new Promise<string>((_, reject) => { rejectLookup = reject; }));
    const pending = materializeAuth(compiled(bearer), { resolve }, controller.signal);
    controller.abort('fixture abort reason');
    await expect(pending).resolves.toEqual({ ok: false, error: { code: 'cancelled' } });
    expect(resolve).toHaveBeenCalledWith(ref, controller.signal);
    rejectLookup(new Error('late fixture failure'));
  });

  it('uses a detached request while the secret is being loaded', async () => {
    const input = compiled(bearer, { headers: [['Accept', 'application/json']] });
    const resolve = vi.fn(async () => {
      input.url = 'https://other.example.test/';
      input.headers.push(['X-Late-Change', 'changed']);
      return 'fixture.token';
    });
    const result = await materializeAuth(input, { resolve }, new AbortController().signal);
    expect(result).toMatchObject({
      ok: true,
      request: {
        url: 'https://example.test/echo',
        headers: [['Accept', 'application/json'], ['Authorization', 'Bearer fixture.token']],
      },
    });
    expect(input.headers).toEqual([['Accept', 'application/json'], ['X-Late-Change', 'changed']]);
  });
});

describe('configured credentials reach the synthetic loopback fixture', () => {
  let fixture: WorkbenchFixtureServer;

  beforeAll(async () => {
    fixture = await startWorkbenchFixtureServer();
  });
  afterAll(async () => {
    await fixture?.close();
  });

  it.each([
    { auth: bearer, value: 'fixture.token~A=', header: ['authorization', 'Bearer fixture.token~A='] },
    { auth: basic, value: 'päss: 📦', header: ['authorization', `Basic ${Buffer.from('tést:päss: 📦').toString('base64')}`] },
    { auth: apiKeyHeader, value: 'fixture-key', header: ['x-api-key', 'fixture-key'] },
    { auth: apiKeyQuery, value: 'fixture+& key', query: '&api_key=fixture%2B%26+key' },
  ])('sends the selected $auth.type auth field (WB-EXE-05)', async ({ auth, value, header, query }) => {
    const saved = {
      id: 'echo', revision: 1, method: 'GET', url: `${fixture.origin}/echo?tag=a%20b~&tag=second`,
      query: [], headers: [], auth, body: { kind: 'none' }, settings,
    };
    const compilation = compileRequest(saved);
    if (!compilation.ok) throw new Error(compilation.error.code);
    const original = structuredClone(compilation.request);
    const result = await prepare(compilation.request, value);
    if (!result.ok) throw new Error(result.error.code);
    expect(compilation.request).toEqual(original);
    expect(result.request).not.toHaveProperty('auth');

    const response = await fetch(result.request.url, { headers: result.request.headers, redirect: 'manual' });
    expect(response.status).toBe(200);
    const { target, rawHeaders } = await response.json() as { target: string; rawHeaders: string[] };
    expect(target).toBe(`/echo?tag=a%20b~&tag=second${query ?? ''}`);
    if (header) {
      const [expectedName, expectedValue] = header;
      const index = rawHeaders.findIndex((name, index) => index % 2 === 0 && name.toLowerCase() === expectedName);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(rawHeaders[index + 1]).toBe(expectedValue);
    }
  });
});
