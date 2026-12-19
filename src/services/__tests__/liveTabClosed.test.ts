import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../storage/db';
import { LiveSessionService } from '../liveSessionService';

const KEY = 'bhramastra:liveCapture';
let binding: Record<string, unknown> | undefined;
let sent: Array<Record<string, unknown>> = [];
let listener: ((changes: Record<string, { newValue?: unknown }>, area: string) => void) | undefined;
let tabs: Array<{ id: number; url: string; active?: boolean }> = [];
let rebindAnswer: Record<string, unknown> = { ok: true };

const live = (over: Record<string, unknown> = {}) => ({
  recordingId: 's1', tabId: 1, sessionTabIds: [1], allowedOrigin: 'https://shop.test', status: 'recording', ...over,
});

beforeEach(async () => {
  binding = live();
  sent = [];
  listener = undefined;
  rebindAnswer = { ok: true };
  tabs = [{ id: 7, url: 'https://shop.test/cart', active: true }];
  (globalThis as any).chrome = {
    runtime: {
      sendMessage: async (m: Record<string, unknown>) => {
        sent.push(m);
        if (m.type === 'BHRAMASTRA_TAKE_PENDING') return { ok: true, events: [], lostEvents: 0 };
        if (m.type === 'BHRAMASTRA_REBIND_CAPTURE') return rebindAnswer;
        return { ok: true };
      },
    },
    storage: {
      local: { get: async () => (binding ? { [KEY]: binding } : {}), set: async () => {} },
      onChanged: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener: vi.fn() },
    },
    tabs: {
      get: async (id: number) => {
        const tab = tabs.find((t) => t.id === id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        return tab;
      },
      query: async () => tabs.filter((t) => t.active),
    },
  };
  await db.actions.clear();
  await db.sessions.clear();
  await db.sessions.put({ id: 's1', targetId: 't', targetLabel: 'T', origin: 'shop.test', entryRoute: '/', status: 'paused', collector: 'Paused', startedAt: 1, stoppedAt: null, segments: [], gaps: [] } as any);
});

describe('the recorded tab was closed', () => {
  it('tells the panel when the binding is already paused for a closed tab as the panel starts watching', async () => {
    binding = live({ status: 'paused', pausedReason: 'tab-closed', sessionTabIds: [] });
    const onUpdate = vi.fn();
    new LiveSessionService().subscribeActions('s1', onUpdate);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledWith({ tabClosed: true }));
  });

  it('tells the panel when the binding changes while it is watching', async () => {
    const onUpdate = vi.fn();
    new LiveSessionService().subscribeActions('s1', onUpdate);
    await vi.waitFor(() => expect(listener).toBeDefined());
    listener!({ [KEY]: { newValue: live({ status: 'paused', pausedReason: 'tab-closed', sessionTabIds: [] }) } }, 'local');
    expect(onUpdate).toHaveBeenCalledWith({ tabClosed: true });
  });

  it('stays quiet for a live binding, another recording or another storage area', async () => {
    const onUpdate = vi.fn();
    new LiveSessionService().subscribeActions('s1', onUpdate);
    await vi.waitFor(() => expect(listener).toBeDefined());
    listener!({ [KEY]: { newValue: live() } }, 'local');
    listener!({ [KEY]: { newValue: live({ recordingId: 'other', status: 'paused', pausedReason: 'tab-closed' }) } }, 'local');
    listener!({ [KEY]: { newValue: live({ status: 'paused', pausedReason: 'tab-closed' }) } }, 'session');
    expect(onUpdate).not.toHaveBeenCalledWith({ tabClosed: true });
  });
});

describe('Resume after the recorded tab closed', () => {
  it('binds the tab the person is on, then resumes', async () => {
    binding = live({ status: 'paused', pausedReason: 'tab-closed', sessionTabIds: [] });
    const snapshot = await new LiveSessionService().resumeSession('s1');
    expect(snapshot.session?.status).toBe('recording');
    const types = sent.map((m) => m.type);
    expect(types.indexOf('BHRAMASTRA_REBIND_CAPTURE')).toBeGreaterThanOrEqual(0);
    expect(types.indexOf('BHRAMASTRA_REBIND_CAPTURE')).toBeLessThan(types.indexOf('BHRAMASTRA_SET_CAPTURE_STATUS'));
    expect(sent.find((m) => m.type === 'BHRAMASTRA_REBIND_CAPTURE')).toEqual({ type: 'BHRAMASTRA_REBIND_CAPTURE', recordingId: 's1', tabId: 7 });
  });

  it('rebinds when the stored tab no longer exists in the browser (it closed with the browser)', async () => {
    binding = live({ sessionTabIds: [42], tabId: 42 });
    await new LiveSessionService().resumeSession('s1');
    expect(sent.some((m) => m.type === 'BHRAMASTRA_REBIND_CAPTURE')).toBe(true);
  });

  it('does not rebind when a recorded tab is still open', async () => {
    tabs = [{ id: 1, url: 'https://shop.test/', active: true }];
    await new LiveSessionService().resumeSession('s1');
    expect(sent.some((m) => m.type === 'BHRAMASTRA_REBIND_CAPTURE')).toBe(false);
  });

  it('refuses a tab on another site, names the site and stays paused', async () => {
    binding = live({ status: 'paused', pausedReason: 'tab-closed', sessionTabIds: [] });
    rebindAnswer = { ok: false, reason: 'origin', allowedOrigin: 'https://shop.test' };
    tabs = [{ id: 9, url: 'https://elsewhere.test/', active: true }];
    await expect(new LiveSessionService().resumeSession('s1')).rejects.toThrow('Open a page on https://shop.test, then press Resume.');
    expect((await db.sessions.get('s1'))!.status).toBe('paused');
    expect(sent.some((m) => m.type === 'BHRAMASTRA_SET_CAPTURE_STATUS' && m.status === 'recording')).toBe(false);
  });

  it('asks for a web page when there is no tab to record', async () => {
    binding = live({ status: 'paused', pausedReason: 'tab-closed', sessionTabIds: [] });
    tabs = [];
    await expect(new LiveSessionService().resumeSession('s1')).rejects.toThrow(/http or https/);
  });
});

describe('getPauseReason', () => {
  it('names a pause made for a closed tab, for this recording only', async () => {
    binding = live({ status: 'paused', pausedReason: 'tab-closed', sessionTabIds: [] });
    const service = new LiveSessionService();
    expect(await service.getPauseReason('s1')).toBe('tab-closed');
    expect(await service.getPauseReason('other')).toBeNull();
    binding = live({ status: 'paused' });
    expect(await service.getPauseReason('s1')).toBeNull();
  });
});
