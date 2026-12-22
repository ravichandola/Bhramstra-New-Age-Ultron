// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { settingsKey } from '@bhramastra/api-core';
import { OAUTH_CALLBACK_TYPE, OAUTH_PASSWORD_TYPE, OAUTH_TOKEN_REMOVE_TYPE, createOAuthExternalListener, handleOAuthCallback, handleOAuthPassword, handleTokenRemove, tokenState } from './oauthBridge';
import { settingsFrom } from './oauthProvider';
import type { PendingOAuth } from './oauthPrompt';
import { createTokenStorage, tokenFor } from './oauthTokens';
import { createSecretStorage } from './secretStore';
import { withApproval, type ApprovalStore } from './destinationApprovals';

// WB-EXE-05
const consoleOrigin = 'http://localhost:5174';
const userId = '01c46c0c-20f5-40b9-a7a9-ac121130ef71';
const workspaceId = '0bc18ecb-f7a1-4011-8b22-cf93cc54fdd6';
const sender = { origin: consoleOrigin, frameId: 0 };
const API = 'https://api.test';
const IDP = 'https://auth.test';
const REDIRECT = 'https://abc.chromiumapp.org/workbench-oauth';
const accessToken = 'access-canary-Zq81xK';
const refreshToken = 'refresh-canary-Pw42mN';
const clientSecret = 'client-canary-Tj90vB';
const verifierCanary = 'verifier-canary-Rd55hL';
const codeCanary = 'code-canary-Yu73cE';

const cc = {
  grant: 'client_credentials', tokenUrl: `${IDP}/oauth/token`, authUrl: '', clientId: 'workbench',
  clientSecret: { secret: 'client_secret' }, scopes: 'read', audience: '', clientAuth: 'basic',
} as const;
const code = {
  grant: 'authorization_code', tokenUrl: `${IDP}/oauth/token`, authUrl: `${IDP}/oauth/authorize`, clientId: 'workbench',
  clientSecret: null, scopes: 'openid', audience: '', clientAuth: 'body',
} as const;

function fakeArea() {
  const data: Record<string, unknown> = {};
  return {
    get: async (key: string) => ({ [key]: data[key] }),
    set: async (items: Record<string, unknown>) => { Object.assign(data, items); },
  };
}

function setup(over: { userId?: string | null; enabled?: boolean; open?: 'opened' | 'busy'; pending?: PendingOAuth | null; approved?: string[]; fetch?: typeof fetch; clientSecretSet?: boolean } = {}) {
  const tokens = createTokenStorage(fakeArea() as never);
  const secrets = createSecretStorage(fakeArea() as never);
  let store: ApprovalStore = { v: 1, items: [] };
  for (const origin of over.approved ?? []) store = withApproval(store, userId, origin, 1);
  const access = {
    currentUserId: vi.fn(async () => ('userId' in over ? over.userId ?? null : userId)),
    workspaces: vi.fn(async () => [{ id: workspaceId, name: 'Acme', signInAllowed: true }]),
    workspaceEnabled: vi.fn(async () => over.enabled ?? true),
  };
  const approvals = {
    read: vi.fn(async () => store),
    approve: vi.fn(async (u: string, o: string) => { store = withApproval(store, u, o, 1); }),
  };
  const pending: PendingOAuth | null = 'pending' in over ? over.pending ?? null : {
    id: 'p1', userId, workspaceId, workspaceName: 'Acme', consoleOrigin, apiOrigin: API, settings: code, state: 'good-state',
    verifier: verifierCanary, authorizeUrl: `${IDP}/oauth/authorize?x=1`, redirectUri: REDIRECT, expiresAt: 9e12, windowId: 3,
  };
  const prompt = {
    open: vi.fn(async (_info: unknown) => over.open ?? 'opened'),
    readPending: vi.fn(async (id?: string) => (pending && (id === undefined || id === pending.id) ? pending : null)),
    finish: vi.fn(async (_id: string, _close?: boolean) => undefined),
    windowClosed: vi.fn(),
  };
  const fetchMock = vi.fn<typeof fetch>(over.fetch ?? (async () => new Response(JSON.stringify({ access_token: accessToken, refresh_token: refreshToken, token_type: 'Bearer', expires_in: 3600 }), { status: 200 })));
  const deps = { origin: consoleOrigin, access, tokens, secrets, approvals: approvals as never, prompt: prompt as never, redirectUri: () => REDIRECT, fetch: fetchMock, now: () => 1_000_000, inflight: new Map() };
  return { deps, access, tokens, secrets, approvals, prompt, fetchMock, listener: createOAuthExternalListener(deps), pending };
}
type Ctx = ReturnType<typeof setup>;

