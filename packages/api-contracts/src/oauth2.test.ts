import { describe, expect, it } from 'vitest';
import { executionEventSchema } from './execution.ts';
import { requestDefinitionSchema } from './request.ts';
import {
  bridgeAuthSchema, bridgeDefinitionSchema, workbenchOAuthClearRequestSchema, workbenchOAuthClearResponseSchema,
  workbenchOAuthStartRequestSchema, workbenchOAuthStartResponseSchema, workbenchOAuthStatusRequestSchema, workbenchOAuthStatusResponseSchema,
} from './workbenchBridge.ts';

// WB-EXE-05
const clientCredentials = {
  type: 'oauth2',
  values: {
    grant: 'client_credentials',
    tokenUrl: 'https://auth.example.test/oauth/token',
    authUrl: '',
    clientId: '{{client_id}}',
    clientSecret: { secret: 'client_secret' },
    scopes: 'read write',
    audience: '',
    clientAuth: 'basic',
  },
} as const;

const authorizationCode = {
  type: 'oauth2',
  values: {
    grant: 'authorization_code',
    tokenUrl: 'https://auth.example.test/oauth/token',
    authUrl: 'https://auth.example.test/oauth/authorize',
    clientId: 'workbench',
    clientSecret: null,
    scopes: '',
    audience: 'https://api.example.test',
    clientAuth: 'body',
  },
} as const;

const withValues = (base: typeof clientCredentials | typeof authorizationCode, values: Record<string, unknown>) =>
  ({ ...base, values: { ...base.values, ...values } });

describe('OAuth 2.0 request settings', () => {
  it('accepts client credentials and authorization code over the bridge', () => {
    expect(bridgeAuthSchema.safeParse(clientCredentials).success).toBe(true);
    expect(bridgeAuthSchema.safeParse(authorizationCode).success).toBe(true);
  });

  it('accepts the same settings in a request definition', () => {
    const definition = {
      id: 'r1', revision: 1, method: 'GET', url: 'https://api.example.test/items', query: [], headers: [],
      auth: clientCredentials, body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 1000, totalMs: 1000 } },
    };
    expect(requestDefinitionSchema.safeParse(definition).success).toBe(true);
  });

  it('requires an authorization URL for authorization code', () => {
    expect(bridgeAuthSchema.safeParse(withValues(authorizationCode, { authUrl: '' })).success).toBe(false);
  });

  it('requires a client secret name for client credentials but allows a public PKCE client', () => {
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { clientSecret: null })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(authorizationCode).success).toBe(true);
  });

  it('refuses a client secret that is not a name, so a pasted secret is not saved', () => {
    for (const secret of ['s3cr3t-VALUE-pasted-by-mistake', 'Client_Secret', 'a'.repeat(41), '']) {
      expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { clientSecret: { secret } })).success).toBe(false);
    }
  });

  it('refuses extra keys, unknown grants and unknown client authentication', () => {
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { accessToken: 'abc' })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { grant: 'implicit' })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { clientAuth: 'jwt' })).success).toBe(false);
  });

  it('checks scopes against the RFC 6749 characters and the length limits', () => {
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { scopes: 'a  b' })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { scopes: 'a"b' })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { scopes: ' a' })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { scopes: 'x'.repeat(1025) })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { tokenUrl: `https://a.test/${'x'.repeat(2048)}` })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { tokenUrl: '' })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { clientId: '' })).success).toBe(false);
  });

  it('keeps OAuth settings in a saved request definition', () => {
    const definition = {
      method: 'GET', url: '{{baseUrl}}/items', query: [], headers: [], auth: authorizationCode, body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 1000, totalMs: 1000 } },
    };
    expect(bridgeDefinitionSchema.omit({ id: true, revision: true }).safeParse(definition).success).toBe(true);
  });
});

describe('token_renewed warning', () => {
  it('is an execution event with no data of its own', () => {
    const event = { executionId: 'e1', seq: 2, type: 'warning', data: { code: 'token_renewed' } };
    expect(executionEventSchema.safeParse(event).success).toBe(true);
    expect(executionEventSchema.safeParse({ ...event, data: { code: 'token_renewed', token: 'x' } }).success).toBe(false);
    expect(executionEventSchema.safeParse({ ...event, data: { code: 'missing_variable', name: 'x' } }).success).toBe(true);
  });
});

