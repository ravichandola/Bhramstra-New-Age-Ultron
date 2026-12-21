import { describe, expect, it, vi } from 'vitest';
import type { OAuth2Values } from '@bhramastra/api-core';
import { settingsKey } from '@bhramastra/api-core';
import { createOAuthClient, settingsFrom, TOKEN_RESPONSE_MAX_BYTES, type OAuthProviderDeps } from './oauthProvider';
import { createTokenStorage, OAUTH_TOKENS_KEY, tokenFor, type StoredToken } from './oauthTokens';
import type { SecretStore } from './secretStore';

// WB-EXE-05
const API = 'https://api.test';
const IDP = 'https://auth.test';
const T0 = 1_000_000;

const cc: OAuth2Values = {
  grant: 'client_credentials', tokenUrl: `${IDP}/oauth/token`, authUrl: '', clientId: 'workbench',
  clientSecret: { secret: 'client_secret' }, scopes: 'read write', audience: '', clientAuth: 'basic',
};
const code: OAuth2Values = {
  ...cc, grant: 'authorization_code', authUrl: `${IDP}/oauth/authorize`, clientSecret: null, clientAuth: 'body',
};

function memoryArea() {
  let stored: unknown;
  return {
    get: vi.fn(async () => (stored === undefined ? {} : { [OAUTH_TOKENS_KEY]: stored })),
    set: vi.fn(async (items: Record<string, unknown>) => { stored = items[OAUTH_TOKENS_KEY]; }),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const grant = (over: Record<string, unknown> = {}) => json({ access_token: 'access-1', token_type: 'Bearer', expires_in: 3600, ...over });

function setup(options: { secrets?: SecretStore; approved?: boolean | ((origin: string) => boolean); apiOrigin?: string; fetch?: typeof fetch } = {}) {
  const storage = createTokenStorage(memoryArea());
  const secrets: SecretStore = options.secrets ?? { v: 1, items: [
    { userId: 'u1', workspaceId: 'w1', origin: IDP, name: 'client_secret', value: 'sekret-value', updatedAt: 1 },
  ] };
  const fetchMock = vi.fn<typeof fetch>(options.fetch ?? (async () => grant()));
  const isApproved = vi.fn(async (origin: string) => typeof options.approved === 'function' ? options.approved(origin) : options.approved ?? true);
  let clock = T0;
  const deps: OAuthProviderDeps = {
    tokens: storage, secrets: { read: async () => secrets }, isApproved,
    scope: { userId: 'u1', workspaceId: 'w1', apiOrigin: options.apiOrigin ?? API },
    fetch: fetchMock, now: () => clock, inflight: new Map(),
  };
  return {
    storage, fetchMock, isApproved, deps, client: createOAuthClient(deps),
    advance: (ms: number) => { clock += ms; },
    signal: new AbortController().signal,
  };
}

const record = (over: Partial<StoredToken> = {}, values: OAuth2Values = cc): StoredToken => ({
  userId: 'u1', workspaceId: 'w1', origin: API, settingsKey: settingsKey(settingsFrom(values)), tokenOrigin: IDP,
  grant: values.grant, accessToken: 'cached-access', obtainedAt: T0, usableUntil: T0 + 3_000_000, ...over,
});
const sentForm = (call: unknown[]) => Object.fromEntries(new URLSearchParams((call[1] as RequestInit).body as string));

describe('client credentials', () => {
  it('asks the token endpoint once, keeps the token and says it is fresh', async () => {
    const { client, fetchMock, storage, signal } = setup({ fetch: async () => grant({ refresh_token: 'refresh-1', scope: 'read' }) });
    const result = await client.provider.accessToken(cc, signal, { renew: false });
    expect(result).toEqual({ ok: true, token: 'access-1', fresh: true, redact: ['access-1', 'refresh-1'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${IDP}/oauth/token`);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    expect((init!.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa('workbench:sekret-value')}`);
    expect(sentForm(fetchMock.mock.calls[0]!)).toEqual({ grant_type: 'client_credentials', scope: 'read write' });
    const stored = tokenFor(await storage.read(), { userId: 'u1', workspaceId: 'w1', origin: API, settingsKey: settingsKey(settingsFrom(cc)) });
    expect(stored).toMatchObject({ accessToken: 'access-1', refreshToken: 'refresh-1', tokenOrigin: IDP, grant: 'client_credentials', scope: 'read', obtainedAt: T0 });
  });

  it('stops using the token a margin before it expires (60 seconds for a one hour token)', async () => {
    const { client, storage, signal } = setup();
    await client.provider.accessToken(cc, signal, { renew: false });
    const [stored] = (await storage.read()).items;
    expect(stored!.usableUntil).toBe(T0 + 3_600_000 - 60_000);
  });

  it('gives the cached token without any network call, or approval check, while it is usable', async () => {
    const { client, fetchMock, isApproved, storage, signal } = setup();
    await storage.save(record({ refreshToken: 'refresh-cached' }));
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({
      ok: true, token: 'cached-access', fresh: false, redact: ['cached-access', 'refresh-cached'],
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(isApproved).not.toHaveBeenCalled();
  });

  it('uses a token with no lifetime until told to renew', async () => {
    const { client, fetchMock, advance, storage, signal } = setup();
    await storage.save(record({ usableUntil: null }));
    advance(10 * 24 * 3600 * 1000);
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toMatchObject({ ok: true, token: 'cached-access', fresh: false });
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(client.provider.accessToken(cc, signal, { renew: true })).resolves.toMatchObject({ ok: true, token: 'access-1', fresh: true });
  });

  it('gets a new token once the old one is past its margin, and when asked to renew', async () => {
    const { client, fetchMock, advance, storage, signal } = setup();
    await storage.save(record());
    advance(3_000_001);
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toMatchObject({ token: 'access-1', fresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await client.provider.accessToken(cc, signal, { renew: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps tokens apart by API origin and by settings', async () => {
    const { client, fetchMock, storage, signal } = setup();
    await storage.save(record({ origin: 'https://other-api.test' }));
    await storage.save(record({ settingsKey: settingsKey(settingsFrom({ ...cc, scopes: 'admin' })) }));
    await client.provider.accessToken(cc, signal, { renew: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('makes one token call when two Sends ask at once', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { client, fetchMock, signal } = setup({ fetch: async () => { await gate; return grant(); } });
    const first = client.provider.accessToken(cc, signal, { renew: false });
    const second = client.provider.accessToken(cc, signal, { renew: false });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    release();
    expect(await first).toEqual(await second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('cancelling', () => {
  it("one Send's cancel does not fail the other Send waiting for the same token", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { client, fetchMock, storage } = setup({ fetch: async () => { await gate; return grant(); } });
    const cancelFirst = new AbortController();
    const first = client.provider.accessToken(cc, cancelFirst.signal, { renew: false });
    const second = client.provider.accessToken(cc, new AbortController().signal, { renew: false });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    cancelFirst.abort();
    expect(await first).toEqual({ ok: false, error: { code: 'cancelled' } });
    release();
    expect(await second).toMatchObject({ ok: true, token: 'access-1' });
    expect(tokenFor(await storage.read(), client.scopeFor(cc))).toMatchObject({ accessToken: 'access-1' });
  });

  it('answers cancelled at once for a signal that is already cancelled', async () => {
    const { client, fetchMock } = setup();
    const done = new AbortController();
    done.abort();
    expect(await client.provider.accessToken(cc, done.signal, { renew: false })).toEqual({ ok: false, error: { code: 'cancelled' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('refreshing', () => {
  const expired = (over: Partial<StoredToken> = {}) => record({ refreshToken: 'refresh-old', usableUntil: T0 - 1, ...over });

  it('uses the refresh token and keeps the old one when the answer has none', async () => {
    const { client, fetchMock, storage, signal } = setup({ fetch: async () => grant({ access_token: 'access-2' }) });
    await storage.save(expired());
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({
      ok: true, token: 'access-2', fresh: true, redact: ['access-2', 'refresh-old'],
    });
    expect(sentForm(fetchMock.mock.calls[0]!)).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-old' });
    expect((await storage.read()).items[0]).toMatchObject({ accessToken: 'access-2', refreshToken: 'refresh-old' });
  });

  it('replaces a refresh token that rotates', async () => {
    const { client, storage, signal } = setup({ fetch: async () => grant({ access_token: 'access-2', refresh_token: 'refresh-new' }) });
    await storage.save(expired());
    await client.provider.accessToken(cc, signal, { renew: false });
    expect((await storage.read()).items[0]).toMatchObject({ refreshToken: 'refresh-new' });
  });

  it('refreshes for authorization code with only the client id, as a public client', async () => {
    const { client, fetchMock, storage, signal } = setup({ fetch: async () => grant({ access_token: 'access-2' }) });
    await storage.save(expired({ grant: 'authorization_code', settingsKey: settingsKey(settingsFrom(code)) }));
    await client.provider.accessToken(code, signal, { renew: false });
    expect(sentForm(fetchMock.mock.calls[0]!)).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-old', client_id: 'workbench' });
    expect((fetchMock.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('falls back to client credentials when the refresh token is refused, and forgets the old token', async () => {
    let calls = 0;
    const { client, fetchMock, storage, signal } = setup({
      fetch: async () => (++calls === 1 ? json({ error: 'invalid_grant' }, 400) : grant({ access_token: 'access-3' })),
    });
    await storage.save(expired());
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toMatchObject({ ok: true, token: 'access-3', fresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await storage.read()).items.map((item) => item.accessToken)).toEqual(['access-3']);
  });

  it('asks for Get token when an authorization code refresh is refused, and forgets the old token', async () => {
    const { client, storage, signal } = setup({ fetch: async () => json({ error: 'invalid_grant' }, 400) });
    await storage.save(expired({ grant: 'authorization_code', settingsKey: settingsKey(settingsFrom(code)) }));
    await expect(client.provider.accessToken(code, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'oauth_token_required' } });
    expect((await storage.read()).items).toEqual([]);
  });

  it('uses a newer token that another worker stored while its refresh token was being refused', async () => {
    const { client, fetchMock, storage, signal } = setup({
      fetch: async () => {
        await storage.save(expired({ accessToken: 'from-other-worker', refreshToken: 'refresh-newer', obtainedAt: T0 + 5, usableUntil: T0 + 100_000 }));
        return json({ error: 'invalid_grant' }, 400);
      },
    });
    await storage.save(expired());
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toMatchObject({ ok: true, token: 'from-other-worker', fresh: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not forget the refresh token when the endpoint is only unavailable', async () => {
    const { client, storage, signal } = setup({ fetch: async () => json({ error: 'temporarily_unavailable' }, 503) });
    await storage.save(expired());
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({
      ok: false, error: { code: 'oauth_token_failed', name: 'temporarily_unavailable' },
    });
    expect((await storage.read()).items[0]).toMatchObject({ refreshToken: 'refresh-old' });
  });
});

describe('authorization code', () => {
  it('asks for Get token when there is no token, without any call', async () => {
    const { client, fetchMock, isApproved, signal } = setup();
    await expect(client.provider.accessToken(code, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'oauth_token_required' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(isApproved).not.toHaveBeenCalled();
  });

  it('exchanges the code with the verifier and redirect URI, and keeps the tokens', async () => {
    const { client, fetchMock, storage, signal } = setup({ fetch: async () => grant({ refresh_token: 'refresh-1' }) });
    const result = await client.exchangeCode(code, { code: 'auth-code', verifier: 'ver-ifier', redirectUri: 'https://x.chromiumapp.org/workbench-oauth' }, signal);
    expect(result).toMatchObject({ ok: true, token: 'access-1', fresh: true });
    expect(sentForm(fetchMock.mock.calls[0]!)).toEqual({
      grant_type: 'authorization_code', code: 'auth-code', redirect_uri: 'https://x.chromiumapp.org/workbench-oauth',
      code_verifier: 'ver-ifier', client_id: 'workbench',
    });
    expect((await storage.read()).items[0]).toMatchObject({ grant: 'authorization_code', refreshToken: 'refresh-1' });
    await expect(client.provider.accessToken(code, signal, { renew: false })).resolves.toMatchObject({ ok: true, token: 'access-1', fresh: false });
  });

  it('masks the code and verifier in an error the provider describes', async () => {
    const { client, signal } = setup({ fetch: async () => json({ error: 'invalid_grant', error_description: 'code auth-code with ver-ifier was used' }, 400) });
    const result = await client.exchangeCode(code, { code: 'auth-code', verifier: 'ver-ifier', redirectUri: 'https://x.test/cb' }, signal);
    expect(result).toEqual({ ok: false, error: { code: 'oauth_token_failed', name: 'invalid_grant' } });
    expect(JSON.stringify(result)).not.toContain('ver-ifier');
  });

  it('forgets a token on request', async () => {
    const { client, storage } = setup();
    await storage.save(record({}, code));
    await client.forget(code);
    expect((await storage.read()).items).toEqual([]);
  });
});

describe('what stops a token call', () => {
  it('does not call an origin the person has not approved, or read the secret for it', async () => {
    const { client, fetchMock, signal } = setup({ approved: false });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'oauth_not_approved' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks the approval for the token origin, not the API origin', async () => {
    const { client, isApproved, signal } = setup();
    await client.provider.accessToken(cc, signal, { renew: false });
    expect(isApproved).toHaveBeenCalledWith(IDP);
  });

  it('refuses a token address that is not https (or localhost), with no call', async () => {
    const { client, fetchMock, signal } = setup();
    await expect(client.provider.accessToken({ ...cc, tokenUrl: 'http://keycloak.corp:8080/token' }, signal, { renew: false }))
      .resolves.toEqual({ ok: false, error: { code: 'invalid_auth' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('names the missing client secret and does not call', async () => {
    const { client, fetchMock, signal } = setup({ secrets: { v: 1, items: [] } });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'missing_secret', name: 'client_secret' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not use a client secret that was set for the API origin instead of the token origin', async () => {
    const { client, fetchMock, signal } = setup({ secrets: { v: 1, items: [
      { userId: 'u1', workspaceId: 'w1', origin: API, name: 'client_secret', value: 'wrong-place', updatedAt: 1 },
    ] } });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toMatchObject({ ok: false, error: { code: 'missing_secret' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not use a client secret of another account or workspace', async () => {
    const { client, signal } = setup({ secrets: { v: 1, items: [
      { userId: 'u2', workspaceId: 'w1', origin: IDP, name: 'client_secret', value: 'theirs', updatedAt: 1 },
      { userId: 'u1', workspaceId: 'w2', origin: IDP, name: 'client_secret', value: 'other', updatedAt: 1 },
    ] } });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toMatchObject({ ok: false, error: { code: 'missing_secret' } });
  });

  it('does not follow a redirect, so credentials never go anywhere else', async () => {
    const { client, fetchMock, signal } = setup({ fetch: async () => new Response(null, { status: 302, headers: { Location: 'https://evil.test/' } }) });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'oauth_token_unreachable' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a network failure as unreachable, and an abort as cancelled', async () => {
    const down = setup({ fetch: async () => { throw new TypeError('Failed to fetch hunter2'); } });
    const result = await down.client.provider.accessToken(cc, down.signal, { renew: false });
    expect(result).toEqual({ ok: false, error: { code: 'oauth_token_unreachable' } });

    const controller = new AbortController();
    const aborted = setup({ fetch: async () => { controller.abort(); throw new DOMException('aborted', 'AbortError'); } });
    await expect(aborted.client.provider.accessToken(cc, controller.signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'cancelled' } });
  });

  it('gives up on a slow token endpoint', async () => {
    const { deps, signal } = setup({
      fetch: (_url, init) => new Promise((_resolve, reject) => { init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); }),
    });
    const client = createOAuthClient({ ...deps, timeoutMs: 20 });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'oauth_token_unreachable' } });
  });

  it('refuses an answer larger than 64 KB', async () => {
    const big = JSON.stringify({ access_token: 'a', token_type: 'Bearer', padding: 'x'.repeat(TOKEN_RESPONSE_MAX_BYTES) });
    const { client, storage, signal } = setup({ fetch: async () => new Response(big, { status: 200 }) });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'oauth_token_unreachable' } });
    expect((await storage.read()).items).toEqual([]);
  });

  it.each([
    ['text that is not JSON', 'nope', 200],
    ['a token that is not a Bearer token', JSON.stringify({ access_token: 'a b', token_type: 'Bearer' }), 200],
    ['a wrong token type', JSON.stringify({ access_token: 'abc', token_type: 'mac' }), 200],
  ])('reports %s as invalid_response and keeps nothing', async (_name, text, status) => {
    const { client, storage, signal } = setup({ fetch: async () => new Response(text, { status }) });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({
      ok: false, error: { code: 'oauth_token_failed', name: 'invalid_response' },
    });
    expect((await storage.read()).items).toEqual([]);
  });

  it('shows the RFC 6749 error name, never the description, the client secret or the body', async () => {
    const { client, signal } = setup({ fetch: async () => json({ error: 'invalid_client', error_description: 'bad secret sekret-value' }, 401) });
    const result = await client.provider.accessToken(cc, signal, { renew: false });
    expect(result).toEqual({ ok: false, error: { code: 'oauth_token_failed', name: 'invalid_client' } });
    expect(JSON.stringify(result)).not.toContain('sekret-value');
  });

  it('reports a failed write as a lookup failure instead of using a token it could not keep', async () => {
    const { deps, signal } = setup();
    const client = createOAuthClient({ ...deps, tokens: { ...deps.tokens, save: async () => { throw new Error('quota'); } } });
    await expect(client.provider.accessToken(cc, signal, { renew: false })).resolves.toEqual({ ok: false, error: { code: 'secret_lookup_failed' } });
  });
});
