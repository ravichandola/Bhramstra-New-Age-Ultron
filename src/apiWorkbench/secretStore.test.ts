import { describe, expect, it, vi } from 'vitest';
import {
  createEphemeralSecretStorage, createSecretResolver, createSecretStorage, listSecrets, MAX_SECRET_CHARS, MAX_SECRETS, parseSecrets, secretValue, SECRETS_KEY,
  setNames, withoutSecret, withSecret, type SecretScope, type SecretStore,
} from './secretStore';

const scope: SecretScope = { userId: 'u1', workspaceId: 'w1', origin: 'https://api.test' };
const empty: SecretStore = { v: 1, items: [] };

describe('parseSecrets', () => {
  it('treats anything malformed as empty', () => {
    for (const bad of [undefined, null, 'x', 1, [], {}, { v: 2, items: [] }, { v: 1 }, { v: 1, items: 'no' }]) {
      expect(parseSecrets(bad)).toEqual(empty);
    }
  });

  it('skips items that are not valid and keeps the rest', () => {
    const good = { ...scope, name: 'token', value: 'abc', updatedAt: 1 };
    const store = parseSecrets({ v: 1, items: [
      good, null, 'x', { ...good, userId: '' }, { ...good, workspaceId: 1 }, { ...good, origin: 'https://api.test/path' },
      { ...good, origin: 'ftp://x.test' }, { ...good, name: 'Token' }, { ...good, value: '' }, { ...good, value: 'x'.repeat(MAX_SECRET_CHARS + 1) },
      { ...good, updatedAt: '1' }, { ...good, name: 'other' },
    ] });
    expect(store.items.map((i) => i.name)).toEqual(['token', 'other']);
  });

  it('keeps only the newest items beyond the cap', () => {
    const items = Array.from({ length: MAX_SECRETS + 5 }, (_, i) => ({ ...scope, name: `n${i}`, value: 'v', updatedAt: i }));
    const store = parseSecrets({ v: 1, items });
    expect(store.items).toHaveLength(MAX_SECRETS);
    expect(store.items[0]!.name).toBe('n5');
  });
});

describe('withSecret and withoutSecret', () => {
  it('replaces the value for the same key instead of adding another', () => {
    const one = withSecret(empty, scope, 'token', 'first', 1);
    const two = withSecret(one, scope, 'token', 'second', 2);
    expect(two.items).toHaveLength(1);
    expect(secretValue(two, scope, 'token')).toBe('second');
  });

  it('keeps the same name apart by account, workspace and address', () => {
    let store = withSecret(empty, scope, 'token', 'prod', 1);
    store = withSecret(store, { ...scope, origin: 'https://staging.test' }, 'token', 'staging', 2);
    store = withSecret(store, { ...scope, userId: 'u2' }, 'token', 'other-person', 3);
    store = withSecret(store, { ...scope, workspaceId: 'w2' }, 'token', 'other-workspace', 4);
    expect(secretValue(store, scope, 'token')).toBe('prod');
    expect(secretValue(store, { ...scope, origin: 'https://staging.test' }, 'token')).toBe('staging');
    expect(secretValue(store, { ...scope, userId: 'u2' }, 'token')).toBe('other-person');
    expect(secretValue(store, { ...scope, workspaceId: 'w2' }, 'token')).toBe('other-workspace');
    expect(secretValue(store, { ...scope, origin: 'https://evil.test' }, 'token')).toBeUndefined();
  });

  it('drops the oldest item when the list is full', () => {
    let store = empty;
    for (let i = 0; i < MAX_SECRETS; i += 1) store = withSecret(store, scope, `n${i}`, 'v', i);
    store = withSecret(store, scope, 'newest', 'v', MAX_SECRETS);
    expect(store.items).toHaveLength(MAX_SECRETS);
    expect(secretValue(store, scope, 'n0')).toBeUndefined();
    expect(secretValue(store, scope, 'newest')).toBe('v');
  });

  it('refuses a bad origin, name or size', () => {
    expect(() => withSecret(empty, { ...scope, origin: 'https://api.test/x' }, 'token', 'v', 1)).toThrow(TypeError);
    expect(() => withSecret(empty, scope, 'Token', 'v', 1)).toThrow(TypeError);
    expect(() => withSecret(empty, scope, 'token', '', 1)).toThrow(RangeError);
    expect(() => withSecret(empty, scope, 'token', 'x'.repeat(MAX_SECRET_CHARS + 1), 1)).toThrow(RangeError);
    expect(withSecret(empty, scope, 'token', 'x'.repeat(MAX_SECRET_CHARS), 1).items).toHaveLength(1);
  });

  it('removes only the matching key', () => {
    const store = withSecret(withSecret(empty, scope, 'a', '1', 1), scope, 'b', '2', 2);
    expect(withoutSecret(store, scope, 'a').items.map((i) => i.name)).toEqual(['b']);
    expect(withoutSecret(store, { ...scope, userId: 'u2' }, 'a').items).toHaveLength(2);
  });
});

