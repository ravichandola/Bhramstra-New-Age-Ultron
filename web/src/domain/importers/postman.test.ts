import { describe, expect, it } from 'vitest';
import { IMPORT_LIMITS, parsePostmanImport } from './index';

const COLLECTION = {
  info: {
    name: 'Orders Collection',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'https://orders.test' },
    { key: 'unusedVar', value: 'ignore-me' },
    { key: 'apiToken', value: 'leaked-collection-token' },
  ],
  auth: {
    type: 'bearer',
    bearer: [{ key: 'token', value: 'leaked-bearer-value', type: 'string' }],
  },
  item: [
    {
      name: 'Orders',
      item: [
        {
          id: 'pm-create-order',
          name: 'Create order',
          event: [{ listen: 'test', script: { exec: ['pm.test("ok", () => {});'] } }],
          request: {
            method: 'POST',
            header: [
              { key: 'X-Trace', value: 'abc' },
              { key: 'X-Api-Key', value: 'leaked-header-key' },
              { key: 'X-Off', value: 'off', disabled: true },
            ],
            url: {
              raw: '{{baseUrl}}/orders/:orderId?dryRun=true&token=leaked-query',
              query: [
                { key: 'dryRun', value: 'true' },
                { key: 'token', value: 'leaked-query' },
                { key: 'debug', value: '1', disabled: true },
              ],
              variable: [{ key: 'orderId', value: 'ord-42' }],
            },
            body: {
              mode: 'raw',
              raw: '{"item":"pen","password":"leaked-body-password"}',
              options: { raw: { language: 'json' } },
            },
          },
        },
        {
          id: 'pm-public',
          name: 'Public status',
          request: {
            method: 'GET',
            auth: { type: 'noauth' },
            url: '{{baseUrl}}/status',
          },
        },
        {
          id: 'pm-oauth',
          name: 'OAuth call',
          request: {
            method: 'GET',
            auth: { type: 'oauth2' },
            url: '{{baseUrl}}/me',
          },
        },
        {
          id: 'pm-upload',
          name: 'Upload file',
          request: {
            method: 'POST',
            auth: { type: 'apikey', apikey: [{ key: 'in', value: 'header' }, { key: 'key', value: 'X-Shop-Key' }, { key: 'value', value: 'leaked-apikey' }] },
            header: [{ key: 'X-Shop-Key', value: 'duplicate-should-drop' }],
            url: '{{baseUrl}}/upload',
            body: { mode: 'formdata', formdata: [{ key: 'file', type: 'file' }] },
          },
        },
      ],
    },
  ],
};

