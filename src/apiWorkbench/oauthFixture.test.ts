// @vitest-environment node
import type { ExecutionEvent, RequestDefinition } from '@bhramastra/api-contracts';
import { FIXTURE_OAUTH, startWorkbenchFixtureServer, type WorkbenchFixtureServer } from '@bhramastra/api-testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBrowserWorkbenchRunner } from './browserRunner.ts';
import { createOAuthClient } from './oauthProvider';
import { createTokenStorage, OAUTH_TOKENS_KEY } from './oauthTokens';
import { createSecretResolver, createSecretStorage, SECRETS_KEY, type SecretScope } from './secretStore';

// WB-EXE-05: the real token endpoint and the real transport, over HTTP on loopback, with nothing mocked but storage.
let fixture: WorkbenchFixtureServer;
beforeAll(async () => { fixture = await startWorkbenchFixtureServer(); });
afterAll(async () => { await fixture.close(); });

const timeouts = { connectMs: 1_000, headersMs: 2_000, totalMs: 3_000 };

function memory(key: string) {
  let value: unknown;
  return {
    get: async () => (value === undefined ? {} : { [key]: value }),
    set: async (items: Record<string, unknown>) => { value = items[key]; },
  };
}

async function setup(clientSecret: string) {
  const user = { userId: 'u1', workspaceId: 'w1' };
  const apiOrigin = fixture.origin;
  const secretStorage = createSecretStorage(memory(SECRETS_KEY));
  const scope: SecretScope = { ...user, origin: fixture.origin };
  await secretStorage.save(scope, 'client_secret', clientSecret);
  const tokens = createTokenStorage(memory(OAUTH_TOKENS_KEY));
  const client = createOAuthClient({
    tokens, secrets: secretStorage, isApproved: async (origin) => origin === fixture.origin, scope: { ...user, apiOrigin },
  });
  const runner = createBrowserWorkbenchRunner({
    approvedOrigins: [fixture.origin],
    secrets: createSecretResolver(secretStorage, scope),
    tokens: client.provider,
  });
  return { runner, tokens };
}

const request = (): RequestDefinition => ({
  id: 'protected', revision: 1, method: 'GET', url: `${fixture.origin}/oauth/protected`, query: [], headers: [],
  auth: {
    type: 'oauth2',
    values: {
      grant: 'client_credentials', tokenUrl: `${fixture.origin}/oauth/token`, authUrl: '', clientId: FIXTURE_OAUTH.clientId,
      clientSecret: { secret: 'client_secret' }, scopes: 'read', audience: '', clientAuth: 'basic',
    },
  },
  body: { kind: 'none' },
  settings: { followRedirects: false, maxRedirects: 0, timeouts },
});

function send(runner: Awaited<ReturnType<typeof setup>>['runner']) {
  const events: ExecutionEvent[] = [];
  return runner
    .execute({ executionId: crypto.randomUUID(), definition: request() }, { emit: (event) => { events.push(event); } }, new AbortController().signal)
    .then((result) => ({ result, events }));
}

describe('OAuth 2.0 against the loopback fixture', () => {
  it('gets a token, sends the request with it, and reuses the token for the next one', async () => {
    const before = fixture.issued.length;
    const { runner, tokens } = await setup(FIXTURE_OAUTH.clientSecret);
    const first = await send(runner);
    expect(first.result).toMatchObject({ outcome: 'response', status: 200 });
    await send(runner);
    expect(fixture.issued.length - before).toBe(1);
    expect(JSON.stringify(first.events)).not.toContain('fixture-access-');
    expect((await tokens.read()).items).toHaveLength(1);
  });

  it('renews a token the provider revoked and sends again once, saying so', async () => {
    const { runner } = await setup(FIXTURE_OAUTH.clientSecret);
    await send(runner);
    const before = fixture.issued.length;
    fixture.revokeTokens();
    const { result, events } = await send(runner);
    expect(result).toMatchObject({ outcome: 'response', status: 200 });
    expect(fixture.issued.length - before).toBe(1);
    expect(events.some((e) => e.type === 'warning' && e.data.code === 'token_renewed')).toBe(true);
  });

  it('stops with the provider error name, and never sends the request, when the client secret is wrong', async () => {
    const { runner } = await setup('not-the-secret');
    const { result } = await send(runner);
    expect(result).toEqual({ outcome: 'config_error', code: 'oauth_token_failed', name: 'invalid_client' });
  });
});

