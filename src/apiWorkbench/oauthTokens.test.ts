import { describe, expect, it, vi } from 'vitest';
import {
  createTokenStorage, listTokens, MAX_OAUTH_TOKENS, OAUTH_TOKENS_KEY, parseTokens, tokenFor, withoutToken, withToken,
  type StoredToken, type TokenScope, type TokenStore,
} from './oauthTokens';

// WB-EXE-05
const scope: TokenScope = { userId: 'u1', workspaceId: 'w1', origin: 'https://api.test', settingsKey: 'key-a' };
const token = (over: Partial<StoredToken> = {}): StoredToken => ({
  ...scope, tokenOrigin: 'https://auth.test', grant: 'client_credentials', accessToken: 'access-1', obtainedAt: 1000, usableUntil: 5000, ...over,
});
const empty: TokenStore = { v: 1, items: [] };

describe('parseTokens', () => {
  it('treats anything malformed as empty', () => {
    for (const bad of [undefined, null, 'x', 1, [], {}, { v: 2, items: [] }, { v: 1 }, { v: 1, items: 'no' }]) {
      expect(parseTokens(bad)).toEqual(empty);
    }
  });

  it('keeps a token of the password grant', () => {
    expect(parseTokens({ v: 1, items: [{ ...token(), grant: 'password' }] }).items).toHaveLength(1);
  });

  it('skips items that are not valid and keeps the rest', () => {
    const good = token();
    const store = parseTokens({ v: 1, items: [
      good, null, 'x', { ...good, userId: '' }, { ...good, workspaceId: 1 }, { ...good, origin: 'https://api.test/path' },
      { ...good, tokenOrigin: 'ftp://x.test' }, { ...good, settingsKey: '' }, { ...good, grant: 'implicit' },
      { ...good, accessToken: '' }, { ...good, accessToken: 'x'.repeat(8193) }, { ...good, refreshToken: '' },
      { ...good, obtainedAt: '1' }, { ...good, obtainedAt: Number.NaN }, { ...good, usableUntil: undefined }, { ...good, usableUntil: '5' },
      { ...good, scope: 5 }, { ...good, settingsKey: 'key-b', refreshToken: 'r', scope: 'read', usableUntil: null },
    ] });
    expect(store.items.map((i) => i.settingsKey)).toEqual(['key-a', 'key-b']);
    expect(store.items[1]).toMatchObject({ refreshToken: 'r', scope: 'read', usableUntil: null });
  });

  it('keeps only the newest items beyond the cap', () => {
    const items = Array.from({ length: MAX_OAUTH_TOKENS + 5 }, (_, i) => token({ settingsKey: `k${i}` }));
    const store = parseTokens({ v: 1, items });
    expect(store.items).toHaveLength(MAX_OAUTH_TOKENS);
    expect(store.items[0]!.settingsKey).toBe('k5');
  });
});

describe('withToken, withoutToken and tokenFor', () => {
  it('replaces the token for the same scope instead of adding another', () => {
    const two = withToken(withToken(empty, token({ accessToken: 'first' })), token({ accessToken: 'second' }));
    expect(two.items).toHaveLength(1);
    expect(tokenFor(two, scope)?.accessToken).toBe('second');
  });

  it('keeps a token apart by account, workspace, API origin and settings', () => {
    const store = withToken(empty, token());
    for (const change of [{ userId: 'u2' }, { workspaceId: 'w2' }, { origin: 'https://other.test' }, { settingsKey: 'key-b' }]) {
      expect(tokenFor(store, { ...scope, ...change })).toBeUndefined();
    }
    expect(tokenFor(store, scope)?.accessToken).toBe('access-1');
  });

  it('refuses a bad origin or a token of the wrong size', () => {
    expect(() => withToken(empty, token({ origin: 'https://api.test/x' }))).toThrow(TypeError);
    expect(() => withToken(empty, token({ tokenOrigin: 'file:///x' }))).toThrow(TypeError);
    expect(() => withToken(empty, token({ accessToken: '' }))).toThrow(RangeError);
    expect(() => withToken(empty, token({ refreshToken: 'x'.repeat(8193) }))).toThrow(RangeError);
  });

  it('drops the oldest token when the list is full', () => {
    let store = empty;
    for (let i = 0; i <= MAX_OAUTH_TOKENS; i++) store = withToken(store, token({ settingsKey: `k${i}` }));
    expect(store.items).toHaveLength(MAX_OAUTH_TOKENS);
    expect(tokenFor(store, { ...scope, settingsKey: 'k0' })).toBeUndefined();
    expect(tokenFor(store, { ...scope, settingsKey: `k${MAX_OAUTH_TOKENS}` })).toBeDefined();
  });

  it('removes only the token with that scope', () => {
    const store = withToken(withToken(empty, token()), token({ settingsKey: 'key-b' }));
    expect(withoutToken(store, scope).items.map((i) => i.settingsKey)).toEqual(['key-b']);
  });
});

