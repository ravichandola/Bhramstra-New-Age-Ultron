// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { SECRET_PENDING_KEY, SECRET_PENDING_MS, createSecretPrompt, readPendingSecret, type PendingSecret } from './secretPrompt';

const info = {
  userId: 'u1', workspaceId: 'w1', workspaceName: 'Acme', consoleOrigin: 'http://localhost:5174',
  origin: 'https://api.test', name: 'token',
};

function setup(over: { create?: () => Promise<{ id?: number } | undefined>; get?: () => Promise<unknown> } = {}) {
  const data: Record<string, unknown> = {};
  let now = 1_000;
  let n = 0;
  const windows = {
    create: vi.fn(over.create ?? (async () => ({ id: 7 }))),
    get: vi.fn(over.get ?? (async () => ({ id: 7 }))),
    remove: vi.fn(async (_id: number) => undefined),
  };
  const session = {
    get: vi.fn(async (key: string) => ({ [key]: data[key] })),
    set: vi.fn(async (items: Record<string, unknown>) => { Object.assign(data, items); }),
    remove: vi.fn(async (key: string) => { delete data[key]; }),
  };
  const prompt = createSecretPrompt({
    session: session as never, windows, pageUrl: (id) => `chrome-extension://x/page.html#secret:${id}`,
    newId: () => `id${++n}`, now: () => now,
  });
  return { prompt, data, windows, session, advance: (ms: number) => { now += ms; } };
}

describe('readPendingSecret', () => {
  const pending: PendingSecret = { ...info, id: 'id1', expiresAt: 5_000 };
  it('accepts a complete, live entry, and the id when one is asked for', () => {
    expect(readPendingSecret(pending, 1_000)).toEqual(pending);
    expect(readPendingSecret(pending, 1_000, 'id1')).toEqual(pending);
    expect(readPendingSecret(pending, 1_000, 'other')).toBeNull();
  });
  it('refuses an expired, incomplete or malformed entry', () => {
    expect(readPendingSecret(pending, 5_000)).toBeNull();
    expect(readPendingSecret({ ...pending, name: '' }, 1_000)).toBeNull();
    expect(readPendingSecret({ ...pending, origin: 5 }, 1_000)).toBeNull();
    expect(readPendingSecret({ ...pending, windowId: 'x' }, 1_000)).toBeNull();
    expect(readPendingSecret(undefined, 1_000)).toBeNull();
    expect(readPendingSecret('x', 1_000)).toBeNull();
  });
});

describe('secret prompt', () => {
  it('opens one window, with the entry in session storage and the window id recorded', async () => {
    const ctx = setup();
    expect(await ctx.prompt.open(info)).toBe('opened');
    expect(ctx.windows.create).toHaveBeenCalledWith(expect.objectContaining({ url: 'chrome-extension://x/page.html#secret:id1', type: 'popup' }));
    expect(ctx.data[SECRET_PENDING_KEY]).toMatchObject({ ...info, id: 'id1', windowId: 7, expiresAt: 1_000 + SECRET_PENDING_MS });
  });

  it('is busy while a window is open, and for a second request in the same moment', async () => {
    const ctx = setup();
    const [a, b] = await Promise.all([ctx.prompt.open(info), ctx.prompt.open(info)]);
    expect([a, b].sort()).toEqual(['busy', 'opened']);
    expect(await ctx.prompt.open(info)).toBe('busy');
    expect(ctx.windows.create).toHaveBeenCalledOnce();
  });

  it('opens again when the earlier window is gone, or the entry expired', async () => {
    const gone = setup({ get: async () => { throw new Error('No window with id'); } });
    expect(await gone.prompt.open(info)).toBe('opened');
    expect(await gone.prompt.open(info)).toBe('opened');

    const stale = setup();
    expect(await stale.prompt.open(info)).toBe('opened');
    stale.advance(SECRET_PENDING_MS + 1);
    expect(await stale.prompt.open(info)).toBe('opened');
    expect(stale.windows.create).toHaveBeenCalledTimes(2);
  });

  it('leaves nothing behind when the window cannot be created', async () => {
    const fails = setup({ create: async () => { throw new Error('no windows'); } });
    expect(await fails.prompt.open(info)).toBe('busy');
    expect(fails.data[SECRET_PENDING_KEY]).toBeUndefined();
    const noId = setup({ create: async () => undefined });
    expect(await noId.prompt.open(info)).toBe('busy');
    expect(noId.data[SECRET_PENDING_KEY]).toBeUndefined();
  });

  it('reads the pending entry by id, and finishing removes it and closes the window', async () => {
    const ctx = setup();
    await ctx.prompt.open(info);
    expect(await ctx.prompt.readPending('id1')).toMatchObject({ name: 'token' });
    expect(await ctx.prompt.readPending('nope')).toBeNull();
    await ctx.prompt.finish('id1');
    expect(ctx.data[SECRET_PENDING_KEY]).toBeUndefined();
    expect(ctx.windows.remove).toHaveBeenCalledWith(7);
  });

  it('does not close a window the person already closed', async () => {
    const ctx = setup();
    await ctx.prompt.open(info);
    await ctx.prompt.finish('id1', false);
    expect(ctx.windows.remove).not.toHaveBeenCalled();
  });

  it('forgets the entry when its window closes, and ignores other windows', async () => {
    const ctx = setup();
    await ctx.prompt.open(info);
    await ctx.prompt.windowClosed(99);
    expect(ctx.data[SECRET_PENDING_KEY]).toBeDefined();
    await ctx.prompt.windowClosed(7);
    expect(ctx.data[SECRET_PENDING_KEY]).toBeUndefined();
  });
});
