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
    expect(result.plan.missingSecrets).toEqual(['bearer_auth']);

    const create = result.plan.items.find((i) => i.name === 'Create order')!;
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

    const health = result.plan.items.find((i) => i.name === 'Health check')!;
    expect(health.content.definition.auth).toEqual({ type: 'none' });
    expect(health.status).toBe('supported');

    const oauth = result.plan.items.find((i) => i.name === 'OAuth endpoint')!;
    expect(oauth.status).toBe('manual');
    expect(oauth.warnings.some((w) => w.includes('oauth2'))).toBe(true);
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

    const create = result.plan.items.find((i) => i.name === 'Create user')!;
    expect(create.content.definition.auth).toEqual({ type: 'basic', values: { username: '', password: { secret: 'basic_login' } } });
    expect(create.content.variables).toEqual([{ key: 'baseUrl', value: 'https://legacy.test/api' }]);
    expect(create.content.definition.body.kind).toBe('raw');
    if (create.content.definition.body.kind === 'raw') {
      expect(JSON.parse(create.content.definition.body.text)).toEqual({ email: 'user@example.com' });
    }

    const search = result.plan.items.find((i) => i.name === 'Search')!;
    expect(search.content.definition.auth).toEqual({
      type: 'api_key',
      values: { location: 'header', name: 'X-Legacy-Key', value: { secret: 'header_key' } },
    });
    // Duplicate header matching API key auth is dropped so Save/Send won't conflict.
    expect(search.content.definition.headers).toEqual([]);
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

  it('handles Swagger 2.0 basePath without leading slash and multipart formData as manual', () => {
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
            parameters: [{ in: 'formData', name: 'label', type: 'string' }],
          },
        },
      },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const item = result.plan.items[0]!;
    expect(item.content.variables).toEqual([{ key: 'baseUrl', value: 'https://sw2.test/v2' }]);
    expect(item.status).toBe('manual');
  });
});
