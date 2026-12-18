import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveSessionService } from '../liveSessionService';
import { MockSessionService } from '../mockSessionService';

type Listener = (msg: unknown, sender?: unknown) => void;
const listeners: Listener[] = [];
const sendMessage = vi.fn();

beforeEach(() => {
  listeners.length = 0;
  sendMessage.mockReset().mockResolvedValue({ ok: true });
  (globalThis as any).chrome = {
    storage: { local: { get: async () => ({ 'bhramastra:liveCapture': { tabId: 7 } }) } },
    runtime: { onMessage: { addListener: (l: Listener) => listeners.push(l), removeListener: (l: Listener) => { listeners.splice(listeners.indexOf(l), 1); } } },
    tabs: { sendMessage },
  };
});
afterEach(() => { vi.useRealTimers(); });

const picked = { selector: '#t', source: 'native', columns: [], samples: [], partial: { virtualized: false, paginated: false }, locale: 'en-US', warnings: [] };

describe('LiveSessionService.pickTable', () => {
  it('asks the content script and resolves with the picked table and its frame', async () => {
    const p = new LiveSessionService().pickTable({ manual: true });
    await vi.waitFor(() => expect(listeners).toHaveLength(1));
    expect(sendMessage).toHaveBeenCalledWith(7, { type: 'BHRAMASTRA_ENTER_TABLE_PICKER', manual: true });
    listeners[0]!({ type: 'BHRAMASTRA_TABLE_PICKED', picked }, { tab: { id: 7 }, frameId: 3 });
    await expect(p).resolves.toMatchObject({ selector: '#t', sourceTabId: 7, sourceFrameId: 3 });
    expect(listeners).toHaveLength(0);
  });

  it('omits manual unless asked', async () => {
    void new LiveSessionService().pickTable().catch(() => {});
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(sendMessage.mock.calls[0]![1]).toEqual({ type: 'BHRAMASTRA_ENTER_TABLE_PICKER' });
  });

  it('rejects with the content script error', async () => {
    const p = new LiveSessionService().pickTable();
    await vi.waitFor(() => expect(listeners).toHaveLength(1));
    listeners[0]!({ type: 'BHRAMASTRA_TABLE_PICKED', error: "Couldn't read a table here." });
    await expect(p).rejects.toThrow("Couldn't read a table here.");
  });

  it('says "No table picked" after 15 seconds and never returns mock data', async () => {
    vi.useFakeTimers();
    const p = new LiveSessionService().pickTable();
    const assertion = expect(p).rejects.toThrow('No table picked');
    await vi.advanceTimersByTimeAsync(15_001);
    await assertion;
    expect(listeners).toHaveLength(0);
    expect(sendMessage).toHaveBeenCalledWith(7, { type: 'BHRAMASTRA_CANCEL_TABLE_PICKER' });
  });

  it('rejects when the page cannot be reached', async () => {
    sendMessage.mockRejectedValue(new Error('no receiver'));
    await expect(new LiveSessionService().pickTable()).rejects.toThrow('No table picked');
  });
});

describe('MockSessionService.pickTable', () => {
  it('is deterministic', async () => {
    const s = new MockSessionService();
    expect(await s.pickTable()).toEqual(await s.pickTable());
    expect((await s.pickTable()).columns.map((c) => c.name)).toEqual(['Invoice', 'Customer', 'Status']);
  });
});
