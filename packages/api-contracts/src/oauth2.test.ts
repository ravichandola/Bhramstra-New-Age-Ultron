import { describe, expect, it } from 'vitest';
import { executionEventSchema } from './execution.ts';
import { requestDefinitionSchema } from './request.ts';
import { bridgeAuthSchema, bridgeDefinitionSchema } from './workbenchBridge.ts';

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
    expect(bridgeAuthSchema.safeParse(withValues(clientCredentials, { grant: 'password' })).success).toBe(false);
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
