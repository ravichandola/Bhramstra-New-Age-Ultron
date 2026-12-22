import { describe, expect, it } from 'vitest';
import { IMPORT_LIMITS, parseOpenApiImport, parseSpecDocument } from './index';

const OPENAPI_3_YAML = `
openapi: 3.0.3
info:
  title: Shop API
  version: "1.0"
servers:
  - url: https://{env}.shop.test/v1
    variables:
      env:
        default: api
security:
  - bearerAuth: []
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
    apiKeyHeader:
      type: apiKey
      in: header
      name: X-Api-Key
    basicAuth:
      type: http
      scheme: basic
    oauth:
      type: oauth2
      flows: {}
  schemas:
    OrderInput:
      type: object
      properties:
        item:
          type: string
          example: widget
        password:
          type: string
          example: super-secret-pw
        token:
          type: string
          example: eyJshouldnotleak
paths:
  /orders/{orderId}:
    parameters:
      - name: orderId
        in: path
        required: true
        schema:
          type: string
          example: ord-123
      - name: x-trace-id
        in: header
        schema:
          type: string
          example: trace-1
    post:
      summary: Create order
      tags:
        - Orders
      parameters:
        - name: api_key
          in: query
          required: true
          schema:
            type: string
            example: leaked-key-999
        - name: X-Secret-Header
          in: header
          schema:
            type: string
            example: leaked-header-val
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/OrderInput'
      responses:
        "201":
          description: Created
  /public/health:
    get:
      summary: Health check
      security: []
      responses:
        "200":
          description: OK
  /oauth/check:
    get:
      summary: OAuth endpoint
      security:
        - oauth: []
      responses:
        "200":
          description: OK
`;