const message = (kind: 'STATUS' | 'START' | 'CLEAR', over: object = {}) => ({
  type: `BHRAMASTRA_WORKBENCH_OAUTH_${kind}`, version: 1, userId, workspaceId, origin: API, oauth: cc, ...over,
});

function ask(ctx: Ctx, msg: unknown, ...rest: [from?: object | undefined]) {
  const from = rest.length ? rest[0] : sender;
  return new Promise<{ handled: boolean; reply?: any }>((resolve) => {
    const handled = ctx.listener(msg, from as never, (reply) => resolve({ handled: true, reply }));
    if (!handled) resolve({ handled: false });
  });
}
const scopeOf = (values: object) => ({ userId, workspaceId, origin: API, settingsKey: settingsKey(settingsFrom(values as never)) });
const noLeak = (value: unknown) => {
  const text = JSON.stringify(value);
  for (const secret of [accessToken, refreshToken, clientSecret, verifierCanary, codeCanary]) expect(text).not.toContain(secret);
};

describe('who may ask', () => {
  it.each([
    { sender: { origin: 'http://localhost:5175', frameId: 0 } }, { sender: { origin: consoleOrigin, frameId: 1 } },
    { sender: { origin: consoleOrigin, frameId: 0, id: 'other-extension' } }, { sender: undefined },
  ])('ignores a message from %j', async ({ sender: from }) => {
    const ctx = setup();
    for (const kind of ['STATUS', 'START', 'CLEAR'] as const) expect((await ask(ctx, message(kind), from)).handled).toBe(false);
    expect(ctx.access.currentUserId).not.toHaveBeenCalled();
  });

  it('ignores messages that are not OAuth messages or do not parse', async () => {
    const ctx = setup();
    for (const msg of [null, 'x', {}, { type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS' }, message('STATUS', { userId: 'nope' }), message('START', { token: 'abc' }), message('CLEAR', { oauth: { ...cc, clientSecret: { secret: 'Sk_Pasted' } } })]) {
      expect((await ask(ctx, msg)).handled).toBe(false);
    }
  });

  it.each(['STATUS', 'START', 'CLEAR'] as const)('answers an old bridge version with incompatible (%s)', async (kind) => {
    const { reply } = await ask(setup(), message(kind, { version: 2 }));
    expect(reply.status).toBe('incompatible');
  });

  it.each(['STATUS', 'START', 'CLEAR'] as const)('answers by the access check before anything else (%s)', async (kind) => {
    expect((await ask(setup({ userId: null }), message(kind))).reply.status).toBe('sign_in_required');
    expect((await ask(setup({ userId: 'other-user' }), message(kind))).reply.status).toBe('account_mismatch');
    expect((await ask(setup({ enabled: false }), message(kind))).reply.status).toBe('workspace_unavailable');
    const failing = setup();
    failing.access.currentUserId.mockRejectedValue(new Error('network'));
    expect((await ask(failing, message(kind))).reply.status).toBe('check_failed');
  });

  it.each(['STATUS', 'START'] as const)('refuses settings with an unsafe address (%s)', async (kind) => {
    const ctx = setup();
    const { reply } = await ask(ctx, message(kind, { oauth: { ...cc, tokenUrl: 'http://keycloak.corp:8080/token' } }));
    expect(reply.status).toBe('invalid_settings');
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });
});

describe('token status', () => {
  const store = (over: object) => ({ v: 1, items: [{
    ...scopeOf(cc), tokenOrigin: IDP, grant: 'client_credentials', accessToken, obtainedAt: 1, usableUntil: 2_000_000, ...over,
  }] }) as never;

  it('says none when there is no token, and never carries one', async () => {
    const { reply } = await ask(setup(), message('STATUS'));
    expect(reply).toEqual({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_STATUS_RESULT', version: 1, status: 'ready', token: 'none', expiresAt: null });
  });

  it('says valid with the expiry and scope, expired, or refreshable', async () => {
    const now = 1_000_000;
    expect(tokenState(store({ scope: 'read' }), scopeOf(cc), cc as never, now)).toEqual({ token: 'valid', expiresAt: 2_000_000, scope: 'read' });
    expect(tokenState(store({ usableUntil: null }), scopeOf(cc), cc as never, now)).toEqual({ token: 'valid', expiresAt: null });
    expect(tokenState(store({ usableUntil: 999 }), scopeOf(cc), cc as never, now)).toEqual({ token: 'expired', expiresAt: 999 });
    expect(tokenState(store({ usableUntil: 999, refreshToken }), scopeOf(cc), cc as never, now)).toEqual({ token: 'refreshable', expiresAt: 999 });
  });

  it('reports the token for these settings only, for this account, workspace and API', async () => {
    const ctx = setup();
    await ctx.tokens.save({ ...scopeOf(cc), tokenOrigin: IDP, grant: 'client_credentials', accessToken, obtainedAt: 1, usableUntil: 2_000_000 });
    expect((await ask(ctx, message('STATUS'))).reply.token).toBe('valid');
    expect((await ask(ctx, message('STATUS', { oauth: { ...cc, scopes: 'write' } }))).reply.token).toBe('none');
    expect((await ask(ctx, message('STATUS', { origin: 'https://other.test' }))).reply.token).toBe('none');
    noLeak((await ask(ctx, message('STATUS'))).reply);
  });

  it('gives the redirect address for authorization code only', async () => {
    const ctx = setup();
    expect((await ask(ctx, message('STATUS', { oauth: code }))).reply.redirectUri).toBe(REDIRECT);
    expect((await ask(ctx, message('STATUS'))).reply).not.toHaveProperty('redirectUri');
  });
});

describe('Get token: client credentials', () => {
  it('fetches and keeps the token now, and the reply holds a status only', async () => {
    const ctx = setup({ approved: [IDP] });
    await ctx.secrets.save({ userId, workspaceId, origin: IDP }, 'client_secret', clientSecret);
    const { reply } = await ask(ctx, message('START'));
    expect(reply).toEqual({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_START_RESULT', version: 1, status: 'ready' });
    expect(tokenFor(await ctx.tokens.read(), scopeOf(cc))).toMatchObject({ accessToken, refreshToken });
    noLeak(reply);
  });

  it('asks for a new token even when one is stored', async () => {
    const ctx = setup({ approved: [IDP] });
    await ctx.secrets.save({ userId, workspaceId, origin: IDP }, 'client_secret', clientSecret);
    await ctx.tokens.save({ ...scopeOf(cc), tokenOrigin: IDP, grant: 'client_credentials', accessToken: 'old', obtainedAt: 1, usableUntil: 9e12 });
    await ask(ctx, message('START'));
    expect(ctx.fetchMock).toHaveBeenCalledTimes(1);
    expect(tokenFor(await ctx.tokens.read(), scopeOf(cc))?.accessToken).toBe(accessToken);
  });

  it('names the client secret when it is not set, and does not call', async () => {
    const ctx = setup({ approved: [IDP] });
    expect((await ask(ctx, message('START'))).reply).toMatchObject({ status: 'missing_secret', name: 'client_secret' });
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('says when the token address is not approved yet', async () => {
    const ctx = setup();
    await ctx.secrets.save({ userId, workspaceId, origin: IDP }, 'client_secret', clientSecret);
    expect((await ask(ctx, message('START'))).reply.status).toBe('oauth_not_approved');
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('gives the error name when the endpoint refuses, never its words or any secret', async () => {
    const ctx = setup({ approved: [IDP], fetch: async () => new Response(JSON.stringify({ error: 'invalid_client', error_description: `bad ${clientSecret}` }), { status: 401 }) });
    await ctx.secrets.save({ userId, workspaceId, origin: IDP }, 'client_secret', clientSecret);
    const { reply } = await ask(ctx, message('START'));
    expect(reply).toMatchObject({ status: 'oauth_token_failed', name: 'invalid_client' });
    noLeak(reply);
  });

  it('says unreachable when the call fails', async () => {
    const ctx = setup({ approved: [IDP], fetch: async () => { throw new TypeError('offline'); } });
    await ctx.secrets.save({ userId, workspaceId, origin: IDP }, 'client_secret', clientSecret);
    expect((await ask(ctx, message('START'))).reply.status).toBe('oauth_token_unreachable');
  });
});

describe('Get token: authorization code', () => {
  it('opens the sign-in window with a PKCE challenge and state in the address, and keeps the verifier to itself', async () => {
    const ctx = setup({ open: 'opened' });
    const { reply } = await ask(ctx, message('START', { oauth: code }));
    expect(reply).toEqual({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_START_RESULT', version: 1, status: 'opened' });
    expect(ctx.fetchMock).not.toHaveBeenCalled();
    const info = ctx.prompt.open.mock.calls[0]![0] as PendingOAuth;
    const url = new URL(info.authorizeUrl);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code', client_id: 'workbench', redirect_uri: REDIRECT, state: info.state, code_challenge_method: 'S256', scope: 'openid',
    });
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(info.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(info.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(info).toMatchObject({ userId, workspaceId, workspaceName: 'Acme', consoleOrigin, apiOrigin: API, settings: code, redirectUri: REDIRECT });
    expect(JSON.stringify(reply)).not.toContain(info.verifier);
    expect(JSON.stringify(reply)).not.toContain(info.state);
  });

  it('answers busy when a window is already open', async () => {
    expect((await ask(setup({ open: 'busy' }), message('START', { oauth: code }))).reply.status).toBe('busy');
  });

  it('uses a different state and verifier each time', async () => {
    const ctx = setup();
    await ask(ctx, message('START', { oauth: code }));
    await ask(ctx, message('START', { oauth: code }));
    const [a, b] = ctx.prompt.open.mock.calls.map((call) => call[0] as PendingOAuth);
    expect(a!.state).not.toBe(b!.state);
    expect(a!.verifier).not.toBe(b!.verifier);
  });
});

describe('Clear token', () => {
  it('forgets a token even for settings that are no longer safe, since clearing makes no call', async () => {
    const ctx = setup();
    const odd = { ...cc, tokenUrl: 'http://keycloak.corp:8080/token' } as const;
    await ctx.tokens.save({ ...scopeOf(odd), tokenOrigin: 'http://keycloak.corp:8080', grant: 'client_credentials', accessToken, obtainedAt: 1, usableUntil: 9e12 });
    expect((await ask(ctx, message('CLEAR', { oauth: odd }))).reply.status).toBe('ready');
    expect((await ctx.tokens.read()).items).toEqual([]);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('forgets the token for these settings only', async () => {
    const ctx = setup();
    await ctx.tokens.save({ ...scopeOf(cc), tokenOrigin: IDP, grant: 'client_credentials', accessToken, obtainedAt: 1, usableUntil: 9e12 });
    await ctx.tokens.save({ ...scopeOf(code), tokenOrigin: IDP, grant: 'authorization_code', accessToken: 'other', obtainedAt: 1, usableUntil: 9e12 });
    expect((await ask(ctx, message('CLEAR'))).reply).toEqual({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_CLEAR_RESULT', version: 1, status: 'ready' });
    const left = (await ctx.tokens.read()).items;
    expect(left.map((item) => item.accessToken)).toEqual(['other']);
  });
});

describe('the sign-in callback', () => {
  const runtimeId = 'my-extension-id';
  const prefix = 'chrome-extension://my-extension-id/workbench-approval.html';
  const page = { id: runtimeId, url: `${prefix}#oauth:p1` };
  const callbackUrl = (over: Record<string, string> = {}) => `${REDIRECT}?${new URLSearchParams({ code: codeCanary, state: 'good-state', ...over })}`;
  const msg = (over: object = {}) => ({ type: OAUTH_CALLBACK_TYPE, id: 'p1', redirectUrl: callbackUrl(), ...over });

  function finish(ctx: Ctx, message: unknown, from: object = page) {
    return new Promise<{ handled: boolean; reply?: any }>((resolve) => {
      const handled = handleOAuthCallback(message, from, runtimeId, prefix, ctx.deps, (reply) => resolve({ handled: true, reply }));
      if (!handled) resolve({ handled: false });
    });
  }

  it('exchanges the code, approves the token address, keeps the tokens and ends the window', async () => {
    const ctx = setup();
    const { reply } = await finish(ctx, msg());
    expect(reply).toEqual({ ok: true });
    expect(ctx.approvals.approve).toHaveBeenCalledWith(userId, IDP);
    const form = Object.fromEntries(new URLSearchParams(String(ctx.fetchMock.mock.calls[0]![1]!.body)));
    expect(form).toMatchObject({ grant_type: 'authorization_code', code: codeCanary, code_verifier: verifierCanary, redirect_uri: REDIRECT, client_id: 'workbench' });
    expect(tokenFor(await ctx.tokens.read(), scopeOf(code))).toMatchObject({ accessToken, refreshToken, grant: 'authorization_code' });
    expect(ctx.prompt.finish).toHaveBeenCalledWith('p1', false);
    noLeak(reply);
  });

  it('ignores a message that is not from the extension\'s own page', async () => {
    const ctx = setup();
    for (const from of [{ id: 'other', url: `${prefix}#oauth:p1` }, { id: runtimeId, url: 'https://evil.test/' }, { id: runtimeId }, {}]) {
      expect((await finish(ctx, msg(), from)).handled).toBe(false);
    }
    expect((await finish(ctx, { ...msg(), type: 'something else' })).handled).toBe(false);
    expect((await finish(ctx, { ...msg(), id: 5 })).handled).toBe(false);
    expect((await finish(ctx, null)).handled).toBe(false);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('says expired when there is no pending entry for the id', async () => {
    const ctx = setup({ pending: null });
    expect((await finish(ctx, msg())).reply).toEqual({ ok: false, code: 'expired' });
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a different state, a different address and a missing code, without exchanging', async () => {
    for (const [url, code] of [
      [callbackUrl({ state: 'other' }), 'state_mismatch'],
      ['https://evil.test/workbench-oauth?code=a&state=good-state', 'redirect_mismatch'],
      [`${REDIRECT}-evil?code=a&state=good-state`, 'redirect_mismatch'],
      [`${REDIRECT}?state=good-state`, 'missing_code'],
    ] as const) {
      const ctx = setup();
      expect((await finish(ctx, msg({ redirectUrl: url }))).reply).toEqual({ ok: false, code });
      expect(ctx.fetchMock).not.toHaveBeenCalled();
      expect(ctx.approvals.approve).not.toHaveBeenCalled();
      expect(ctx.prompt.finish).toHaveBeenCalled();
    }
  });

  it('refuses a missing or huge redirect address', async () => {
    expect((await finish(setup(), msg({ redirectUrl: 5 }))).reply).toEqual({ ok: false, code: 'redirect_mismatch' });
    expect((await finish(setup(), msg({ redirectUrl: `${REDIRECT}?x=${'a'.repeat(5000)}` }))).reply).toEqual({ ok: false, code: 'redirect_mismatch' });
  });

  it('reports a cancelled sign-in and a provider error', async () => {
    expect((await finish(setup(), msg({ redirectUrl: `${REDIRECT}?error=access_denied&state=good-state` }))).reply).toEqual({ ok: false, code: 'cancelled' });
    expect((await finish(setup(), msg({ redirectUrl: `${REDIRECT}?error=server_error&state=good-state` }))).reply).toEqual({ ok: false, code: 'provider_error' });
  });

  it('checks the account again, because the window may have been open a while', async () => {
    const ctx = setup({ userId: 'someone-else' });
    expect((await finish(ctx, msg())).reply).toEqual({ ok: false, code: 'account_mismatch' });
    expect(ctx.fetchMock).not.toHaveBeenCalled();
    expect(ctx.approvals.approve).not.toHaveBeenCalled();
  });

  it('gives the error name when the exchange is refused, never its words or the code or verifier', async () => {
    const ctx = setup({ fetch: async () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: `code ${codeCanary} verifier ${verifierCanary}` }), { status: 400 }) });
    const { reply } = await finish(ctx, msg());
    expect(reply).toEqual({ ok: false, code: 'oauth_token_failed', name: 'invalid_grant' });
    noLeak(reply);
    expect(ctx.prompt.finish).toHaveBeenCalledWith('p1', false);
  });

  it('reports a network failure, and still ends the sign-in', async () => {
    const ctx = setup({ fetch: async () => { throw new TypeError('offline'); } });
    expect((await finish(ctx, msg())).reply).toEqual({ ok: false, code: 'oauth_token_unreachable' });
    expect(ctx.prompt.finish).toHaveBeenCalled();
  });

  it('refuses settings that are not safe, even from a stored entry', async () => {
    const ctx = setup({ pending: { id: 'p1', userId, workspaceId, workspaceName: 'Acme', consoleOrigin, apiOrigin: API, settings: { ...code, tokenUrl: 'http://keycloak.corp/token' }, state: 'good-state', verifier: verifierCanary, authorizeUrl: `${IDP}/a`, redirectUri: REDIRECT, expiresAt: 9e12 } });
    expect((await finish(ctx, msg())).reply).toEqual({ ok: false, code: 'invalid_settings' });
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('answers check_failed when something unexpected breaks', async () => {
    const ctx = setup();
    ctx.prompt.readPending.mockRejectedValue(new Error('storage'));
    expect((await finish(ctx, msg())).reply).toEqual({ ok: false, code: 'check_failed' });
  });
});

describe('removing a token from the extension list', () => {
  const runtimeId = 'my-extension-id';
  const prefix = 'chrome-extension://my-extension-id/workbench-approval.html';
  const scope = { workspaceId: 'w1', origin: 'https://api.test', settingsKey: 'k1' };
  const message = { type: OAUTH_TOKEN_REMOVE_TYPE, ...scope };
  const run = (msg: unknown, sender: object, userId: string | null = 'u1') => {
    const remove = vi.fn(async () => {});
    let outcome: boolean | undefined;
    const handled = handleTokenRemove(msg, sender, runtimeId, prefix, { currentUserId: async () => userId, remove }, (ok) => { outcome = ok; });
    return { handled, remove, outcome: () => outcome };
  };

  it('removes the token of the signed-in account, never one chosen by the page', async () => {
    const r = run({ ...message, userId: 'someone-else' }, { id: runtimeId, url: prefix });
    expect(r.handled).toBe(true);
    await vi.waitFor(() => expect(r.outcome()).toBe(true));
    expect(r.remove).toHaveBeenCalledWith({ userId: 'u1', ...scope });
  });

  it('ignores other senders and malformed messages, and fails when nobody is signed in', async () => {
    expect(run(message, { id: 'other', url: prefix }).handled).toBe(false);
    expect(run(message, { id: runtimeId, url: 'https://evil.test/' }).handled).toBe(false);
    expect(run({ ...message, settingsKey: 5 }, { id: runtimeId, url: prefix }).handled).toBe(false);
    expect(run({ type: 'other' }, { id: runtimeId, url: prefix }).handled).toBe(false);
    const r = run(message, { id: runtimeId, url: prefix }, null);
    await vi.waitFor(() => expect(r.outcome()).toBe(false));
    expect(r.remove).not.toHaveBeenCalled();
  });
});

describe('password grant', () => {
  const pw = { ...cc, grant: 'password', clientSecret: null, clientAuth: 'body' } as const;
  const passwordCanary = 'password-canary-Hg27kQ';
  const userCanary = 'user-canary-ana@x.test';
  const runtimeId = 'my-extension-id';
  const prefix = 'chrome-extension://my-extension-id/workbench-approval.html';
  const page = { id: runtimeId, url: `${prefix}#oauth:p1` };
  const pendingPassword: PendingOAuth = {
    id: 'p1', userId, workspaceId, workspaceName: 'Acme', consoleOrigin, apiOrigin: API, settings: pw, state: '', verifier: '',
    authorizeUrl: '', redirectUri: '', expiresAt: 9e12, windowId: 3,
  };
  const msg = (over: object = {}) => ({ type: OAUTH_PASSWORD_TYPE, id: 'p1', username: userCanary, password: passwordCanary, ...over });
  const leak = (value: unknown) => {
    const text = JSON.stringify(value);
    expect(text).not.toContain(passwordCanary);
    expect(text).not.toContain(userCanary);
  };
  function finish(ctx: Ctx, message: unknown, from: object = page) {
    return new Promise<{ handled: boolean; reply?: any }>((resolve) => {
      const handled = handleOAuthPassword(message, from, runtimeId, prefix, ctx.deps, (reply) => resolve({ handled: true, reply }));
      if (!handled) resolve({ handled: false });
    });
  }

  it('Get token opens the window without a state, verifier or address, and makes no token call', async () => {
    const ctx = setup({ open: 'opened' });
    const { reply } = await ask(ctx, message('START', { oauth: pw }));
    expect(reply).toEqual({ type: 'BHRAMASTRA_WORKBENCH_OAUTH_START_RESULT', version: 1, status: 'opened' });
    expect(ctx.fetchMock).not.toHaveBeenCalled();
    expect(ctx.prompt.open.mock.calls[0]![0]).toMatchObject({ settings: pw, state: '', verifier: '', authorizeUrl: '', redirectUri: '' });
  });

  it('status gives no redirect address for this grant', async () => {
    expect((await ask(setup(), message('STATUS', { oauth: pw }))).reply).not.toHaveProperty('redirectUri');
  });

  it('exchanges the user name and password, approves the token address, keeps only the tokens and ends the window', async () => {
    const ctx = setup({ pending: pendingPassword });
    const { reply } = await finish(ctx, msg());
    expect(reply).toEqual({ ok: true });
    expect(ctx.approvals.approve).toHaveBeenCalledWith(userId, IDP);
    expect(Object.fromEntries(new URLSearchParams(String(ctx.fetchMock.mock.calls[0]![1]!.body)))).toMatchObject({
      grant_type: 'password', username: userCanary, password: passwordCanary, client_id: 'workbench',
    });
    const stored = tokenFor(await ctx.tokens.read(), scopeOf(pw));
    expect(stored).toMatchObject({ accessToken, refreshToken, grant: 'password' });
    leak(await ctx.tokens.read());
    expect(ctx.prompt.finish).toHaveBeenCalledWith('p1', false);
    leak(reply);
    leak(ctx.prompt.open.mock.calls);
  });

  it('ignores a message that is not from the extension\'s own page, or is not shaped right', async () => {
    const ctx = setup({ pending: pendingPassword });
    for (const from of [{ id: 'other', url: `${prefix}#oauth:p1` }, { id: runtimeId, url: 'https://evil.test/' }, {}]) {
      expect((await finish(ctx, msg(), from)).handled).toBe(false);
    }
    expect((await finish(ctx, { ...msg(), type: 'x' })).handled).toBe(false);
    expect((await finish(ctx, msg({ id: 5 }))).handled).toBe(false);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a missing or huge user name or password without a call, and keeps the window', async () => {
    for (const over of [{ username: '' }, { password: '' }, { username: 5 }, { password: null }, { username: 'a'.repeat(257) }, { password: 'a'.repeat(1025) }]) {
      const ctx = setup({ pending: pendingPassword });
      expect((await finish(ctx, msg(over))).reply).toEqual({ ok: false, code: 'check_failed' });
      expect(ctx.fetchMock).not.toHaveBeenCalled();
      expect(ctx.prompt.finish).not.toHaveBeenCalled();
    }
  });

  it('says expired when there is no pending entry, and refuses an entry of another grant', async () => {
    const none = setup({ pending: null });
    expect((await finish(none, msg())).reply).toEqual({ ok: false, code: 'expired' });
    const other = setup();
    expect((await finish(other, msg())).reply).toEqual({ ok: false, code: 'check_failed' });
    expect(none.fetchMock).not.toHaveBeenCalled();
    expect(other.fetchMock).not.toHaveBeenCalled();
  });

  it('checks the account again before sending the password anywhere', async () => {
    const ctx = setup({ pending: pendingPassword, userId: 'someone-else' });
    expect((await finish(ctx, msg())).reply).toEqual({ ok: false, code: 'account_mismatch' });
    expect(ctx.fetchMock).not.toHaveBeenCalled();
    expect(ctx.approvals.approve).not.toHaveBeenCalled();
  });

  it('gives only the error name for a refused password, never the provider words, and lets the person try again', async () => {
    const ctx = setup({
      pending: pendingPassword,
      fetch: async () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: `bad ${passwordCanary} for ${userCanary}` }), { status: 400 }),
    });
    const { reply } = await finish(ctx, msg());
    expect(reply).toEqual({ ok: false, code: 'oauth_token_failed', name: 'invalid_grant' });
    leak(reply);
    expect((await ctx.tokens.read()).items).toEqual([]);
    expect(ctx.prompt.finish).not.toHaveBeenCalled();
  });

  it('says unreachable when the call fails, and logs nothing with the password', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ctx = setup({ pending: pendingPassword, fetch: async () => { throw new TypeError(`offline ${passwordCanary}`); } });
    const { reply } = await finish(ctx, msg());
    expect(reply).toEqual({ ok: false, code: 'oauth_token_unreachable' });
    leak(reply);
    leak(log.mock.calls);
    log.mockRestore();
  });
});
