// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVAL_TIMEOUT_MS, DECISION_TYPE, PENDING_KEY, createApprovalPrompt } from './approvalPrompt';

const info = { userId: 'u1', workspaceName: 'Acme', consoleOrigin: 'http://localhost:5174', origin: 'https://api.test', method: 'GET' };
const PREFIX = 'chrome-extension://abc/workbench-approval.html';

function setup() {
  const store: Record<string, unknown> = {};
  let removedListener: (id: number) => void = () => {};
  let n = 0;
  const windows = {
    create: vi.fn(async () => ({ id: 7 })),
    remove: vi.fn(async () => {}),
  };
  const prompt = createApprovalPrompt({
    session: {
      get: async (k: string) => ({ [k]: store[k] }),
      set: async (v: Record<string, unknown>) => { Object.assign(store, v); },
      remove: async (k: string) => { delete store[k]; },
    } as never,
    windows,
    onWindowRemoved: (l) => { removedListener = l; },
    pageUrl: (id) => `${PREFIX}#${id}`,
    newId: () => `id${++n}`,
    now: () => Date.now(),
    setTimeout, clearTimeout,
  });
  const decide = (allow: boolean, sender = { id: 'ext', url: `${PREFIX}#id1` }, id = 'id1') =>
    prompt.handleDecision({ type: DECISION_TYPE, id, allow }, sender, 'ext', PREFIX);
  return { prompt, store, windows, decide, closeWindow: (id: number) => removedListener(id) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('approval prompt', () => {
  it('opens one popup, stores what to show, and resolves on Allow', async () => {
    const { prompt, store, windows, decide } = setup();
    const result = prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    expect(windows.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'popup', url: `${PREFIX}#id1` }));
    expect(store[PENDING_KEY]).toMatchObject({ id: 'id1', origin: 'https://api.test', windowId: 7 });
    expect(decide(true)).toBe(true);
    expect(await result).toBe('approved');
    expect(store[PENDING_KEY]).toBeUndefined();
    expect(windows.remove).toHaveBeenCalledWith(7);
  });

  it('treats Deny and closing the window as a denial', async () => {
    const first = setup();
    const denied = first.prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    first.decide(false);
    expect(await denied).toBe('denied');
    expect(first.windows.remove).not.toHaveBeenCalled();

    const second = setup();
    const closed = second.prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    second.closeWindow(7);
    expect(await closed).toBe('denied');
  });

  it('ignores an unrelated window closing', async () => {
    const { prompt, closeWindow, decide } = setup();
    const result = prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    closeWindow(99);
    decide(true);
    expect(await result).toBe('approved');
  });

  it('times out and closes the window', async () => {
    const { prompt, windows, store } = setup();
    const result = prompt.request(info);
    await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS);
    expect(await result).toBe('timeout');
    expect(windows.remove).toHaveBeenCalledWith(7);
    expect(store[PENDING_KEY]).toBeUndefined();
  });

  it('answers busy while another prompt is open', async () => {
    const { prompt, decide } = setup();
    const first = prompt.request(info);
    expect(await prompt.request(info)).toBe('busy');
    await vi.advanceTimersByTimeAsync(0);
    decide(true);
    expect(await first).toBe('approved');
    const again = prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    expect(await Promise.race([again, Promise.resolve('open')])).toBe('open');
  });

  it('ignores a stale id, a wrong sender, another extension and malformed messages', async () => {
    const { prompt, decide } = setup();
    const result = prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    expect(decide(true, { id: 'ext', url: `${PREFIX}#id1` }, 'old')).toBe(false);
    expect(decide(true, { id: 'ext', url: 'https://evil.test/' })).toBe(false);
    expect(decide(true, { id: 'other', url: `${PREFIX}#id1` })).toBe(false);
    expect(prompt.handleDecision({ type: DECISION_TYPE, id: 'id1', allow: 'yes' }, { id: 'ext', url: PREFIX }, 'ext', PREFIX)).toBe(false);
    expect(prompt.handleDecision(null, { id: 'ext', url: PREFIX }, 'ext', PREFIX)).toBe(false);
    expect(prompt.handleDecision({ type: 'OTHER' }, { id: 'ext', url: PREFIX }, 'ext', PREFIX)).toBe(false);
    decide(false);
    expect(await result).toBe('denied');
  });

  it('cancel ends a waiting prompt, closes its window, and a late decision does nothing', async () => {
    const { prompt, decide, windows } = setup();
    const result = prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    prompt.cancel();
    expect(await result).toBe('denied');
    expect(windows.remove).toHaveBeenCalledWith(7);
    expect(decide(true)).toBe(false);
  });

  it('denies when the window cannot be opened', async () => {
    const { prompt, windows } = setup();
    windows.create.mockRejectedValue(new Error('no window'));
    const result = prompt.request(info);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toBe('denied');
  });
});