describe('parseOpenApiImport', () => {
  it('parses OpenAPI 3.0 YAML with baseUrl, path vars, folders, auth secret names, and redacted examples', () => {
    const result = parseOpenApiImport(OPENAPI_3_YAML);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.title).toBe('Shop API');
    expect(result.plan.specVersion).toBe('OpenAPI 3.0.3');
    expect(result.plan.baseUrl).toBe('https://api.shop.test/v1');
    expect(result.plan.missingSecrets).toEqual(['bearer_auth', 'oauth']);

    const create = result.plan.items.find((i) => i.name === 'POST /orders/{orderId}')!;
    expect(create.legacyName).toBe('Create order');
    expect(create.method).toBe('POST');
    expect(create.folderPath).toEqual(['Orders']);
    expect(create.url).toBe('{{baseUrl}}/orders/{{orderId}}');
    expect(create.content.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'bearer_auth' } } });
    expect(create.content.variables).toEqual(expect.arrayContaining([
      { key: 'baseUrl', value: 'https://api.shop.test/v1' },
      { key: 'orderId', value: 'ord-123' },
    ]));
    expect(create.content.definition.query).toEqual([{ key: 'api_key', value: '', enabled: true }]);
    expect(create.content.definition.headers).toEqual(expect.arrayContaining([
      { key: 'x-trace-id', value: 'trace-1', enabled: true },
      { key: 'X-Secret-Header', value: '', enabled: false },
    ]));
    const body = create.content.definition.body;
    expect(body.kind).toBe('raw');
    if (body.kind === 'raw') {
      expect(JSON.parse(body.text)).toEqual({ item: 'widget', password: '', token: '' });
      expect(body.text).not.toContain('super-secret-pw');
      expect(body.text).not.toContain('eyJshouldnotleak');
    }
    const serialized = JSON.stringify(result.plan);
    expect(serialized).not.toContain('leaked-key-999');
    expect(serialized).not.toContain('leaked-header-val');

    const health = result.plan.items.find((i) => i.name === 'GET /public/health')!;
    expect(health.content.definition.auth).toEqual({ type: 'none' });
    expect(health.status).toBe('supported');

    const oauth = result.plan.items.find((i) => i.name === 'GET /oauth/check')!;
    expect(oauth.status).toBe('warning');
    expect(oauth.content.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'oauth' } } });
    expect(oauth.warnings).toEqual([expect.stringContaining('Set the access token in Authentication')]);
  });

  it('parses Swagger 2.0 JSON with Basic auth, API key, body schema, and formData', () => {
    const swagger2 = JSON.stringify({
      swagger: '2.0',
      info: { title: 'Legacy API' },
      schemes: ['https'],
      host: 'legacy.test',
      basePath: '/api',
      securityDefinitions: {
        basicLogin: { type: 'basic' },
        headerKey: { type: 'apiKey', in: 'header', name: 'X-Legacy-Key' },
      },
      paths: {
        '/users': {
          post: {
            summary: 'Create user',
            tags: ['Users'],
            security: [{ basicLogin: [] }],
            parameters: [
              { in: 'body', name: 'body', schema: { type: 'object', properties: { email: { type: 'string', format: 'email' } } } },
            ],
          },
        },
        '/search': {
          get: {
            summary: 'Search',
            security: [{ headerKey: [] }],
            parameters: [{ in: 'header', name: 'X-Legacy-Key', type: 'string', required: true }],
          },
        },
      },
    });

    const result = parseOpenApiImport(swagger2);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const create = result.plan.items.find((i) => i.name === 'POST /users')!;
    expect(create.content.definition.auth).toEqual({ type: 'basic', values: { username: '', password: { secret: 'basic_login' } } });
    expect(create.content.variables).toEqual([{ key: 'baseUrl', value: 'https://legacy.test/api' }]);
    expect(create.content.definition.body.kind).toBe('raw');
    if (create.content.definition.body.kind === 'raw') {
      expect(JSON.parse(create.content.definition.body.text)).toEqual({ email: 'user@example.com' });
    }

    const search = result.plan.items.find((i) => i.name === 'GET /search')!;
    expect(search.content.definition.auth).toEqual({
      type: 'api_key',
      values: { location: 'header', name: 'X-Legacy-Key', value: { secret: 'header_key' } },
    });
    // Duplicate header matching API key auth is dropped so Save/Send won't conflict.
    expect(search.content.definition.headers).toEqual([]);
  });

  it('resolves relative defaults and overrides against the document URL, without copying its query', () => {
    const result = parseOpenApiImport(JSON.stringify({
      openapi: '3.0.4',
      servers: [{ url: '/api/v3' }],
      paths: {
        '/pet': { post: { summary: 'Add a new pet to the store.', operationId: 'addPet' } },
        '/path-override': { servers: [{ url: '../api' }], get: {} },
        '/op-override': {
          servers: [{ url: '/ignored' }],
          get: { servers: [{ url: './{version}', variables: { version: { default: 'v2' } } }] },
        },
        '/network-path': { get: { servers: [{ url: '//user:password@alt.test:9443/v4?token=server-secret#private' }] } },
      },
    }), 'https://pets.test:8443/specs/current/openapi.json?token=source-secret#source');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.plan.baseUrl).toBe('https://pets.test:8443/api/v3');
    expect(result.plan.items[0]).toMatchObject({ name: 'POST /pet', legacyName: 'Add a new pet to the store.', url: '{{baseUrl}}/pet', status: 'supported' });
    expect(result.plan.items.map((item) => item.content.variables[0]?.value)).toEqual([
      'https://pets.test:8443/api/v3', 'https://pets.test:8443/specs/api', 'https://pets.test:8443/specs/current/v2', 'https://alt.test:9443/v4',
    ]);
    const serialized = JSON.stringify(result.plan);
    expect(serialized).not.toContain('source-secret');
    expect(serialized).not.toContain('server-secret');
    expect(serialized).not.toContain('user:password');
  });

  it('keeps an actionable warning for relative servers pasted without a URL', () => {
    const spec = JSON.stringify({ openapi: '3.0.4', servers: [{ url: '/api/v3' }], paths: { '/pet': { post: {} } } });
    const result = parseOpenApiImport(spec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.items[0]).toMatchObject({ status: 'warning', warnings: [expect.stringContaining('Set baseUrl to the full API URL')] });
    expect(result.plan.baseUrl).toBe('/api/v3');
  });

  it('does not turn unresolved template placeholders into a runnable base URL', () => {
    const spec = JSON.stringify({
      openapi: '3.1.0',
      servers: [{ url: '/api/{token}', variables: { token: { default: 'sensitive-default' } } }],
      paths: { '/pet': { post: {} } },
    });
    const result = parseOpenApiImport(spec, 'https://pets.test/openapi.json');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.baseUrl).toBeUndefined();
    expect(result.plan.items[0]?.content.variables).toEqual([{ key: 'token', value: '' }]);
    expect(result.plan.warnings).toContain('The server URL has an unresolved variable. Set baseUrl to the full API URL before sending.');
    expect(JSON.stringify(result.plan)).not.toContain('sensitive-default');
  });

  it('uses a fetched source for the default OpenAPI server and implicit Swagger host and scheme', () => {
    const paths = { '/pet': { get: {} } };
    const source = 'http://pets.test:8080/docs/openapi.json';
    expect(parseOpenApiImport(JSON.stringify({ openapi: '3.0.4', paths }), source)).toMatchObject({ plan: { baseUrl: 'http://pets.test:8080' } });
    expect(parseOpenApiImport(JSON.stringify({ swagger: '2.0', basePath: '/api', paths }), source)).toMatchObject({ plan: { baseUrl: 'http://pets.test:8080/api' } });
  });

  it('honors Swagger operation schemes before the protocol used to fetch the document', () => {
    const spec = JSON.stringify({
      swagger: '2.0', basePath: '/api',
      paths: {
        '/secure': { get: { schemes: ['https'] } },
        '/default': { get: {} },
        '/socket': { get: { schemes: ['wss'] } },
      },
    });
    const result = parseOpenApiImport(spec, 'http://pets.test/spec.json');
    if (!result.ok) throw new Error(result.error);
    expect(result.plan.items[0]?.content.variables).toContainEqual({ key: 'baseUrl', value: 'https://pets.test/api' });
    expect(result.plan.items[1]?.content.variables).toContainEqual({ key: 'baseUrl', value: 'http://pets.test/api' });
    expect(result.plan.items[2]?.content.variables).not.toContainEqual(expect.objectContaining({ key: 'baseUrl' }));
    expect(result.plan.items[2]?.warnings).toEqual(expect.arrayContaining([expect.stringContaining('no HTTP or HTTPS scheme')]));
  });

  it('uses stable distinct names for long paths with the same prefix', () => {
    const prefix = '/' + 'a'.repeat(210);
    const first = { [`${prefix}/one`]: { get: {} } };
    const second = { [`${prefix}/two`]: { get: {} } };
    const names = (paths: object) => {
      const result = parseOpenApiImport(JSON.stringify({ openapi: '3.0.4', servers: [{ url: 'https://pets.test' }], paths }));
      if (!result.ok) throw new Error(result.error);
      return result.plan.items.map(({ name }) => name);
    };
    const forward = names({ ...first, ...second });
    expect(new Set(forward).size).toBe(2);
    expect(forward.every((name) => name.length <= 200 && name.startsWith('GET /'))).toBe(true);
    expect(names({ ...second, ...first })).toEqual([...forward].reverse());
  });

  it('chooses a native API key alternative before OAuth2 and keeps composite requirements manual', () => {
    const result = parseOpenApiImport(JSON.stringify({
      openapi: '3.0.4',
      servers: [{ url: 'https://api.test' }],
      components: { securitySchemes: { oauth: { type: 'oauth2' }, apiKey: { type: 'apiKey', in: 'header', name: 'X-Api-Key' } } },
      paths: {
        '/alternative': { get: { security: [{ oauth: [] }, { apiKey: [] }] } },
        '/both': { get: { security: [{ oauth: [], apiKey: [] }] } },
        '/optional': { get: { security: [{ oauth: [] }, {}] } },
      },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.items[0]).toMatchObject({ status: 'supported', content: { definition: { auth: { type: 'api_key' } } } });
    expect(result.plan.items[1]).toMatchObject({ status: 'manual', warnings: [expect.stringContaining('Multiple security schemes required')] });
    expect(result.plan.items[2]).toMatchObject({ status: 'supported', content: { definition: { auth: { type: 'none' } } } });
  });

  it('supports OpenAPI 3.1 nullable type arrays and skips external $ref without fetching', () => {
    const spec = JSON.stringify({
      openapi: '3.1.0',
      info: { title: 'Modern API' },
      servers: [{ url: 'https://modern.test' }],
      paths: {
        '/items': {
          post: {
            summary: 'Add item',
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      note: { type: ['string', 'null'], examples: ['hello'] },
                      ext: { $ref: 'https://evil.example/schema.json#/Foo' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    const result = parseOpenApiImport(spec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const item = result.plan.items[0]!;
    expect(item.warnings.some((w) => w.includes('External $ref'))).toBe(true);
    if (item.content.definition.body.kind === 'raw') {
      expect(JSON.parse(item.content.definition.body.text)).toMatchObject({ note: 'hello' });
    }
  });

  it('enforces endpoint count and byte size limits', () => {
    const paths: Record<string, unknown> = {};
    for (let i = 0; i < IMPORT_LIMITS.maxEndpoints + 10; i++) {
      paths[`/r${i}`] = { get: { summary: `Op ${i}` } };
    }
    const result = parseOpenApiImport(JSON.stringify({ openapi: '3.0.0', info: { title: 'Big' }, paths }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.items).toHaveLength(IMPORT_LIMITS.maxEndpoints);
    expect(result.plan.warnings.some((w) => w.includes('10 more skipped'))).toBe(true);

    const oversized = parseSpecDocument('a'.repeat(IMPORT_LIMITS.maxBytes + 1));
    expect(oversized.ok).toBe(false);
  });

  it('rejects non-OpenAPI documents, circular YAML aliases, deep nesting, and alias bombs', () => {
    expect(parseOpenApiImport('{"hello":"world"}').ok).toBe(false);

    const cyclic = `a: &a\n  self: *a\n  b: *a\n`;
    expect(parseSpecDocument(cyclic)).toMatchObject({ ok: false, error: expect.stringContaining('Circular') });

    const deep = '{"a":'.repeat(70) + '1' + '}'.repeat(70);
    expect(parseSpecDocument(deep)).toMatchObject({ ok: false, error: expect.stringContaining('deep') });

    const bomb = `
a: &a ["x","x","x","x","x","x","x","x","x","x"]
b: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a,*a]
c: &c [*b,*b,*b,*b,*b,*b,*b,*b,*b,*b]
d: &d [*c,*c,*c,*c,*c,*c,*c,*c,*c,*c]
`;
    expect(parseSpecDocument(bomb).ok).toBe(false);
  });

  it('scrubs numeric JSON credentials, URL fragments, credential server variables, and deep body objects', () => {
    const deepNested = { l1: { l2: { l3: { l4: { l5: { l6: { l7: { l8: { token: 'deep-secret' } } } } } } } } };
    const spec = JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Sec API' },
      servers: [
        {
          url: 'https://api.test/{token}#access_token=fragSecret',
          variables: { token: { default: 'server-secret' } },
        },
      ],
      paths: {
        '/verify': {
          post: {
            summary: 'Verify OTP',
            parameters: [
              { name: 'X-Trace', in: 'header', schema: { type: 'string', example: 'old' } },
              { name: 'x-trace', in: 'header', schema: { type: 'string', example: 'new' } },
            ],
            requestBody: {
              content: {
                'application/json': {
                  example: { pin: 1234, otp: 987654, nested: deepNested },
                },
              },
            },
          },
        },
      },
    });
    const result = parseOpenApiImport(spec);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const item = result.plan.items[0]!;
    expect(item.content.definition.headers).toEqual([{ key: 'x-trace', value: 'new', enabled: true }]);
    const serialized = JSON.stringify(result.plan);
    expect(serialized).not.toContain('server-secret');
    expect(serialized).not.toContain('fragSecret');
    expect(serialized).not.toContain('deep-secret');
    expect(serialized).not.toContain('1234');
    expect(serialized).not.toContain('987654');
  });

  it('handles Swagger 2.0 basePath without leading slash and imports multipart formData', () => {
    const result = parseOpenApiImport(JSON.stringify({
      swagger: '2.0',
      info: { title: 'SW2' },
      host: 'sw2.test',
      basePath: 'v2',
      consumes: ['multipart/form-data'],
      paths: {
        '/upload': {
          post: {
            summary: 'Upload',
            parameters: [
              { in: 'formData', name: 'label', type: 'string' },
              { in: 'formData', name: 'doc', type: 'file', required: true },
            ],
          },
        },
      },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const item = result.plan.items[0]!;
    expect(item.content.variables).toEqual([{ key: 'baseUrl', value: 'https://sw2.test/v2' }]);
    expect(item.content.definition.body).toEqual({
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'label', value: '', enabled: true },
        { kind: 'file', key: 'doc', fileRef: 'doc', enabled: true },
      ],
    });
    expect(item.status).toBe('warning');
  });

  it('imports OpenAPI 3.0 multipart/form-data and octet-stream bodies while redacting sensitive text fields', () => {
    const result = parseOpenApiImport(JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Uploads' },
      servers: [{ url: 'https://uploads.test' }],
      paths: {
        '/multi': {
          post: {
            requestBody: {
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    required: ['file'],
                    properties: {
                      file: { type: 'string', format: 'binary' },
                      note: { type: 'string', example: 'invoice' },
                      api_key: { type: 'string', example: 'leaked-openapi-key' },
                    },
                  },
                  encoding: { file: { contentType: 'application/pdf' } },
                },
              },
            },
          },
        },
        '/raw': {
          put: {
            requestBody: {
              content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } },
            },
          },
        },
      },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const multi = result.plan.items.find((i) => i.url.endsWith('/multi'))!;
    expect(multi.content.definition.body).toEqual({
      kind: 'multipart',
      parts: [
        { kind: 'file', key: 'file', fileRef: 'file', enabled: true, contentType: 'application/pdf' },
        { kind: 'text', key: 'note', value: 'invoice', enabled: false },
        { kind: 'text', key: 'api_key', value: '', enabled: false },
      ],
    });
    expect(JSON.stringify(result.plan)).not.toContain('leaked-openapi-key');
    const raw = result.plan.items.find((i) => i.url.endsWith('/raw'))!;
    expect(raw.content.definition.body).toEqual({ kind: 'binary', fileRef: 'file', contentType: 'application/octet-stream' });
  });

  it('redacts nested JSON string secrets inside multipart text parts and splits comma-separated encoding types', () => {
    const result = parseOpenApiImport(JSON.stringify({
      openapi: '3.1.0',
      info: { title: 'Nested' },
      servers: [{ url: 'https://nested.test' }],
      paths: {
        '/hook': {
          post: {
            requestBody: {
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    properties: {
                      metadata: { type: 'string', example: '{"api_key":"leaked-nested-openapi","ok":"yes"}' },
                      avatar: { type: ['string', 'null'], format: 'binary' },
                    },
                  },
                  encoding: {
                    metadata: { contentType: 'application/json' },
                    avatar: { contentType: 'image/png, image/jpeg' },
                  },
                },
              },
            },
          },
        },
      },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(JSON.stringify(result.plan)).not.toContain('leaked-nested-openapi');
    const body = result.plan.items[0]!.content.definition.body;
    expect(body.kind).toBe('multipart');
    if (body.kind === 'multipart') {
      expect(body.parts[0]).toMatchObject({ kind: 'text', key: 'metadata', contentType: 'application/json' });
      expect(JSON.parse((body.parts[0] as { value: string }).value)).toEqual({ api_key: '', ok: 'yes' });
      expect(body.parts[1]).toMatchObject({ kind: 'file', key: 'avatar', contentType: 'image/png' });
    }
  });
});