describe('parsePostmanImport', () => {
  it('imports nested folders, auth inheritance, structured URLs, scripts warnings, and redacts secrets', () => {
    const result = parsePostmanImport(JSON.stringify(COLLECTION));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.title).toBe('Orders Collection');
    expect(result.plan.specVersion).toBe('Postman v2.1');
    expect(result.plan.missingSecrets).toEqual(expect.arrayContaining(['token', 'x_shop_key']));

    const create = result.plan.items.find((i) => i.name === 'Create order')!;
    expect(create.folderPath).toEqual(['Orders']);
    expect(create.url).toBe('{{baseUrl}}/orders/{{orderId}}');
    expect(create.content.definition.source).toEqual({ kind: 'postman', ref: 'pm-create-order' });
    expect(create.content.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'token' } } });
    // Only used collection vars + path vars attached (no unusedVar, no apiToken).
    expect(create.content.variables).toEqual([
      { key: 'orderId', value: 'ord-42' },
      { key: 'baseUrl', value: 'https://orders.test' },
    ]);
    expect(create.content.definition.query).toEqual([
      { key: 'dryRun', value: 'true', enabled: true },
      { key: 'token', value: '', enabled: true },
      { key: 'debug', value: '1', enabled: false },
    ]);
    expect(create.content.definition.headers).toEqual([
      { key: 'X-Trace', value: 'abc', enabled: true },
      { key: 'X-Api-Key', value: '', enabled: true },
      { key: 'X-Off', value: 'off', enabled: false },
    ]);
    expect(create.warnings.some((w) => w.includes('scripts'))).toBe(true);
    if (create.content.definition.body.kind === 'raw') {
      expect(JSON.parse(create.content.definition.body.text)).toEqual({ item: 'pen', password: '' });
    }

    const pub = result.plan.items.find((i) => i.name === 'Public status')!;
    expect(pub.content.definition.auth).toEqual({ type: 'none' });

    const oauth = result.plan.items.find((i) => i.name === 'OAuth call')!;
    expect(oauth.status).toBe('manual');

    const upload = result.plan.items.find((i) => i.name === 'Upload file')!;
    expect(upload.status).toBe('warning');
    expect(upload.content.definition.body).toEqual({
      kind: 'multipart',
      parts: [{ kind: 'file', key: 'file', fileRef: 'file', enabled: true }],
    });
    expect(upload.content.definition.headers).toEqual([]);

    const serialized = JSON.stringify(result.plan);
    for (const secret of ['leaked-collection-token', 'leaked-bearer-value', 'leaked-header-key', 'leaked-query', 'leaked-body-password', 'leaked-apikey', 'duplicate-should-drop']) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('imports Postman formdata and binary file bodies safely (basename only, secrets cleared)', () => {
    const result = parsePostmanImport(JSON.stringify({
      info: { name: 'Files', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [
        {
          name: 'Form upload',
          request: {
            method: 'POST',
            url: 'https://files.test/upload',
            body: {
              mode: 'formdata',
              formdata: [
                { key: 'title', type: 'text', value: 'Report' },
                { key: 'password', type: 'text', value: 'leaked-form-password' },
                { key: 'doc', type: 'file', src: '/Users/alice/private/report.pdf', contentType: 'application/pdf' },
              ],
            },
          },
        },
        {
          name: 'Binary upload',
          request: {
            method: 'PUT',
            url: 'https://files.test/raw',
            header: [{ key: 'Content-Type', value: 'application/octet-stream' }],
            body: { mode: 'file', file: { src: 'C:\\Users\\alice\\secret\\payload.bin' } },
          },
        },
      ],
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const form = result.plan.items[0]!;
    expect(form.content.definition.body).toEqual({
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'title', value: 'Report', enabled: true },
        { kind: 'text', key: 'password', value: '', enabled: true },
        { kind: 'file', key: 'doc', fileRef: 'report.pdf', enabled: true, contentType: 'application/pdf' },
      ],
    });
    const bin = result.plan.items[1]!;
    expect(bin.content.definition.body).toEqual({ kind: 'binary', fileRef: 'payload.bin', contentType: 'application/octet-stream' });
    const serialized = JSON.stringify(result.plan);
    expect(serialized).not.toContain('leaked-form-password');
    expect(serialized).not.toContain('/Users/alice');
    expect(serialized).not.toContain('C:\\Users\\alice');
  });

  it('redacts nested JSON/form secrets and clears vars referenced inside multipart text parts', () => {
    const result = parsePostmanImport(JSON.stringify({
      info: { name: 'NestedForm', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      variable: [{ key: 'metaSecret', value: 'leaked-var-secret' }],
      item: [
        {
          name: 'Upload meta',
          request: {
            method: 'POST',
            url: 'https://files.test/meta',
            body: {
              mode: 'formdata',
              formdata: [
                { key: 'meta\r\n', type: 'text', contentType: 'application/json', value: '{"token":"leaked-meta-token","api_key":"{{metaSecret}}"}' },
                { key: 'weird', type: 'file', src: '..' },
              ],
            },
          },
        },
      ],
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const item = result.plan.items[0]!;
    expect(JSON.stringify(result.plan)).not.toContain('leaked-meta-token');
    expect(JSON.stringify(result.plan)).not.toContain('leaked-var-secret');
    expect(item.content.variables).toEqual([{ key: 'metaSecret', value: '' }]);
    expect(item.content.definition.body).toEqual({
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'meta', contentType: 'application/json', enabled: true, value: '{\n  "token": "",\n  "api_key": "{{metaSecret}}"\n}' },
        { kind: 'file', key: 'weird', fileRef: 'weird', enabled: true },
      ],
    });
  });

  it('flattens deep folder nesting and caps request count', () => {
    let nested: Record<string, unknown> = { name: 'Leaf', request: { method: 'GET', url: 'https://api.test/x' } };
    for (let i = 6; i >= 1; i--) {
      nested = { name: `L${i}`, item: [nested] };
    }
    const deep = parsePostmanImport(JSON.stringify({
      info: { name: 'Deep', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: [nested],
    }));
    expect(deep.ok).toBe(true);
    if (deep.ok) {
      expect(deep.plan.items[0]!.folderPath).toHaveLength(5);
      expect(deep.plan.warnings.some((w) => w.includes('flattened'))).toBe(true);
    }

    const many = Array.from({ length: IMPORT_LIMITS.maxEndpoints + 5 }, (_, i) => ({
      name: `Req ${i}`,
      request: { method: 'GET', url: `https://api.test/${i}` },
    }));
    const capped = parsePostmanImport(JSON.stringify({
      info: { name: 'Huge', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      item: many,
    }));
    expect(capped.ok).toBe(true);
    if (capped.ok) {
      expect(capped.plan.items).toHaveLength(IMPORT_LIMITS.maxEndpoints);
      expect(capped.plan.warnings.some((w) => w.includes('5 more skipped'))).toBe(true);
    }
  });

  it('blanks non-credential-named variables used in credential positions, sanitizes URL vars and form raw bodies, and inherits auth:null', () => {
    const spec = {
      info: { name: 'Sec PM', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
      auth: { type: 'bearer', bearer: [{ key: 'token', value: 'root-bearer' }] },
      variable: [
        { key: 'baseUrl', value: 'https://user:pass@api.test?api_key=urlLeak' },
        { key: 'hdrVal', value: 'super-secret-non-cred-name' },
        { key: 'keyVar', value: 'super-secret-apikey-var' },
        { key: 'userId', value: 'from-collection' },
      ],
      item: [
        {
          name: 'Inherited',
          item: [
            {
              name: 'Call',
              request: {
                method: 'POST',
                auth: null,
                header: [
                  { key: 'Authorization', value: 'Bearer {{hdrVal}}' },
                  { key: 'Authorization', value: 'Basic ignored', disabled: true },
                  { key: 'X-Api-Key', value: '{{keyVar}}' },
                  { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
                ],
                url: '{{scheme}}://{{host}}/users/:userId',
                body: { mode: 'raw', raw: 'grant_type=client_credentials&client_secret=formLeak' },
              },
            },
            {
              name: 'GraphQL',
              request: { method: 'POST', url: 'https://api.test/gql', body: { mode: 'graphql', graphql: { query: '{ hi }' } } },
            },
            {
              name: 'CookieKey',
              request: {
                method: 'GET',
                auth: { type: 'apikey', apikey: [{ key: 'in', value: 'cookie' }, { key: 'key', value: 'sid' }] },
                url: 'https://api.test/cookie',
              },
            },
          ],
        },
      ],
    };
    const res = parsePostmanImport(JSON.stringify(spec));
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const call = res.plan.items.find((i) => i.name === 'Call')!;
    expect(call.content.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'token' } } });
    expect(call.url).toBe('{{scheme}}://{{host}}/users/{{userId}}');
    expect(call.content.variables).toEqual(expect.arrayContaining([
      { key: 'keyVar', value: '' },
      { key: 'userId', value: 'from-collection' },
    ]));
    const serialized = JSON.stringify(res.plan);
    expect(serialized).not.toContain('super-secret-non-cred-name');
    expect(serialized).not.toContain('super-secret-apikey-var');
    expect(serialized).not.toContain('formLeak');
    expect(serialized).not.toContain('user:pass@');
    expect(serialized).not.toContain('urlLeak');
    expect(serialized).not.toContain('root-bearer');

    expect(res.plan.items.find((i) => i.name === 'GraphQL')!.status).toBe('manual');
    expect(res.plan.items.find((i) => i.name === 'CookieKey')!.status).toBe('manual');
  });

  it('rejects non-Postman JSON documents', () => {
    expect(parsePostmanImport('{"openapi":"3.0.0","paths":{}}').ok).toBe(false);
    expect(parsePostmanImport('{"hello":"world"}').ok).toBe(false);
  });
});