describe('what is set, and what is listed', () => {
  const store = withSecret(withSecret(withSecret(empty, scope, 'token', 'SECRET-1', 1), scope, 'api_key', 'SECRET-2', 3),
    { ...scope, userId: 'u2' }, 'token', 'SECRET-3', 2);

  it('names the secrets that are set for this scope, in the order asked', () => {
    expect(setNames(store, scope, ['api_key', 'password', 'token'])).toEqual(['api_key', 'token']);
    expect(setNames(store, { ...scope, origin: 'https://other.test' }, ['token'])).toEqual([]);
  });

  it('lists this account\'s secrets newest first, and never a value', () => {
    const listing = listSecrets(store, 'u1');
    expect(listing.map((i) => i.name)).toEqual(['api_key', 'token']);
    expect(JSON.stringify(listing)).not.toContain('SECRET');
    expect(listing.every((item) => !('value' in item))).toBe(true);
  });
});

function fakeArea(initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  return {
    data,
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (items: Record<string, unknown>) => { Object.assign(data, items); }),
  };
}

describe('createSecretStorage', () => {
  it('saves and removes, and reads back what it wrote', async () => {
    const area = fakeArea();
    const storage = createSecretStorage(area as never);
    await storage.save(scope, 'token', 'abc', 5);
    expect(secretValue(await storage.read(), scope, 'token')).toBe('abc');
    await storage.remove(scope, 'token');
    expect((await storage.read()).items).toEqual([]);
  });

  it('never resolves with the value it saved', async () => {
    const storage = createSecretStorage(fakeArea() as never);
    expect(await storage.save(scope, 'token', 'abc')).toBeUndefined();
    expect(await storage.remove(scope, 'token')).toBeUndefined();
  });

  it('keeps both of two saves that start at the same time', async () => {
    const storage = createSecretStorage(fakeArea() as never);
    await Promise.all([storage.save(scope, 'a', '1'), storage.save(scope, 'b', '2'), storage.save(scope, 'c', '3')]);
    expect((await storage.read()).items.map((i) => i.name).sort()).toEqual(['a', 'b', 'c']);
  });

  it('keeps working after a failed write', async () => {
    const area = fakeArea();
    const storage = createSecretStorage(area as never);
    area.set.mockRejectedValueOnce(new Error('quota'));
    await expect(storage.save(scope, 'a', '1')).rejects.toThrow('quota');
    await storage.save(scope, 'b', '2');
    expect((await storage.read()).items.map((i) => i.name)).toEqual(['b']);
  });

  it('starts empty when storage holds something malformed', async () => {
    const storage = createSecretStorage(fakeArea({ [SECRETS_KEY]: 'garbage' }) as never);
    expect(await storage.read()).toEqual(empty);
  });
});

describe('createSecretResolver', () => {
  const signal = new AbortController().signal;

  it('answers for its own scope and reads storage each time', async () => {
    const storage = createSecretStorage(fakeArea() as never);
    const resolver = createSecretResolver(storage, scope);
    expect(await resolver.resolve({ secret: 'token' }, signal)).toBeUndefined();
    await storage.save(scope, 'token', 'abc');
    expect(await resolver.resolve({ secret: 'token' }, signal)).toBe('abc');
  });

  it('does not answer for another address, account or workspace', async () => {
    const storage = createSecretStorage(fakeArea() as never);
    await storage.save(scope, 'token', 'abc');
    for (const other of [{ ...scope, origin: 'https://evil.test' }, { ...scope, userId: 'u2' }, { ...scope, workspaceId: 'w2' }]) {
      expect(await createSecretResolver(storage, other).resolve({ secret: 'token' }, signal)).toBeUndefined();
    }
  });
});

describe('createEphemeralSecretStorage (SEC-04)', () => {
  it('keeps device secrets in memory only, scopes them, and wipes on clear', async () => {
    const marker = 'ephemeral-device-only-synthetic-01';
    const store = createEphemeralSecretStorage();
    expect(store.storageKind).toBe('ephemeral_memory');
    await store.save(scope, 'token', marker);
    expect(await createSecretResolver(store, scope).resolve({ secret: 'token' }, new AbortController().signal)).toBe(marker);
    expect(await createSecretResolver(store, { ...scope, origin: 'https://other.test' }).resolve({ secret: 'token' }, new AbortController().signal)).toBeUndefined();
    store.clear();
    expect(await store.read()).toEqual({ v: 1, items: [] });
  });
});
