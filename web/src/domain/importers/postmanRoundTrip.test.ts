import { toPostmanCollection } from '@bhramastra/api-core';
import type { SavedRequestContent } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { parsePostmanImport } from './postman';

const makeContent = (
  over: Partial<SavedRequestContent['definition']> = {},
  variables: SavedRequestContent['variables'] = [],
): SavedRequestContent => ({
  format: 1,
  definition: {
    method: 'GET',
    url: '{{baseUrl}}/items',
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

describe('Postman v2.1 export → import round trip', () => {
  it('preserves folder hierarchy, names, header order, query params, bodies, and secret slots', () => {
    const exported = toPostmanCollection({
      name: 'RoundTrip',
      rootFolderId: 'root',
      folders: [
        { id: 'root', parentId: null, name: 'RoundTrip' },
        { id: 'nested', parentId: 'root', name: 'Orders' },
      ],
      requests: [
        {
          id: 'r1',
          folderId: 'nested',
          name: 'Create order',
          content: makeContent({
            method: 'POST',
            query: [
              { key: 'tag', value: 'first', enabled: true },
              { key: 'tag', value: 'second', enabled: false },
            ],
            headers: [
              { key: 'X-Order', value: '1', enabled: true },
              { key: 'X-Order', value: '2', enabled: true },
            ],
            auth: { type: 'bearer', values: { token: { secret: 'token' } } },
            body: { kind: 'raw', mime: 'application/json', text: '{"sku":"A1"}' },
          }, [{ key: 'baseUrl', value: 'https://api.test' }]),
        },
        {
          id: 'r2',
          folderId: 'root',
          name: 'Upload doc',
          content: makeContent({
            method: 'POST',
            body: {
              kind: 'multipart',
              parts: [
                { kind: 'text', key: 'note', value: 'Receipt', enabled: true },
                { kind: 'file', key: 'doc', fileRef: 'receipt.pdf', contentType: 'application/pdf', enabled: true },
              ],
            },
          }),
        },
      ],
    });

    const parsed = parsePostmanImport(JSON.stringify(exported));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const create = parsed.plan.items.find((i: (typeof parsed.plan.items)[number]) => i.name === 'Create order')!;
    expect(create.folderPath).toEqual(['Orders']);
    expect(create.method).toBe('POST');
    expect(create.content.definition.url).toBe('{{baseUrl}}/items');
    expect(create.content.definition.query).toEqual([
      { key: 'tag', value: 'first', enabled: true },
      { key: 'tag', value: 'second', enabled: false },
    ]);
    expect(create.content.definition.headers).toEqual([
      { key: 'X-Order', value: '1', enabled: true },
      { key: 'X-Order', value: '2', enabled: true },
    ]);
    expect(create.content.definition.auth).toEqual({ type: 'bearer', values: { token: { secret: 'token' } } });
    expect(create.content.definition.body.kind).toBe('raw');
    if (create.content.definition.body.kind === 'raw') {
      expect(create.content.definition.body.mime).toBe('application/json');
      expect(JSON.parse(create.content.definition.body.text)).toEqual({ sku: 'A1' });
    }
    expect(create.content.variables).toEqual([{ key: 'baseUrl', value: 'https://api.test' }]);

    const upload = parsed.plan.items.find((i) => i.name === 'Upload doc')!;
    expect(upload.folderPath).toEqual([]);
    expect(upload.content.definition.body).toEqual({
      kind: 'multipart',
      parts: [
        { kind: 'text', key: 'note', value: 'Receipt', enabled: true },
        { kind: 'file', key: 'doc', fileRef: 'receipt.pdf', contentType: 'application/pdf', enabled: true },
      ],
    });
  });
});
