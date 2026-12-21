// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { SECRET_REMOVE_TYPE, SECRET_SAVE_TYPE, createSecretExternalListener, handleSecretRemove, handleSecretSave } from './secretBridge';
import { createSecretStorage, secretValue } from './secretStore';
import type { PendingSecret } from './secretPrompt';

const origin = 'http://localhost:5174';
const userId = '01c46c0c-20f5-40b9-a7a9-ac121130ef71';
const workspaceId = '0bc18ecb-f7a1-4011-8b22-cf93cc54fdd6';
const sender = { origin, frameId: 0 };
const api = 'https://api.test';
const canary = 'canary-Value-123';

function setup(over: { userId?: string | null; enabled?: boolean; open?: 'opened' | 'busy'; pending?: PendingSecret | null } = {}) {
  const data: Record<string, unknown> = {};
  const secrets = createSecretStorage({
    get: async (key: string) => ({ [key]: data[key] }),
    set: async (items: Record<string, unknown>) => { Object.assign(data, items); },
  } as never);
  const access = {
    currentUserId: vi.fn(async () => ('userId' in over ? over.userId ?? null : userId)),
    workspaces: vi.fn(async () => [{ id: workspaceId, name: 'Acme', signInAllowed: true }]),
    workspaceEnabled: vi.fn(async () => over.enabled ?? true),
  };
  const approvals = { read: vi.fn(), approve: vi.fn(async () => undefined) };
  const pending: PendingSecret | null = 'pending' in over ? over.pending ?? null : {
    id: 'p1', userId, workspaceId, workspaceName: 'Acme', consoleOrigin: origin, origin: api, name: 'token', expiresAt: 9e12, windowId: 3,
  };
  const prompt = {
    open: vi.fn(async (_info: unknown) => over.open ?? 'opened'),
    readPending: vi.fn(async (id?: string) => (pending && (id === undefined || id === pending.id) ? pending : null)),
    finish: vi.fn(async (_id: string) => undefined),
    windowClosed: vi.fn(),
  };
  const deps = { origin, access, secrets, approvals: approvals as never, prompt: prompt as never };
  return { deps, access, secrets, approvals, prompt, data, listener: createSecretExternalListener(deps) };
}

const status = (over: object = {}) => ({
  type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS', version: 1, userId, workspaceId, origin: api, names: ['token', 'api_key'], ...over,
});
const setupMsg = (over: object = {}) => ({
  type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP', version: 1, userId, workspaceId, origin: api, name: 'token', ...over,
});

function ask(ctx: ReturnType<typeof setup>, message: unknown, ...rest: [from?: object | undefined]) {
  const from = rest.length ? rest[0] : sender;
  return new Promise<{ handled: boolean; reply?: any }>((resolve) => {
    const handled = ctx.listener(message, from as never, (reply) => resolve({ handled: true, reply }));
    if (!handled) resolve({ handled: false });
  });
}

