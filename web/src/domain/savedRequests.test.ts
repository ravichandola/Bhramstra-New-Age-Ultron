import { describe, expect, it } from 'vitest';
import { buildTree, containsRequest, copyName, folderOptions, requestCount, type SavedTree } from './savedRequests';

const request = (id: string, folderId: string, name: string) => ({
  id, folderId, name, method: 'GET', revision: 1, updatedAt: '2026-12-21T00:00:00Z', updatedByName: null,
});
const tree: SavedTree = {
  folders: [
    { id: 'orders', parentId: 'shop', name: 'orders' },
    { id: 'shop', parentId: null, name: 'Shop' },
    { id: 'admin', parentId: null, name: 'admin' },
    { id: 'orphan', parentId: 'missing', name: 'Orphan' },
    { id: 'refunds', parentId: 'orders', name: 'Refunds' },
  ],
  requests: [
    request('r2', 'shop', 'b list'),
    request('r1', 'shop', 'A list'),
    request('r3', 'orders', 'Create'),
    request('r4', 'gone', 'Lost'),
    request('r5', 'refunds', 'Refund'),
  ],
};

describe('buildTree', () => {
  it('nests folders and sorts every level by name, ignoring case', () => {
    const roots = buildTree(tree);
    expect(roots.map((n) => n.name)).toEqual(['admin', 'Shop']);
    const shop = roots[1]!;
    expect(shop.requests.map((r) => r.name)).toEqual(['A list', 'b list']);
    expect(shop.folders.map((f) => f.name)).toEqual(['orders']);
    expect(shop.folders[0]!.folders[0]!.requests.map((r) => r.id)).toEqual(['r5']);
  });

  it('leaves out folders and requests whose parent is missing', () => {
    const everything = JSON.stringify(buildTree(tree));
    expect(everything).not.toContain('Orphan');
    expect(everything).not.toContain('Lost');
  });

  it('copes with an empty tree', () => {
    expect(buildTree({ folders: [], requests: [] })).toEqual([]);
  });
});

describe('folderOptions', () => {
  it('lists every folder with its path, in tree order', () => {
    expect(folderOptions(tree)).toEqual([
      { id: 'admin', path: 'admin', depth: 1 },
      { id: 'shop', path: 'Shop', depth: 1 },
      { id: 'orders', path: 'Shop / orders', depth: 2 },
      { id: 'refunds', path: 'Shop / orders / Refunds', depth: 3 },
    ]);
  });
});

describe('copyName', () => {
  it('adds "copy", then a number, and ignores case', () => {
    expect(copyName('List', ['List'])).toBe('List copy');
    expect(copyName('List', ['List', 'list copy'])).toBe('List copy 2');
    expect(copyName('List', ['List copy', 'List copy 2', 'LIST COPY 3'])).toBe('List copy 4');
  });
});

describe('requestCount', () => {
  it('counts the requests inside a folder and its folders', () => {
    const shop = buildTree(tree).find((n) => n.id === 'shop')!;
    expect(requestCount(shop)).toBe(4);
  });
});

describe('depth and contents', () => {
  it('gives each folder its depth, and finds a request anywhere inside a folder', () => {
    const shop = buildTree(tree).find((n) => n.id === 'shop')!;
    expect(shop.depth).toBe(1);
    expect(shop.folders[0]!.depth).toBe(2);
    expect(shop.folders[0]!.folders[0]!.depth).toBe(3);
    expect(containsRequest(shop, 'r5')).toBe(true);
    expect(containsRequest(shop, 'r4')).toBe(false);
    expect(containsRequest(buildTree(tree).find((n) => n.id === 'admin')!, 'r1')).toBe(false);
  });
});