describe('OAuth 2.0 bridge messages', () => {
  const ids = { userId: '01c46c0c-20f5-40b9-a7a9-ac121130ef71', workspaceId: '0bc18ecb-f7a1-4011-8b22-cf93cc54fdd6' };
  const request = (type: string, over: Record<string, unknown> = {}) => ({
    type, version: 1, ...ids, origin: 'https://api.example.test', oauth: authorizationCode.values, ...over,
  });
  const requests = [
    ['status', workbenchOAuthStatusRequestSchema, 'BHRAMASTRA_WORKBENCH_OAUTH_STATUS'],
    ['start', workbenchOAuthStartRequestSchema, 'BHRAMASTRA_WORKBENCH_OAUTH_START'],
    ['clear', workbenchOAuthClearRequestSchema, 'BHRAMASTRA_WORKBENCH_OAUTH_CLEAR'],
  ] as const;

  it.each(requests)('accepts a %s request with the settings and a client secret name', (_name, schema, type) => {
    expect(schema.safeParse(request(type)).success).toBe(true);
    expect(schema.safeParse(request(type, { oauth: clientCredentials.values })).success).toBe(true);
  });

  it.each(requests)('refuses a %s request with a bad origin, a bad id, extra keys or a value where a name belongs', (_name, schema, type) => {
    expect(schema.safeParse(request(type, { origin: 'https://api.example.test/path' })).success).toBe(false);
    expect(schema.safeParse(request(type, { origin: 'javascript:alert(1)' })).success).toBe(false);
    expect(schema.safeParse(request(type, { userId: 'not-a-uuid' })).success).toBe(false);
    expect(schema.safeParse(request(type, { token: 'abc' })).success).toBe(false);
    expect(schema.safeParse(request(type, { oauth: { ...clientCredentials.values, clientSecret: { secret: 'Sk_Live_Pasted' } } })).success).toBe(false);
    expect(schema.safeParse(request(type, { oauth: { ...clientCredentials.values, accessToken: 'abc' } })).success).toBe(false);
  });

  it('reads status replies, and refuses one that carries a token', () => {
    const reply = { type: 'BHRAMASTRA_WORKBENCH_OAUTH_STATUS_RESULT', version: 1, status: 'ready', token: 'valid', expiresAt: 1_700_000_000_000, scope: 'read', redirectUri: 'https://abc.chromiumapp.org/workbench-oauth' };
    expect(workbenchOAuthStatusResponseSchema.safeParse(reply).success).toBe(true);
    expect(workbenchOAuthStatusResponseSchema.safeParse({ ...reply, token: 'none', expiresAt: null, scope: undefined }).success).toBe(true);
    expect(workbenchOAuthStatusResponseSchema.safeParse({ ...reply, accessToken: 'abc' }).success).toBe(false);
    expect(workbenchOAuthStatusResponseSchema.safeParse({ ...reply, token: 'abc.def' }).success).toBe(false);
    expect(workbenchOAuthStatusResponseSchema.safeParse({ ...reply, status: 'invalid_settings' }).success).toBe(true);
  });

  it('reads start replies with a status, a secret name or an error name only', () => {
    const base = { type: 'BHRAMASTRA_WORKBENCH_OAUTH_START_RESULT', version: 1 };
    for (const status of ['ready', 'opened', 'busy', 'sign_in_required', 'invalid_settings', 'oauth_not_approved', 'oauth_token_unreachable']) {
      expect(workbenchOAuthStartResponseSchema.safeParse({ ...base, status }).success).toBe(true);
    }
    expect(workbenchOAuthStartResponseSchema.safeParse({ ...base, status: 'missing_secret', name: 'client_secret' }).success).toBe(true);
    expect(workbenchOAuthStartResponseSchema.safeParse({ ...base, status: 'oauth_token_failed', name: 'invalid_grant' }).success).toBe(true);
    expect(workbenchOAuthStartResponseSchema.safeParse({ ...base, status: 'oauth_token_failed', name: 'Bad Description With Spaces' }).success).toBe(false);
    expect(workbenchOAuthStartResponseSchema.safeParse({ ...base, status: 'opened', token: 'abc' }).success).toBe(false);
    expect(workbenchOAuthStartResponseSchema.safeParse({ ...base, status: 'nope' }).success).toBe(false);
  });

  it('reads clear replies', () => {
    const base = { type: 'BHRAMASTRA_WORKBENCH_OAUTH_CLEAR_RESULT', version: 1 };
    expect(workbenchOAuthClearResponseSchema.safeParse({ ...base, status: 'ready' }).success).toBe(true);
    expect(workbenchOAuthClearResponseSchema.safeParse({ ...base, status: 'ready', extra: 1 }).success).toBe(false);
  });
});

describe('OAuth 2.0 password grant', () => {
  const pw = (values: Record<string, unknown> = {}) =>
    ({ ...clientCredentials, values: { ...clientCredentials.values, grant: 'password', clientSecret: null, ...values } });

  it('accepts the grant with or without a client secret name, and holds no user name or password', () => {
    expect(bridgeAuthSchema.safeParse(pw()).success).toBe(true);
    expect(bridgeAuthSchema.safeParse(pw({ clientSecret: { secret: 'client_secret' } })).success).toBe(true);
    expect(bridgeAuthSchema.safeParse(pw({ username: 'ana' })).success).toBe(false);
    expect(bridgeAuthSchema.safeParse(pw({ password: 'pw' })).success).toBe(false);
  });

  it('does not ask for an authorization URL, and still checks a client secret that is given', () => {
    expect(bridgeAuthSchema.safeParse(pw({ authUrl: '' })).success).toBe(true);
    expect(bridgeAuthSchema.safeParse(pw({ clientSecret: { secret: 'Not A Name' } })).success).toBe(false);
  });
});