describe('secret status', () => {
  it('names only the secrets that are set for this address', async () => {
    const ctx = setup();
    await ctx.secrets.save({ userId, workspaceId, origin: api }, 'token', canary);
    await ctx.secrets.save({ userId, workspaceId, origin: 'https://other.test' }, 'api_key', canary);
    const { reply } = await ask(ctx, status());
    expect(reply).toEqual({ type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS_RESULT', version: 1, status: 'ready', set: ['token'] });
    expect(JSON.stringify(reply)).not.toContain(canary);
  });

  it.each([
    ['signed out', { userId: null }, 'sign_in_required'],
    ['another account', { userId: '2c2c2080-e38b-4e58-a38e-b131dc1d7d6d' }, 'account_mismatch'],
    ['the switch off', { enabled: false }, 'workspace_unavailable'],
  ])('reports %s and names nothing', async (_label, over, expected) => {
    const ctx = setup(over);
    await ctx.secrets.save({ userId, workspaceId, origin: api }, 'token', canary);
    const { reply } = await ask(ctx, status());
    expect(reply).toMatchObject({ status: expected, set: [] });
  });

  it('answers incompatible for another bridge version, and check_failed when the checks throw', async () => {
    const ctx = setup();
    expect((await ask(ctx, status({ version: 2 }))).reply).toMatchObject({ status: 'incompatible', set: [] });
    ctx.access.currentUserId.mockRejectedValue(new Error('offline'));
    expect((await ask(ctx, status())).reply).toMatchObject({ status: 'check_failed', set: [] });
  });

  it('ignores messages from anywhere but the Console, and anything that is not a secret message', async () => {
    const ctx = setup();
    expect((await ask(ctx, status(), { origin: 'https://evil.test', frameId: 0 })).handled).toBe(false);
    expect((await ask(ctx, status(), { origin, frameId: 1 })).handled).toBe(false);
    expect((await ask(ctx, status(), { origin, frameId: 0, id: 'other-extension' })).handled).toBe(false);
    expect((await ask(ctx, status(), undefined)).handled).toBe(false);
    expect((await ask(ctx, { type: 'OTHER' })).handled).toBe(false);
    expect((await ask(ctx, status({ origin: 'https://api.test/path' }))).handled).toBe(false);
    expect((await ask(ctx, status({ value: canary }))).handled).toBe(false);
  });
});

describe('secret setup', () => {
  it('opens the window for this account, workspace, address and name', async () => {
    const ctx = setup();
    const { reply } = await ask(ctx, setupMsg());
    expect(reply).toEqual({ type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP_RESULT', version: 1, status: 'opened' });
    expect(ctx.prompt.open).toHaveBeenCalledWith({
      userId, workspaceId, workspaceName: 'Acme', consoleOrigin: origin, origin: api, name: 'token',
    });
  });

  it('says busy when a window is open, and does not open one for the wrong account or a disabled workspace', async () => {
    expect((await ask(setup({ open: 'busy' }), setupMsg())).reply).toMatchObject({ status: 'busy' });
    const wrong = setup({ userId: '2c2c2080-e38b-4e58-a38e-b131dc1d7d6d' });
    expect((await ask(wrong, setupMsg())).reply).toMatchObject({ status: 'account_mismatch' });
    expect(wrong.prompt.open).not.toHaveBeenCalled();
    const off = setup({ enabled: false });
    expect((await ask(off, setupMsg())).reply).toMatchObject({ status: 'workspace_unavailable' });
    expect(off.prompt.open).not.toHaveBeenCalled();
  });

  it('refuses a message that carries a value', async () => {
    const ctx = setup();
    expect((await ask(ctx, setupMsg({ value: canary }))).handled).toBe(false);
    expect(ctx.prompt.open).not.toHaveBeenCalled();
  });
});

describe('saving the typed value', () => {
  const page = 'chrome-extension://abc/workbench-approval.html#secret:p1';
  const pageSender = { id: 'abc', url: page };
  const save = (ctx: ReturnType<typeof setup>, message: unknown, from: { id?: string; url?: string } = pageSender) =>
    new Promise<{ handled: boolean; ok?: boolean }>((resolve) => {
      const handled = handleSecretSave(message, from, 'abc', 'chrome-extension://abc/workbench-approval.html', ctx.deps, (ok) => resolve({ handled: true, ok }));
      if (!handled) resolve({ handled: false });
    });
  const message = (over: object = {}) => ({ type: SECRET_SAVE_TYPE, id: 'p1', value: canary, ...over });

  it('stores the value for what the pending entry says, approves the address, closes the window, and replies without the value', async () => {
    const ctx = setup();
    const result = await save(ctx, message());
    expect(result).toEqual({ handled: true, ok: true });
    expect(secretValue(await ctx.secrets.read(), { userId, workspaceId, origin: api }, 'token')).toBe(canary);
    expect(ctx.approvals.approve).toHaveBeenCalledWith(userId, api);
    expect(ctx.prompt.finish).toHaveBeenCalledWith('p1');
    expect(JSON.stringify(result)).not.toContain(canary);
  });

  it('ignores the page choosing another name, address or account', async () => {
    const ctx = setup();
    await save(ctx, message({ name: 'other', origin: 'https://evil.test', userId: 'x', workspaceId: 'y' }));
    const store = await ctx.secrets.read();
    expect(store.items).toHaveLength(1);
    expect(store.items[0]).toMatchObject({ name: 'token', origin: api, userId, workspaceId });
  });

  it('is not handled for a sender that is not the extension page, or another message type', async () => {
    const ctx = setup();
    expect((await save(ctx, message(), { id: 'abc', url: 'https://evil.test/' })).handled).toBe(false);
    expect((await save(ctx, message(), { id: 'other', url: page })).handled).toBe(false);
    expect((await save(ctx, message(), { id: 'abc' })).handled).toBe(false);
    expect((await save(ctx, { type: 'OTHER' })).handled).toBe(false);
    expect((await save(ctx, null)).handled).toBe(false);
    expect((await save(ctx, message({ id: 5 }))).handled).toBe(false);
    expect((await ctx.secrets.read()).items).toEqual([]);
  });

  it.each([
    ['an unknown or expired entry', { pending: null }, message()],
    ['another entry id', {}, message({ id: 'p2' })],
    ['an empty value', {}, message({ value: '' })],
    ['a value that is not text', {}, message({ value: 5 })],
    ['an oversize value', {}, message({ value: 'x'.repeat(8 * 1024 + 1) })],
    ['another account signed in meanwhile', { userId: '2c2c2080-e38b-4e58-a38e-b131dc1d7d6d' }, message()],
    ['the switch turned off meanwhile', { enabled: false }, message()],
  ])('saves nothing for %s', async (_label, over, msg) => {
    const ctx = setup(over as never);
    expect(await save(ctx, msg)).toEqual({ handled: true, ok: false });
    expect((await ctx.secrets.read()).items).toEqual([]);
    expect(ctx.approvals.approve).not.toHaveBeenCalled();
  });

  it('replies not ok when storage fails', async () => {
    const ctx = setup();
    vi.spyOn(ctx.secrets, 'save').mockRejectedValue(new Error('quota'));
    expect(await save(ctx, message())).toEqual({ handled: true, ok: false });
    expect(ctx.approvals.approve).not.toHaveBeenCalled();
  });
});

describe('removing a secret', () => {
  const page = 'chrome-extension://abc/workbench-approval.html';
  const remove = (message: unknown, from: object, deps: { currentUserId(): Promise<string | null>; remove: (s: never, n: string) => Promise<unknown> }) =>
    new Promise<{ handled: boolean; ok?: boolean }>((resolve) => {
      const handled = handleSecretRemove(message, from as never, 'abc', page, deps as never, (ok) => resolve({ handled: true, ok }));
      if (!handled) resolve({ handled: false });
    });
  const msg = { type: SECRET_REMOVE_TYPE, workspaceId, origin: api, name: 'token' };

  it('removes for the account the session has, whatever the message says', async () => {
    const removeFn = vi.fn(async () => undefined);
    const result = await remove({ ...msg, userId: 'someone-else' }, { id: 'abc', url: page }, { currentUserId: async () => userId, remove: removeFn });
    expect(result).toEqual({ handled: true, ok: true });
    expect(removeFn).toHaveBeenCalledWith({ userId, workspaceId, origin: api }, 'token');
  });

  it('refuses other senders and bad names, and reports signed out or a failure', async () => {
    const removeFn = vi.fn(async () => undefined);
    const deps = { currentUserId: async () => userId, remove: removeFn };
    expect((await remove(msg, { id: 'abc', url: 'https://evil.test/' }, deps)).handled).toBe(false);
    expect((await remove({ ...msg, name: 'Token' }, { id: 'abc', url: page }, deps)).handled).toBe(false);
    expect((await remove({ type: 'OTHER' }, { id: 'abc', url: page }, deps)).handled).toBe(false);
    expect(removeFn).not.toHaveBeenCalled();
    expect(await remove(msg, { id: 'abc', url: page }, { ...deps, currentUserId: async () => null })).toEqual({ handled: true, ok: false });
    expect(await remove(msg, { id: 'abc', url: page }, { ...deps, remove: async () => { throw new Error('x'); } })).toEqual({ handled: true, ok: false });
  });
});

