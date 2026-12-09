import { describe, expect, it, vi } from 'vitest';
import { closeTestWindow, normalizeTargetUrl, openTestWindow, type WindowsApi } from '../testWindow';

describe('normalizeTargetUrl', () => {
  it('adds https to a bare host and keeps explicit http(s)', () => {
    expect(normalizeTargetUrl(' app.example.com/login ')).toBe('https://app.example.com/login');
    expect(normalizeTargetUrl('http://localhost:3000')).toBe('http://localhost:3000/');
  });
  it('rejects empty, unparseable and non-web addresses', () => {
    expect(() => normalizeTargetUrl('  ')).toThrow(/Enter the address/);
    expect(() => normalizeTargetUrl('chrome://settings')).toThrow(/http and https/);
    expect(() => normalizeTargetUrl('http://')).toThrow(/not a valid/);
  });
});

function fakeApi(statuses: Array<'loading' | 'complete'>, incognitoAllowed = true, urls?: string[]) {
  const calls: string[] = [];
  const create = vi.fn(async (..._a: unknown[]) => { calls.push('create'); return { id: 7, tabs: [{ id: 42 }] }; });
  const update = vi.fn(async (..._a: unknown[]) => { calls.push('update'); return undefined; });
  const remove = vi.fn(async (..._a: unknown[]) => undefined);
  let i = 0;
  const get = vi.fn(async () => {
    const n = i++;
    return { id: 42, url: urls ? urls[Math.min(n, urls.length - 1)] : 'https://app.test/home', status: statuses[Math.min(n, statuses.length - 1)] };
  });
  const api = { windows: { create, remove }, tabs: { get, update }, extension: { isAllowedIncognitoAccess: async () => incognitoAllowed } } as unknown as WindowsApi;
  return { api, create, remove, update, calls };
}

describe('openTestWindow', () => {
  it('opens a separate focused window and waits for the page to load', async () => {
    const { api, create } = fakeApi(['loading', 'loading', 'complete']);
    const win = await openTestWindow('app.test', api, { pollMs: 1 });
    expect(create).toHaveBeenCalledWith({ url: 'https://app.test/', type: 'normal', focused: true, incognito: true });
    expect(win).toEqual({ windowId: 7, tabId: 42, url: 'https://app.test/home' });
  });

  it('uses the normal profile only when a clean browser is switched off', async () => {
    const { api, create } = fakeApi(['complete']);
    await openTestWindow('app.test', api, { clean: false });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ incognito: false }));
  });

  it('refuses a clean run, without opening anything, when the extension is not allowed in Incognito', async () => {
    const { api, create } = fakeApi(['complete'], false);
    await expect(openTestWindow('app.test', api)).rejects.toThrow(/Allow in Incognito/);
    expect(create).not.toHaveBeenCalled();
  });

  it('starts blank, runs the hook, then navigates, so the debugger sees the first request', async () => {
    const { api, create, update, calls } = fakeApi(['complete', 'complete', 'complete'], true, ['about:blank', 'https://app.test/']);
    const hook = vi.fn(async () => { calls.push('hook'); });
    const win = await openTestWindow('app.test', api, { pollMs: 1, beforeLoad: hook });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ url: 'about:blank' }));
    expect(hook).toHaveBeenCalledWith(42);
    expect(update).toHaveBeenCalledWith(42, { url: 'https://app.test/' });
    expect(calls).toEqual(['create', 'hook', 'update']);
    expect(win.url).toBe('https://app.test/'); // not accepted as loaded while still on about:blank
  });

  it('closes the window and says so when the page never loads', async () => {
    const { api, remove } = fakeApi(['loading']);
    await expect(openTestWindow('app.test', api, { timeoutMs: 20, pollMs: 5 })).rejects.toThrow(/did not finish loading/);
    expect(remove).toHaveBeenCalledWith(7);
  });

  it('ignores a window that is already gone when closing', async () => {
    const { api, remove } = fakeApi(['complete']);
    remove.mockRejectedValueOnce(new Error('No window'));
    await expect(closeTestWindow(7, api)).resolves.toBeUndefined();
  });
});