describe('listTokens', () => {
  it('lists only this account, newest first, and never carries a token', () => {
    let store = withToken(empty, token({ settingsKey: 'old', obtainedAt: 1, accessToken: 'secret-access', refreshToken: 'secret-refresh' }));
    store = withToken(store, token({ settingsKey: 'new', obtainedAt: 9, scope: 'read' }));
    store = withToken(store, token({ userId: 'u2', settingsKey: 'theirs' }));
    const list = listTokens(store, 'u1');
    expect(list.map((i) => i.settingsKey)).toEqual(['new', 'old']);
    expect(list[1]).toMatchObject({ hasRefreshToken: true });
    expect(list[0]).toMatchObject({ hasRefreshToken: false, scope: 'read' });
    expect(JSON.stringify(list)).not.toContain('secret-access');
    expect(JSON.stringify(list)).not.toContain('secret-refresh');
    expect(JSON.stringify(list)).not.toContain('access-1');
  });
});

describe('createTokenStorage', () => {
  function area(initial?: unknown) {
    let stored: unknown = initial;
    return {
      get: vi.fn(async () => (stored === undefined ? {} : { [OAUTH_TOKENS_KEY]: stored })),
      set: vi.fn(async (items: Record<string, unknown>) => { stored = items[OAUTH_TOKENS_KEY]; }),
    };
  }

  it('reads an empty or malformed store as empty', async () => {
    expect(await createTokenStorage(area()).read()).toEqual(empty);
    expect(await createTokenStorage(area({ nonsense: true })).read()).toEqual(empty);
  });

  it('saves, reads back and removes a token, without returning it from save', async () => {
    const storage = createTokenStorage(area());
    await expect(storage.save(token())).resolves.toBeUndefined();
    expect(tokenFor(await storage.read(), scope)?.accessToken).toBe('access-1');
    await storage.remove(scope);
    expect((await storage.read()).items).toEqual([]);
  });

  it('keeps two quick saves apart instead of overwriting one with the other', async () => {
    const storage = createTokenStorage(area());
    await Promise.all([storage.save(token({ settingsKey: 'a' })), storage.save(token({ settingsKey: 'b' })), storage.save(token({ settingsKey: 'c' }))]);
    expect((await storage.read()).items.map((i) => i.settingsKey).sort()).toEqual(['a', 'b', 'c']);
  });

  it('carries on after a failed write', async () => {
    const failing = area();
    failing.set.mockRejectedValueOnce(new Error('quota'));
    const storage = createTokenStorage(failing);
    await expect(storage.save(token())).rejects.toThrow('quota');
    await storage.save(token({ settingsKey: 'next' }));
    expect((await storage.read()).items.map((i) => i.settingsKey)).toEqual(['next']);
  });
});

describe('where tokens are kept', () => {
  it('uses memory-only session storage by default, never the profile on disk', async () => {
    const session = { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) };
    const local = { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) };
    vi.stubGlobal('chrome', { storage: { session, local } });
    try {
      const storage = createTokenStorage();
      await storage.save(token());
      expect(session.set).toHaveBeenCalled();
      expect(local.get).not.toHaveBeenCalled();
      expect(local.set).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
