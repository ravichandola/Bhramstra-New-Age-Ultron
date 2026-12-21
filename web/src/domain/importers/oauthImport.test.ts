import { describe, expect, it } from 'vitest';
import { parseOpenApiImport, parsePostmanImport } from './index';

// WB-EXE-05
const spec = (scheme: string, security = '[{ "s": ["read"] }]') => JSON.stringify({
  openapi: '3.0.3', info: { title: 'T', version: '1' }, servers: [{ url: 'https://api.test' }],
  components: { securitySchemes: { s: JSON.parse(scheme) } },
  paths: { '/x': { get: { security: JSON.parse(security), responses: { 200: { description: 'ok' } } } } },
});

function authOf(text: string) {
  const result = parseOpenApiImport(text);
  if (!result.ok) throw new Error('import failed');
  return { auth: result.plan.items[0]!.content.definition.auth, plan: result.plan, item: result.plan.items[0]! };
}

describe('OpenAPI OAuth 2.0 import', () => {
  it('imports client credentials with the token URL, the required scopes, a client_id variable and a secret name', () => {
    const { auth, plan, item } = authOf(spec('{"type":"oauth2","flows":{"clientCredentials":{"tokenUrl":"https://auth.test/token","scopes":{"read":"r","write":"w"}}}}'));
    expect(auth).toEqual({
      type: 'oauth2',
      values: {
        grant: 'client_credentials', tokenUrl: 'https://auth.test/token', authUrl: '', clientId: '{{client_id}}', scopes: 'read',
        audience: '', clientAuth: 'basic', clientSecret: { secret: 's_client_secret' },
      },
    });
    expect(item.content.variables).toEqual(expect.arrayContaining([{ key: 'client_id', value: '' }]));
    expect(plan.missingSecrets).toEqual(['s_client_secret']);
    expect(item.status).toBe('warning');
  });

  it('imports authorization code with both addresses', () => {
    const { auth } = authOf(spec('{"type":"oauth2","flows":{"authorizationCode":{"authorizationUrl":"https://auth.test/authorize","tokenUrl":"https://auth.test/token","scopes":{}}}}', '[{ "s": [] }]'));
    expect(auth).toMatchObject({ type: 'oauth2', values: { grant: 'authorization_code', authUrl: 'https://auth.test/authorize', scopes: '' } });
  });

  it('reads Swagger 2 application and accessCode flows', () => {
    const swagger = (flow: object) => JSON.stringify({
      swagger: '2.0', info: { title: 'T', version: '1' }, host: 'api.test', schemes: ['https'],
      securityDefinitions: { s: { type: 'oauth2', ...flow } },
      paths: { '/x': { get: { security: [{ s: [] }], responses: { 200: { description: 'ok' } } } } },
    });
    expect(authOf(swagger({ flow: 'application', tokenUrl: 'https://auth.test/token', scopes: {} })).auth).toMatchObject({ values: { grant: 'client_credentials' } });
    expect(authOf(swagger({ flow: 'accessCode', authorizationUrl: 'https://auth.test/a', tokenUrl: 'https://auth.test/t', scopes: {} })).auth)
      .toMatchObject({ values: { grant: 'authorization_code', authUrl: 'https://auth.test/a' } });
  });

  it('falls back to a Bearer secret for flows it does not run, relative or plain http token URLs', () => {
    for (const scheme of [
      '{"type":"oauth2","flows":{"implicit":{"authorizationUrl":"https://auth.test/a","scopes":{}}}}',
      '{"type":"oauth2","flows":{"clientCredentials":{"tokenUrl":"/token","scopes":{}}}}',
      '{"type":"oauth2","flows":{"clientCredentials":{"tokenUrl":"http://auth.test/token","scopes":{}}}}',
      '{"type":"oauth2","flows":{"password":{"tokenUrl":"https://auth.test/token","scopes":{}}}}',
    ]) {
      expect(authOf(spec(scheme, '[{ "s": [] }]')).auth).toMatchObject({ type: 'bearer' });
    }
  });

  it('drops scope names the protocol does not allow', () => {
    const { auth } = authOf(spec('{"type":"oauth2","flows":{"clientCredentials":{"tokenUrl":"https://auth.test/token","scopes":{}}}}', '[{ "s": ["ok", "bad scope\\"x"] }]'));
    expect(auth).toMatchObject({ values: { scopes: 'ok' } });
  });
});

describe('Postman OAuth 2.0 import', () => {
  const collection = (oauth2: object[]) => JSON.stringify({
    info: { name: 'C', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: [{ name: 'r', request: { method: 'GET', url: 'https://api.test/x', auth: { type: 'oauth2', oauth2 } } }],
  });
  const row = (key: string, value: string) => ({ key, value, type: 'string' });
  const run = (rows: object[]) => {
    const result = parsePostmanImport(collection(rows));
    if (!result.ok) throw new Error('import failed');
    return result.plan.items[0]!;
  };

  it('imports client credentials without the client secret value', () => {
    const item = run([row('grant_type', 'client_credentials'), row('accessTokenUrl', 'https://auth.test/token'), row('clientId', 'my-client'),
      row('clientSecret', 'sekrit-value'), row('scope', 'a b'), row('client_authentication', 'body')]);
    expect(item.content.definition.auth).toEqual({
      type: 'oauth2',
      values: {
        grant: 'client_credentials', tokenUrl: 'https://auth.test/token', authUrl: '', clientId: 'my-client', scopes: 'a b', audience: '',
        clientAuth: 'body', clientSecret: { secret: 'client_secret' },
      },
    });
    expect(JSON.stringify(item)).not.toContain('sekrit-value');
    expect(item.warnings.join(' ')).toContain('client secret value was not imported');
  });

  it('imports authorization code and says PKCE is always used', () => {
    const item = run([row('grant_type', 'authorization_code'), row('authUrl', 'https://auth.test/a'), row('accessTokenUrl', 'https://auth.test/t')]);
    expect(item.content.definition.auth).toMatchObject({ values: { grant: 'authorization_code', clientId: '{{client_id}}' } });
    expect(item.warnings.join(' ')).toContain('PKCE');
    expect(item.content.variables).toEqual(expect.arrayContaining([{ key: 'client_id', value: '' }]));
  });

  it('asks for manual setup for the password grant or an unusable token URL', () => {
    expect(run([row('grant_type', 'password_credentials'), row('accessTokenUrl', 'https://auth.test/t')]).content.definition.auth.type).toBe('none');
    expect(run([row('grant_type', 'client_credentials'), row('accessTokenUrl', 'http://auth.test/t')]).content.definition.auth.type).toBe('none');
  });
});
