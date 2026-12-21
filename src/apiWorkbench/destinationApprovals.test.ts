// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  APPROVALS_KEY, MAX_APPROVALS, approvedOriginsFor, createApprovalStorage, isApproved, parseApprovals,
  withApproval, withoutApproval, type ApprovalStore,
} from './destinationApprovals';

const empty: ApprovalStore = { v: 1, items: [] };

describe('destination approvals', () => {
  it.each([undefined, null, 'x', 5, {}, { v: 2, items: [] }, { v: 1 }, { v: 1, items: 'x' }])(
    'treats %j as empty', (value) => {
      expect(parseApprovals(value)).toEqual(empty);
    });

  it('drops malformed and non-canonical items but keeps good ones', () => {
    const store = parseApprovals({ v: 1, items: [
      { userId: 'u', origin: 'https://api.test', approvedAt: 1 },
      { userId: 'u', origin: 'https://api.test/path', approvedAt: 1 },
      { userId: 'u', origin: 'ftp://x.test', approvedAt: 1 },
      { userId: '', origin: 'https://b.test', approvedAt: 1 },
      { userId: 'u', origin: 'https://c.test', approvedAt: 'now' },
      null,
    ] });
    expect(store.items).toEqual([{ userId: 'u', origin: 'https://api.test', approvedAt: 1 }]);
  });

  it('scopes an approval to the account and exact origin', () => {
    const store = withApproval(empty, 'u1', 'https://api.test', 10);
    expect(isApproved(store, 'u1', 'https://api.test')).toBe(true);
    expect(isApproved(store, 'u2', 'https://api.test')).toBe(false);
    expect(isApproved(store, 'u1', 'https://api.test:8443')).toBe(false);
    expect(approvedOriginsFor(store, 'u1')).toEqual(['https://api.test']);
    expect(approvedOriginsFor(store, 'u2')).toEqual([]);
  });

  it('refreshes instead of duplicating, and removes', () => {
    const once = withApproval(empty, 'u1', 'https://api.test', 10);
    const twice = withApproval(once, 'u1', 'https://api.test', 20);
    expect(twice.items).toEqual([{ userId: 'u1', origin: 'https://api.test', approvedAt: 20 }]);
    expect(withoutApproval(twice, 'u1', 'https://api.test')).toEqual(empty);
    expect(withoutApproval(twice, 'u2', 'https://api.test')).toEqual(twice);
  });

  it('refuses a path, query or non-HTTP origin', () => {
    expect(() => withApproval(empty, 'u', 'https://api.test/x?token=1', 1)).toThrow(TypeError);
    expect(() => withApproval(empty, 'u', 'file:///etc', 1)).toThrow(TypeError);
  });

  it('keeps at most the newest items', () => {
    let store = empty;
    for (let i = 0; i < MAX_APPROVALS + 3; i++) store = withApproval(store, 'u', `https://h${i}.test`, i);
    expect(store.items).toHaveLength(MAX_APPROVALS);
    expect(isApproved(store, 'u', 'https://h0.test')).toBe(false);
    expect(isApproved(store, 'u', `https://h${MAX_APPROVALS + 2}.test`)).toBe(true);
  });
});

describe('approval storage', () => {
  function fakeArea(initial: unknown = undefined) {
    const data: Record<string, unknown> = initial === undefined ? {} : { [APPROVALS_KEY]: initial };
    return {
      data,
      get: async (key: string) => ({ [key]: data[key] }),
      set: async (items: Record<string, unknown>) => {
        await Promise.resolve();
        Object.assign(data, items);
      },
    };
  }

  it('does not lose approvals written at the same moment', async () => {
    const area = fakeArea();
    const storage = createApprovalStorage(area as never);
    await Promise.all([
      storage.approve('u', 'https://a.test', 1),
      storage.approve('u', 'https://b.test', 2),
    ]);
    expect((await storage.read()).items.map((i) => i.origin)).toEqual(['https://a.test', 'https://b.test']);
    await storage.remove('u', 'https://a.test');
    expect((await storage.read()).items.map((i) => i.origin)).toEqual(['https://b.test']);
  });

  it('reads corrupt storage as empty and recovers on the next write', async () => {
    const storage = createApprovalStorage(fakeArea('garbage') as never);
    expect((await storage.read()).items).toEqual([]);
    expect((await storage.approve('u', 'https://a.test', 1)).items).toHaveLength(1);
  });

  it('keeps accepting writes after one fails', async () => {
    const area = fakeArea();
    const storage = createApprovalStorage(area as never);
    await expect(storage.approve('u', 'https://x.test/path', 1)).rejects.toThrow();
    expect((await storage.approve('u', 'https://a.test', 2)).items).toHaveLength(1);
  });
});
