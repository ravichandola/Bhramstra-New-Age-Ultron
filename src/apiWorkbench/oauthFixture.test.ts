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
    secrets: createSecretResolver(await secretStorage.read(), scope),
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
