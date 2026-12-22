// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SavedRequestContent } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { POSTMAN_V2_1_SCHEMA, toPostmanCollection, type PostmanFolderItem, type PostmanRequestItem } from './toPostmanCollection.ts';

const schema = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '__fixtures__/postman-v2.1.schema.json'), 'utf8'),
) as { properties: { info: { properties: { schema: { const: string } } } } };

function validateCollectionShape(doc: unknown): void {
  const c = doc as Record<string, unknown>;
  expect(c).toBeTypeOf('object');
  const info = c.info as Record<string, unknown>;
  expect(typeof info.name).toBe('string');
  expect((info.name as string).length).toBeGreaterThan(0);
  expect(info.schema).toBe(schema.properties.info.properties.schema.const);
  expect(Array.isArray(c.item)).toBe(true);
  if (c.variable !== undefined) {
    expect(Array.isArray(c.variable)).toBe(true);
    for (const v of c.variable as Array<Record<string, unknown>>) {
      expect(typeof v.key).toBe('string');
      expect(typeof v.value).toBe('string');
    }
  }
  const checkItems = (items: unknown[]) => {
    for (const entry of items) {
      const item = entry as Record<string, unknown>;
      expect(typeof item.name).toBe('string');
      if (Array.isArray(item.item)) {
        checkItems(item.item);
        continue;
      }
      const req = item.request as Record<string, unknown>;
      expect(typeof req.method).toBe('string');
      expect(Array.isArray(req.header)).toBe(true);
      expect(req.url).toBeTypeOf('object');
      expect(typeof (req.url as Record<string, unknown>).raw).toBe('string');
    }
  };
  checkItems(c.item as unknown[]);
}

const makeContent = (over: Partial<SavedRequestContent['definition']> = {}, variables: SavedRequestContent['variables'] = []): SavedRequestContent => ({
  format: 1,
  definition: {
    method: 'GET',
    url: '{{baseUrl}}/orders',
    query: [],
    headers: [],
    auth: { type: 'none' },
    body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
    source: { kind: 'manual' },
    ...over,
  },
  variables,
});

describe('toPostmanCollection (WB-IMP-05)', () => {
  it('produces valid Postman v2.1 JSON with nested folders, repeated headers, and bodies', () => {
    const exported = toPostmanCollection({
      name: 'Shop API',
      rootFolderId: 'root',
      folders: [
        { id: 'root', parentId: null, name: 'Shop' },
        { id: 'sub', parentId: 'root', name: 'Orders' },
      ],
      requests: [
        {
          id: 'r1',
          folderId: 'sub',
          name: 'Create order',
          content: makeContent({
            method: 'POST',
            query: [
              { key: 'tag', value: 'a', enabled: true },
              { key: 'tag', value: 'b', enabled: false },
            ],
            headers: [
              { key: 'X-Trace', value: '1', enabled: true },
              { key: 'X-Trace', value: '2', enabled: true },
            ],
            auth: { type: 'bearer', values: { token: { secret: 'token' } } },
            body: { kind: 'raw', mime: 'application/json', text: '{"qty":1}' },
          }, [{ key: 'baseUrl', value: 'https://api.test' }, { key: 'token', value: 'canary-must-drop' }]),
        },
        {
          id: 'r2',
          folderId: 'root',
          name: 'Upload receipt',
          content: makeContent({
            method: 'POST',
            body: {
              kind: 'multipart',
              parts: [
                { kind: 'text', key: 'caption', value: 'Invoice', enabled: true },
                { kind: 'text', key: 'api_key', value: 'literal-canary', enabled: true },
                { kind: 'file', key: 'file', fileRef: '/Users/me/secret/receipt.pdf', contentType: 'application/pdf', enabled: true },
              ],
            },
          }),
        },
        {
          id: 'r3',
          folderId: 'root',
          name: 'Upload binary',
          content: makeContent({
            method: 'PUT',
            body: { kind: 'binary', fileRef: 'C:\\docs\\payload.bin', contentType: 'application/octet-stream' },
          }),
        },
      ],
    });

    validateCollectionShape(exported);
    expect(exported.info.schema).toBe(POSTMAN_V2_1_SCHEMA);
    const json = JSON.stringify(exported);
    expect(json).not.toContain('canary-must-drop');
    expect(json).not.toContain('literal-canary');
    expect(json).not.toContain('/Users/me/secret/');
    expect(json).not.toContain('C:\\docs\\');

    expect(exported.variable).toEqual([
      { key: 'baseUrl', value: 'https://api.test', type: 'string' },
      { key: 'token', value: '', type: 'string' },
    ]);

    const ordersFolder = exported.item[0] as PostmanFolderItem;
    expect(ordersFolder.name).toBe('Orders');
    const createOrder = ordersFolder.item[0] as PostmanRequestItem;
    expect(createOrder.request.header).toEqual([
      { key: 'X-Trace', value: '1' },
      { key: 'X-Trace', value: '2' },
      { key: 'Content-Type', value: 'application/json' },
    ]);
    expect(createOrder.request.url.query).toEqual([
      { key: 'tag', value: 'a' },
      { key: 'tag', value: 'b', disabled: true },
    ]);
    expect(createOrder.request.auth).toEqual({
      type: 'bearer',
      bearer: [{ key: 'token', value: '{{token}}', type: 'string' }],
    });

    const uploadReceipt = exported.item[2] as PostmanRequestItem;
    expect(uploadReceipt.request.body).toEqual({
      mode: 'formdata',
      formdata: [
        { key: 'caption', value: 'Invoice', type: 'text' },
        { key: 'api_key', value: '', type: 'text' },
        { key: 'file', type: 'file', src: 'receipt.pdf', contentType: 'application/pdf' },
      ],
    });
  });

  it('exports api_key, basic, and oauth2 auth using placeholders only', () => {
    const exported = toPostmanCollection({
      name: 'Auth collection',
      folders: [{ id: 'f1', parentId: null, name: 'Auth' }],
      requests: [
        { id: '1', folderId: 'f1', name: 'API key', content: makeContent({ auth: { type: 'api_key', values: { location: 'query', name: 'key', value: { secret: 'my_key' } } } }) },
        { id: '2', folderId: 'f1', name: 'Basic', content: makeContent({ auth: { type: 'basic', values: { username: 'ravi', password: { secret: 'my_pass' } } } }) },
        {
          id: '3',
          folderId: 'f1',
          name: 'OAuth',
          content: makeContent({
            auth: {
              type: 'oauth2',
              values: {
                grant: 'client_credentials',
                tokenUrl: 'https://auth.test/token',
                authUrl: '',
                clientId: 'cid',
                scopes: 'read write',
                audience: '',
                clientAuth: 'body',
                clientSecret: { secret: 'client_secret' },
              },
            },
          }),
        },
      ],
    });
    validateCollectionShape(exported);
    expect(exported.variable).toEqual([
      { key: 'baseUrl', value: '', type: 'string' },
      { key: 'client_secret', value: '', type: 'string' },
      { key: 'my_key', value: '', type: 'string' },
      { key: 'my_pass', value: '', type: 'string' },
    ]);
  });
});
