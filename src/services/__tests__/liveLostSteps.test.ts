import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../storage/db';
import { LiveSessionService } from '../liveSessionService';

let sent: Array<{ type: string; count?: number }> = [];
let lost = 0;
let listener: ((changes: Record<string, unknown>, area: string) => void) | undefined;

const subscribe = () => new LiveSessionService().subscribeActions('s1', () => {});

describe('steps the background could not save', () => {
  beforeEach(async () => {
    sent = [];
    lost = 3;
    listener = undefined;
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: async (m: { type: string; count?: number }) => {
          sent.push(m);
          if (m.type === 'BHRAMASTRA_TAKE_PENDING') return { ok: true, events: [], lostEvents: lost };
          return { ok: true };
        },
      },
      storage: {
        local: { get: async () => ({}), set: async () => {} },
        onChanged: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener: vi.fn() },
      },
    };
    await db.actions.clear();
    await db.sessions.clear();
  });

  it('writes a gap into the recording and then tells the background to forget the count', async () => {
    await db.sessions.put({ id: 's1', targetId: 't', targetLabel: 'T', origin: 'x', entryRoute: '/', status: 'recording', collector: 'live', startedAt: 1, stoppedAt: null, segments: [], gaps: [] } as any);
    subscribe();
    await vi.waitFor(async () => expect((await db.sessions.get('s1'))!.gaps).toHaveLength(1));
    expect((await db.sessions.get('s1'))!.gaps[0]!.reason).toBe('3 steps could not be saved');
    await vi.waitFor(() => expect(sent).toContainEqual({ type: 'BHRAMASTRA_ACK_LOST', count: 3 }));
  });

  it('keeps the count when there is no recording to put it in', async () => {
    subscribe();
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'BHRAMASTRA_TAKE_PENDING')).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.some((m) => m.type === 'BHRAMASTRA_ACK_LOST')).toBe(false);
  });

  it('looks again when the background changes the lost count, not only when events are queued', async () => {
    subscribe();
    await vi.waitFor(() => expect(listener).toBeDefined());
    const before = sent.filter((m) => m.type === 'BHRAMASTRA_TAKE_PENDING').length;
    listener!({ 'bhramastra:lostEvents': {} }, 'session');
    await vi.waitFor(() => expect(sent.filter((m) => m.type === 'BHRAMASTRA_TAKE_PENDING').length).toBe(before + 1));
    listener!({ other: {} }, 'session');
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.filter((m) => m.type === 'BHRAMASTRA_TAKE_PENDING').length).toBe(before + 1);
  });
});
