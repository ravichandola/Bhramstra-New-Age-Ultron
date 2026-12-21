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
});