describe('OAuth 2.0 password grant against the loopback fixture', () => {
  const USER = { username: FIXTURE_OAUTH.username, password: FIXTURE_OAUTH.password };
  const passwordRequest = (): RequestDefinition => {
    const base = request();
    return {
      ...base,
      auth: { type: 'oauth2', values: { ...(base.auth as { values: Record<string, unknown> }).values, grant: 'password' } },
    } as RequestDefinition;
  };
  const values = () => {
    const { auth } = passwordRequest();
    if (auth.type !== 'oauth2') throw new Error('not oauth2');
    return auth.values;
  };

  async function passwordSetup() {
    const stores: Record<string, unknown> = {};
    const store = (key: string) => ({
      get: async () => (stores[key] === undefined ? {} : { [key]: stores[key] }),
      set: async (items: Record<string, unknown>) => { stores[key] = items[key]; },
    });
    const secretStorage = createSecretStorage(store(SECRETS_KEY));
    await secretStorage.save({ userId: 'u1', workspaceId: 'w1', origin: fixture.origin }, 'client_secret', FIXTURE_OAUTH.clientSecret);
    const tokens = createTokenStorage(store(OAUTH_TOKENS_KEY));
    const client = createOAuthClient({
      tokens, secrets: secretStorage, isApproved: async (origin) => origin === fixture.origin,
      scope: { userId: 'u1', workspaceId: 'w1', apiOrigin: fixture.origin },
    });
    const runner = createBrowserWorkbenchRunner({
      approvedOrigins: [fixture.origin],
      secrets: createSecretResolver(secretStorage, { userId: 'u1', workspaceId: 'w1', origin: fixture.origin }),
      tokens: client.provider,
    });
    return { client, runner, tokens, stores };
  }

  const sendPassword = (runner: Awaited<ReturnType<typeof passwordSetup>>['runner']) => {
    const events: ExecutionEvent[] = [];
    return runner
      .execute({ executionId: crypto.randomUUID(), definition: passwordRequest() }, { emit: (event) => { events.push(event); } }, new AbortController().signal)
      .then((result) => ({ result, events }));
  };

  it('trades the user name and password for tokens, sends with them, and keeps neither value', async () => {
    const { client, runner, stores } = await passwordSetup();
    const before = fixture.issued.length;
    const got = await client.exchangePassword(values(), USER, new AbortController().signal);
    expect(got).toMatchObject({ ok: true, fresh: true });
    expect(fixture.issued.slice(before).map((i) => i.grant)).toEqual(['password']);
    const { result, events } = await sendPassword(runner);
    expect(result).toMatchObject({ outcome: 'response', status: 200 });
    expect(fixture.issued.length - before).toBe(1);
    // Canary: the password and the user name are in no storage, event or result.
    for (const text of [JSON.stringify(stores), JSON.stringify(events), JSON.stringify(result), JSON.stringify(got)]) {
      expect(text).not.toContain(FIXTURE_OAUTH.password);
      expect(text).not.toContain(FIXTURE_OAUTH.username);
    }
    expect(JSON.stringify(stores)).toContain('fixture-refresh-');
  });

  it('renews with the refresh token when the access token is revoked, with no password', async () => {
    const { client, runner } = await passwordSetup();
    await client.exchangePassword(values(), USER, new AbortController().signal);
    fixture.revokeTokens();
    const before = fixture.issued.length;
    const { result } = await sendPassword(runner);
    expect(result).toMatchObject({ outcome: 'response', status: 200 });
    expect(fixture.issued.slice(before).map((i) => i.grant)).toEqual(['refresh_token']);
  });

  it('asks for a new sign-in when there is no token, and never asks for the password itself', async () => {
    const { runner } = await passwordSetup();
    const before = fixture.issued.length;
    const { result } = await sendPassword(runner);
    expect(result).toMatchObject({ outcome: 'config_error', code: 'oauth_token_required' });
    expect(fixture.issued.length).toBe(before);
  });

  it('names the provider error for a wrong password and echoes none of it', async () => {
    const { client, stores } = await passwordSetup();
    const wrong = { username: FIXTURE_OAUTH.username, password: 'wrong-password-canary' };
    const got = await client.exchangePassword(values(), wrong, new AbortController().signal);
    expect(got).toEqual({ ok: false, error: { code: 'oauth_token_failed', name: 'invalid_grant' } });
    expect(JSON.stringify(got) + JSON.stringify(stores)).not.toContain('wrong-password-canary');
  });

  it('refuses to use the password call for another grant', async () => {
    const { client } = await passwordSetup();
    const other = { ...values(), grant: 'client_credentials' as const };
    expect(await client.exchangePassword(other, USER, new AbortController().signal)).toEqual({ ok: false, error: { code: 'invalid_auth' } });
  });
});
