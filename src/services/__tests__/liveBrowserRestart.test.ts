import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../storage/db';
import { LiveSessionService } from '../liveSessionService';

const KEY = 'bhramastra:liveCapture';
let binding: Record<string, unknown> | undefined;
let written: Array<Record<string, unknown>> = [];
let tabs: Array<{ id: number; url: string }> = [];

const live = (over: Record<string, unknown> = {}) => ({
  recordingId: 's1', tabId: 1, sessionTabIds: [1], allowedOrigin: 'https://shop.test', status: 'recording', ...over,
});

beforeEach(async () => {
  binding = live();
  written = [];
  tabs = [];
  (globalThis as any).chrome = {
    runtime: { sendMessage: async () => ({ ok: true }) },
    storage: {
      local: {
        get: async () => (binding ? { [KEY]: binding } : {}),
        set: async (v: Record<string, Record<string, unknown>>) => { binding = v[KEY]; written.push(v[KEY]!); },
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: {
      sendMessage: async () => ({}),
      get: async (id: number) => {
        const tab = tabs.find((t) => t.id === id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        return tab;
      },
    },
  };
  await db.actions.clear();
  await db.sessions.clear();
  await db.sessions.put({ id: 's1', targetId: 't', targetLabel: 'T', origin: 'shop.test', entryRoute: '/', status: 'recording', collector: 'Capturing', startedAt: 1000, stoppedAt: null, segments: [{ id: 'g', startedAt: 1000, endedAt: null }], gaps: [] } as any);
});

describe('recording after a browser restart', () => {
  it('marks a live recording whose tabs are gone as paused, and says why', async () => {
    expect(await new LiveSessionService().recoverAfterRestart('s1')).toBe('browser-restarted');
    expect(binding).toMatchObject({ status: 'paused', pausedReason: 'browser-restarted', sessionTabIds: [] });
    expect(await new LiveSessionService().getPauseReason('s1')).toBe('browser-restarted');
  });

  it('leaves the recording alone when its tab is still open (the worker was only stopped)', async () => {
    tabs = [{ id: 1, url: 'https://shop.test/' }];
    expect(await new LiveSessionService().recoverAfterRestart('s1')).toBeNull();
    expect(written).toEqual([]);
  });

  it('does nothing for another recording or when there is no binding', async () => {
    expect(await new LiveSessionService().recoverAfterRestart('other')).toBeNull();
    binding = undefined;
    expect(await new LiveSessionService().recoverAfterRestart('s1')).toBeNull();
  });

  it('tells the panel to pause, as it starts watching', async () => {
    binding = live({ status: 'paused', pausedReason: 'browser-restarted', sessionTabIds: [] });
    const onUpdate = vi.fn();
    new LiveSessionService().subscribeActions('s1', onUpdate);
    await vi.waitFor(() => expect(onUpdate).toHaveBeenCalledWith({ pausedReason: 'browser-restarted' }));
  });

  it('ends the open segment at the last step, so the closed time is not counted', async () => {
    await db.actions.put({ id: 'a1', sessionId: 's1', step: 1, timestamp: 61_000 } as any);
    const snapshot = await new LiveSessionService().pauseAfterRestart('s1');
    expect(snapshot.session?.status).toBe('paused');
    expect(snapshot.session?.segments).toEqual([{ id: 'g', startedAt: 1000, endedAt: 61_000 }]);
  });

  it('ends the segment where it started when no step was recorded', async () => {
    const snapshot = await new LiveSessionService().pauseAfterRestart('s1');
    expect(snapshot.session?.segments[0]).toMatchObject({ endedAt: 1000 });
  });
});
