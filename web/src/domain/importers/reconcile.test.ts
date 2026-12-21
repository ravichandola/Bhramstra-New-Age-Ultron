import { describe, expect, it } from 'vitest';
import type { SavedTree } from '../savedRequests';
import { parseOpenApiImport } from './openapi';
import { reconcileImportPlan } from './reconcile';

const tree: SavedTree = {
  folders: [
    { id: 'c1', parentId: null, name: 'Shop API' },
    { id: 'f1', parentId: 'c1', name: 'Orders' },
  ],
  requests: [
    { id: 'r1', folderId: 'f1', name: 'List orders', method: 'GET', revision: 1, updatedAt: 't', updatedByName: null },
  ],
};

describe('reconcileImportPlan', () => {
  it('marks matching requests under the target collection as skip and leaves new ones as add', () => {
    const parsed = parseOpenApiImport(JSON.stringify({
      openapi: '3.0.0',
      info: { title: 'Shop API' },
      servers: [{ url: 'https://shop.test' }],
      paths: {
        '/orders': {
          get: { summary: 'list orders', tags: ['orders'] },
          post: { summary: 'Create order', tags: ['Orders'] },
        },
      },
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const reconciled = reconcileImportPlan(parsed.plan, tree, 'Shop API');
    expect(reconciled.items.find((i) => i.method === 'GET')).toMatchObject({ action: 'skip', existingRequestId: 'r1' });
    expect(reconciled.items.find((i) => i.method === 'POST')).toMatchObject({ action: 'add', existingRequestId: undefined });

    const otherCollection = reconcileImportPlan(parsed.plan, tree, 'Other API');
    expect(otherCollection.items.every((i) => i.action === 'add')).toBe(true);
  });

  it('prefers the new method/path name to a matching old summary', () => {
    const parsed = parseOpenApiImport(JSON.stringify({
      openapi: '3.0.0', servers: [{ url: 'https://shop.test' }],
      paths: { '/orders': { get: { summary: 'List orders', tags: ['Orders'] } } },
    }));
    if (!parsed.ok) throw new Error(parsed.error);
    const candidates = { ...tree, requests: [...tree.requests, { ...tree.requests[0]!, id: 'r2', name: 'GET /orders' }] };
    expect(reconcileImportPlan(parsed.plan, candidates, 'Shop API').items[0])
      .toMatchObject({ name: 'GET /orders', action: 'skip', existingRequestId: 'r2' });
  });

  it('does not identify two different operations by the same old summary', () => {
    const operation = { get: { summary: 'List orders', tags: ['Orders'] } };
    const parsed = parseOpenApiImport(JSON.stringify({
      openapi: '3.0.0', servers: [{ url: 'https://shop.test' }],
      paths: { '/orders': operation, '/archived-orders': operation },
    }));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(reconcileImportPlan(parsed.plan, tree, 'Shop API').items.map(({ action }) => action)).toEqual(['add', 'add']);
  });
});
