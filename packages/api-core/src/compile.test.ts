import { compiledRequestSchema, type RequestDefinition } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { compileRequest } from './index.ts';

const definition: RequestDefinition = {
  id: 'catalog',
  revision: 1,
  method: 'GET',
  url: 'https://example.test/catalog',
  query: [],
  headers: [],
  body: { kind: 'none' },
  auth: { type: 'none' },
  settings: { followRedirects: true, maxRedirects: 10, timeouts: { connectMs: 10_000, headersMs: 30_000, totalMs: 120_000 } },
};

describe('compileRequest', () => {
  it('keeps query bytes and duplicate header order while skipping disabled rows (WB-REQ-02)', () => {
    const saved: RequestDefinition = {
      ...definition,
      url: '{{baseUrl}}/catalog?inline=with%20space~&inline=second#section',
      query: [
        { key: 'tag', value: '{{tag}}', enabled: true },
        { key: 'tag', value: 'new+used', enabled: true },
        { key: 'skip', value: '{{missing}}', enabled: false },
      ],
      headers: [
        { key: '{{header}}', value: 'application/json', enabled: true },
        { key: 'Accept', value: 'text/plain', enabled: true },
        { key: 'X-Skip', value: '{{missing}}', enabled: false },
      ],
    };
    const before = structuredClone(saved);
    const result = compileRequest(saved, {
      scopes: { environment: { baseUrl: 'https://example.test', tag: 'café sale', header: 'aCcEpT' } },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.request.url).toBe('https://example.test/catalog?inline=with%20space~&inline=second&tag=caf%C3%A9+sale&tag=new%2Bused');
    expect(result.request.headers).toEqual([['aCcEpT', 'application/json'], ['Accept', 'text/plain']]);
    expect(result.warnings).toEqual([]);
    expect(compiledRequestSchema.parse(result.request)).toEqual(result.request);
    expect(saved).toEqual(before);
  });

  it.each([
    '/relative',
    'ftp://example.test/',
    'https:/example.test/',
    'https://user@example.test/',
    'https://example.test/a\nb',
    'https://{{missing}}/catalog',
  ])('rejects an invalid or unresolved destination %s in a draft (WB-EXE-07)', (url) => {
    expect(compileRequest({ ...definition, url }, { profile: 'postman' }))
      .toEqual({ ok: false, error: { code: 'invalid_url' } });
  });

  it('keeps unresolved Postman draft values as literals where the HTTP field allows them', () => {
    const result = compileRequest({
      ...definition,
      url: 'https://example.test/{{id}}',
      query: [{ key: 'item', value: '{{id}}', enabled: true }],
    }, { profile: 'postman' });
    expect(result).toMatchObject({
      ok: true,
      request: { url: 'https://example.test/%7B%7Bid%7D%7D?item=%7B%7Bid%7D%7D' },
      warnings: [{ code: 'missing_variable', name: 'id' }],
    });
  });

  it.each([['Bad header name', 'text'], ['X-Label', 'multi\nline']])('rejects an invalid resolved header', (key, value) => {
    const input = { ...definition, headers: [{ key: '{{key}}', value: '{{value}}', enabled: true }] };
    expect(compileRequest(input, { scopes: { local: { key, value } } }))
      .toEqual({ ok: false, error: { code: 'invalid_header' } });
  });

  it.each<[RequestDefinition['body'], unknown]>([
    [{ kind: 'none' }, undefined],
    [{ kind: 'raw', mime: '{{mime}}', text: '{{text}}' }, { kind: 'raw', mime: 'text/plain', text: 'a + b' }],
    [{
      kind: 'urlencoded',
      fields: [
        { key: 'q', value: '{{text}}', enabled: true },
        { key: 'q', value: 'second item', enabled: true },
        { key: 'skip', value: '{{missing}}', enabled: false },
      ],
    }, { kind: 'urlencoded', text: 'q=a+%2B+b&q=second+item' }],
    [{
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'caption', value: '{{text}}', enabled: true, contentType: '{{mime}}' },
        { kind: 'text', key: 'caption', value: 'second', enabled: true },
        { kind: 'file', key: 'file', fileRef: '{{opaque}}', enabled: true, contentType: 'application/pdf' },
        { kind: 'file', key: '{{missing}}', fileRef: 'other.txt', enabled: false },
      ],
    }, { kind: 'multipart', parts: [
      { kind: 'text', key: 'caption', value: 'a + b', contentType: 'text/plain' },
      { kind: 'text', key: 'caption', value: 'second' },
      { kind: 'file', key: 'file', fileRef: '{{opaque}}', contentType: 'application/pdf' },
    ] }],
    [{ kind: 'binary', fileRef: '{{opaque}}', contentType: '{{mime}}' }, { kind: 'binary', fileRef: '{{opaque}}', contentType: 'text/plain' }],
  ])('compiles body %o (WB-REQ-02)', (body, expected) => {
    const result = compileRequest({ ...definition, method: 'POST', body }, {
      scopes: { local: { text: 'a + b', mime: 'text/plain' } },
    });
    expect(result).toMatchObject({ ok: true, request: { body: expected } });
  });

  it('preserves the auth secret reference and resolves only the username template (WB-ENV-02)', () => {
    const result = compileRequest({
      ...definition,
      auth: { type: 'basic', values: { username: '{{user}}', password: { secret: 'catalog-pass' } } },
    }, { scopes: { local: { user: 'test-user', 'catalog-pass': 'value-that-must-not-appear' } } });
    expect(result).toMatchObject({ ok: true, request: {
      auth: { type: 'basic', values: { username: 'test-user', password: { secret: 'catalog-pass' } } },
    } });
    expect(JSON.stringify(result)).not.toContain('value-that-must-not-appear');
  });

  it('resolves an API-key header name without expanding its secret reference (WB-EXE-05)', () => {
    const input = { ...definition, auth: {
      type: 'api_key', values: { location: 'header', name: '{{keyHeader}}', value: { secret: 'catalog-key' } },
    } };
    const valid = compileRequest(input, { scopes: { environment: { keyHeader: 'X-Catalog-Key' } } });
    expect(valid).toMatchObject({ ok: true, request: {
      auth: { type: 'api_key', values: { location: 'header', name: 'X-Catalog-Key', value: { secret: 'catalog-key' } } },
    } });
    const invalid = compileRequest(input, { scopes: { environment: { keyHeader: 'Invalid header' } } });
    expect(invalid).toEqual({ ok: false, error: { code: 'invalid_auth' } });
  });

  // WB-EXE-05
  describe('OAuth 2.0 settings', () => {
    const oauth = (values: Record<string, unknown> = {}) => ({
      type: 'oauth2',
      values: {
        grant: 'authorization_code', tokenUrl: '{{idp}}/oauth/token', authUrl: '{{idp}}/oauth/authorize', clientId: '{{client_id}}',
        clientSecret: null, scopes: '{{scopes}}', audience: '{{aud}}', clientAuth: 'body', ...values,
      },
    });
    const scopes = { environment: { idp: 'https://auth.example.test', client_id: ' workbench ', scopes: 'read   write\tadmin', aud: ' https://api.example.test ' } };

    it('fills variables in the addresses, client id, scopes and audience, and tidies the text', () => {
      const result = compileRequest({ ...definition, auth: oauth() }, { scopes });
      expect(result).toMatchObject({ ok: true, request: { auth: { type: 'oauth2', values: {
        grant: 'authorization_code', tokenUrl: 'https://auth.example.test/oauth/token', authUrl: 'https://auth.example.test/oauth/authorize',
        clientId: 'workbench', clientSecret: null, scopes: 'read write admin', audience: 'https://api.example.test', clientAuth: 'body',
      } } } });
    });

    it('keeps the client secret as a name and never takes its value from a variable', () => {
      const input = { ...definition, auth: oauth({ grant: 'client_credentials', authUrl: '', clientSecret: { secret: 'client_secret' } }) };
      const result = compileRequest(input, { scopes: { environment: { ...scopes.environment, client_secret: 'value-that-must-not-appear' } } });
      expect(result).toMatchObject({ ok: true, request: { auth: { values: { clientSecret: { secret: 'client_secret' } } } } });
      expect(JSON.stringify(result)).not.toContain('value-that-must-not-appear');
    });

    it('refuses a value that changes on every send', () => {
      const result = compileRequest({ ...definition, auth: oauth({ audience: 'https://x/{{$guid}}' }) } as never, { scopes });
      expect(result).toEqual({ ok: false, error: { code: 'invalid_auth' } });
    });

    it.each([
      ['a plain http token address', { idp: 'http://auth.example.test' }],
      ['a token address with a credential in the query', { idp: 'https://auth.example.test?client_secret=x' }],
      ['a token address with a user name', { idp: 'https://user:pw@auth.example.test' }],
      ['a relative address', { idp: '' }],
      ['a scope with a quote', { scopes: 'a"b' }],
      ['an empty client id', { client_id: '   ' }],
    ])('refuses %s as invalid_auth', (_name, change) => {
      const result = compileRequest({ ...definition, auth: oauth() }, { scopes: { environment: { ...scopes.environment, ...change } } });
      expect(result).toEqual({ ok: false, error: { code: 'invalid_auth' } });
    });

    it('lets plain http through for localhost', () => {
      const result = compileRequest({ ...definition, auth: oauth() }, { scopes: { environment: { ...scopes.environment, idp: 'http://localhost:8080' } } });
      expect(result).toMatchObject({ ok: true });
    });
  });

  it('returns value-free diagnostics for a dynamic variable provider failure', () => {
    const result = compileRequest({ ...definition, url: 'https://example.test/{{$id}}' }, {
      dynamic: new Map([['$id', () => { throw new Error('provider payload'); }]]),
    });
    expect(result).toEqual({ ok: false, error: { code: 'dynamic_variable_failed', name: '$id' } });
  });
});
