import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../storage/db';
import { LiveSessionService } from '../liveSessionService';
import type { MockStreamUpdate } from '../../types/session';

const KEY = 'bhramastra:pendingLiveEvents';
let stored: Record<string, unknown> = {};
const listeners: Array<(c: Record<string, unknown>, a: string) => void> = [];

const payload = (id: string, label: string, t: number, selector = '#row') => ({
  kind: 'action' as const,
  payload: { id, recordingId: 's1', kind: 'click', elementType: 'element', label, selector, durationMs: 0, result: 'ok', timestamp: t, sourceTabId: 1 },
});

describe('live capture double-click', () => {
  beforeEach(async () => {
    stored = {};
    listeners.length = 0;
    (globalThis as any).chrome = {
      // The background hands over (and empties) the queued events when asked.
      runtime: {
        sendMessage: async (m: { type: string }) => {
          if (m.type !== 'BHRAMASTRA_TAKE_PENDING') return undefined;
          const events = (stored[KEY] as unknown[] | undefined) ?? [];
          stored[KEY] = [];
          return { ok: true, events };
        },
      },
      storage: {
        local: {
          get: async (k: string) => ({ [k]: stored[k] }),
          set: async (o: Record<string, unknown>) => { Object.assign(stored, o); },
        },
        onChanged: { addListener: (l: any) => listeners.push(l), removeListener: vi.fn() },
      },
    };
    await db.actions.clear();
    await db.sessions.clear();
    await db.sessions.put({ id: 's1', targetId: 't', targetLabel: 'T', origin: 'x', entryRoute: '/', status: 'recording', collector: 'live', startedAt: 1, stoppedAt: null, segments: [], gaps: [] } as any);
  });

  it('keeps one step when click + double-click arrive for the same element', async () => {
    stored[KEY] = [payload('a1', 'Click on "Row" element', 1000), payload('a2', 'Double-click on "Row" element', 1100), payload('a3', 'Click on "Other"', 3000, '#o')];
    const updates: MockStreamUpdate[] = [];
    new LiveSessionService().subscribeActions('s1', (u) => updates.push(u));
    await vi.waitFor(async () => expect(await db.actions.count()).toBe(2));
    const rows = await db.actions.where('sessionId').equals('s1').sortBy('step');
    expect(rows.map((r) => [r.step, r.label])).toEqual([[1, 'Double-click on "Row" element'], [2, 'Click on "Other"']]);
    expect(updates.find((u) => u.action?.id === 'a2')?.replacesActionId).toBe('a1');
  });

  it('does not merge clicks on different elements', async () => {
    stored[KEY] = [payload('a1', 'Click on "Row" element', 1000), payload('a2', 'Double-click on "Row" element', 1100, '#other')];
    new LiveSessionService().subscribeActions('s1', () => {});
    await vi.waitFor(async () => expect(await db.actions.count()).toBe(2));
  });
});
