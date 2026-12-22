import { describe, expect, it, vi } from 'vitest';
import { createOAuthPrompt, OAUTH_PENDING_KEY, OAUTH_PENDING_MS, readPendingOAuth, type OAuthPromptRequest, type PendingOAuth } from './oauthPrompt';

// WB-EXE-05
const settings = {
  grant: 'authorization_code', tokenUrl: 'https://auth.test/token', authUrl: 'https://auth.test/authorize', clientId: 'workbench',
  clientSecret: null, scopes: 'openid', audience: '', clientAuth: 'body',
} as const;
const info: OAuthPromptRequest = {
  userId: 'u1', workspaceId: 'w1', workspaceName: 'Acme', consoleOrigin: 'http://localhost:5174', apiOrigin: 'https://api.test',
  settings, state: 'state-1', verifier: 'verifier-1', authorizeUrl: 'https://auth.test/authorize?x=1', redirectUri: 'https://abc.chromiumapp.org/workbench-oauth',
};
const stored = (over: Partial<PendingOAuth> = {}): PendingOAuth => ({ ...info, id: 'p1', expiresAt: 10_000, ...over });

describe('readPendingOAuth', () => {
  it('reads a complete, unexpired entry, and only for the id asked', () => {
    expect(readPendingOAuth(stored(), 1000)).toEqual(stored());
    expect(readPendingOAuth(stored(), 1000, 'p1')).toEqual(stored());
    expect(readPendingOAuth(stored(), 1000, 'other')).toBeNull();
  });

  it('refuses an expired, incomplete or malformed entry', () => {
    for (const bad of [
      null, undefined, 'x', 5, [], stored({ expiresAt: 999 }), stored({ id: '' }), stored({ state: '' }), stored({ verifier: '' }),
      stored({ redirectUri: '' }), { ...stored(), expiresAt: '10' }, { ...stored(), windowId: 'w' },
      { ...stored(), settings: { ...settings, clientSecret: 'abc' } }, { ...stored(), settings: undefined },
      { ...stored(), settings: { ...settings, extra: 1 } },
    ]) expect(readPendingOAuth(bad, 1000)).toBeNull();
  });
});

describe('readPendingOAuth: password grant', () => {
  const password = { ...settings, grant: 'password', authUrl: '' } as const;
  const entry = (over: object = {}) => ({ ...stored(), settings: password, state: '', verifier: '', authorizeUrl: '', redirectUri: '', ...over });

  it('reads an entry that has no state, verifier or addresses, which only this grant may leave empty', () => {
    expect(readPendingOAuth(entry(), 1000, 'p1')).toMatchObject({ settings: password });
    expect(readPendingOAuth({ ...entry(), settings, state: '' }, 1000)).toBeNull();
  });

  it('still needs the account, workspace and API of the entry, and refuses non-text values', () => {
    expect(readPendingOAuth(entry({ apiOrigin: '' }), 1000)).toBeNull();
    expect(readPendingOAuth(entry({ state: 5 }), 1000)).toBeNull();
  });

  it('opens the window for it and stores no user name or password field', async () => {
    const { prompt, data } = setup();
    await expect(prompt.open(entry() as never)).resolves.toBe('opened');
    expect(Object.keys(data[OAUTH_PENDING_KEY] as object).sort()).toEqual(
      ['apiOrigin', 'authorizeUrl', 'consoleOrigin', 'expiresAt', 'id', 'redirectUri', 'settings', 'state', 'userId', 'verifier', 'windowId', 'workspaceId', 'workspaceName'],
    );
  });
});

function setup(over: { windowId?: number | undefined; getFails?: boolean } = {}) {
  const data: Record<string, unknown> = {};
  const session = {
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (items: Record<string, unknown>) => { Object.assign(data, items); }),
    remove: vi.fn(async (key: string) => { delete data[key]; }),
  };
  const windows = {
    create: vi.fn(async () => ('windowId' in over ? (over.windowId === undefined ? {} : { id: over.windowId }) : { id: 7 })),
    get: vi.fn(async () => { if (over.getFails) throw new Error('gone'); return {}; }),
    remove: vi.fn(async () => undefined),
  };
  let n = 0;
  const prompt = createOAuthPrompt({ session: session as never, windows, pageUrl: (id) => `chrome-extension://x/workbench-approval.html#oauth:${id}`, newId: () => `id${++n}`, now: () => 1000 });
  return { prompt, data, session, windows };
}

describe('createOAuthPrompt', () => {
  it('stores the pending entry, opens the window for it and remembers the window', async () => {
    const { prompt, data, windows } = setup();
    await expect(prompt.open(info)).resolves.toBe('opened');
    expect(windows.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'chrome-extension://x/workbench-approval.html#oauth:id1', type: 'popup' }));
    expect(data[OAUTH_PENDING_KEY]).toMatchObject({ id: 'id1', windowId: 7, state: 'state-1', verifier: 'verifier-1', expiresAt: 1000 + OAUTH_PENDING_MS });
    expect((await prompt.readPending('id1'))?.apiOrigin).toBe('https://api.test');
  });

  it('is busy while a live window is open, and takes over when the window is gone', async () => {
    const live = setup();
    await live.prompt.open(info);
    await expect(live.prompt.open(info)).resolves.toBe('busy');

    const gone = setup({ getFails: true });
    await gone.prompt.open(info);
    await expect(gone.prompt.open(info)).resolves.toBe('opened');
  });

  it('is busy when two requests arrive in the same tick', async () => {
    const { prompt, windows } = setup();
    const results = await Promise.all([prompt.open(info), prompt.open(info)]);
    expect(results.sort()).toEqual(['busy', 'opened']);
    expect(windows.create).toHaveBeenCalledTimes(1);
  });

  it('drops the entry and says busy when the window cannot be opened', async () => {
    const { prompt, data } = setup({ windowId: undefined });
    await expect(prompt.open(info)).resolves.toBe('busy');
    expect(data[OAUTH_PENDING_KEY]).toBeUndefined();
  });

  it('finish removes the entry and closes the window, unless the person already did', async () => {
    const a = setup();
    await a.prompt.open(info);
    await a.prompt.finish('id1');
    expect(a.data[OAUTH_PENDING_KEY]).toBeUndefined();
    expect(a.windows.remove).toHaveBeenCalledWith(7);

    const b = setup();
    await b.prompt.open(info);
    await b.prompt.finish('id1', false);
    expect(b.windows.remove).not.toHaveBeenCalled();
  });

  it('ends the entry when its window closes, and leaves another window\'s entry alone', async () => {
    const { prompt, data } = setup();
    await prompt.open(info);
    await prompt.windowClosed(99);
    expect(data[OAUTH_PENDING_KEY]).toBeDefined();
    await prompt.windowClosed(7);
    expect(data[OAUTH_PENDING_KEY]).toBeUndefined();
  });
});
