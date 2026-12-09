import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../storage/db';
import { LiveSessionService } from '../liveSessionService';
import { buildPlaywrightSpec } from '../exportService';
import type { MockStreamUpdate } from '../../types/session';

const KEY = 'bhramastra:pendingLiveEvents';
let stored: Record<string, unknown> = {};

const action = (id: string, label: string, t: number) => ({
  kind: 'action' as const,
  payload: { id, recordingId: 's1', kind: 'click', elementType: 'button', label, selector: `#${id}`, durationMs: 0, result: 'Clicked', timestamp: t },
});
const external = (origin: string, t: number, frame = false) => ({ kind: 'external' as const, recordingId: 's1', origin, timestamp: t, frame });

async function run(queue: unknown[]) {
  stored[KEY] = queue;
  const updates: MockStreamUpdate[] = [];
  new LiveSessionService().subscribeActions('s1', (u) => updates.push(u));
  await vi.waitFor(async () => expect(stored[KEY]).toEqual([]));
  await vi.waitFor(async () => expect(await db.actions.count()).toBeGreaterThan(0));
  return { updates, rows: await db.actions.where('sessionId').equals('s1').sortBy('step') };
}

describe('external navigation capture', () => {
  beforeEach(async () => {
    stored = {};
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
        local: { get: async (k: string) => ({ [k]: stored[k] }), set: async (o: Record<string, unknown>) => { Object.assign(stored, o); } },
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };
    await db.actions.clear();
    await db.sessions.clear();
    await db.sessions.put({ id: 's1', targetId: 't', targetLabel: 'T', origin: 'x', entryRoute: '/', status: 'recording', collector: 'live', startedAt: 1, stoppedAt: null, segments: [], gaps: [] } as any);
  });

  it('tags the step that caused a window.open / form submit / redirect', async () => {
    const { rows, updates } = await run([action('a1', 'Click Pay', 1000), external('https://pay.example.com', 1400)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.externalOrigin).toBe('https://pay.example.com');
    expect(updates.find((u) => u.replacesActionId)).toMatchObject({ replacesActionId: 'a1' });
  });

  it('keeps the first origin when a redirect chain commits several external pages', async () => {
    const { rows } = await run([action('a1', 'Click Pay', 1000), external('https://pay.example.com', 1400), external('https://bank.example.net', 1800)]);
    expect(rows[0]!.externalOrigin).toBe('https://pay.example.com');
  });

  it('records a departure step when nothing recent caused it (typed URL)', async () => {
    const { rows } = await run([action('a1', 'Click Home', 1000), external('https://other.example.com', 60_000)]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ kind: 'navigation', externalOrigin: 'https://other.example.com', step: 2 });
    const spec = buildPlaywrightSpec({ id: 's1', origin: 'x.test', targetLabel: 'T', entryRoute: '/' } as any, rows, []);
    expect(spec).toContain('// WARNING: External origin: opens https://other.example.com');
    expect(spec).not.toMatch(/Step 2[\s\S]*locator\(/);
  });

  it('always leaves a visible gap for a page we left, once per origin', async () => {
    await run([action('a1', 'Click Pay', 1000), external('https://pay.example.com', 1400), external('https://pay.example.com', 2000)]);
    const session = await db.sessions.get('s1');
    expect(session!.gaps).toHaveLength(1);
    expect(session!.gaps[0]).toMatchObject({ externalOrigin: 'https://pay.example.com', embedded: false });
    expect(session!.gaps[0]!.reason).toContain('NOT captured');
  });

  it('captures an iframe going to another origin: tags the step, adds an embedded gap, no departure step', async () => {
    const { rows } = await run([action('a1', 'Click Open widget', 1000), external('https://widget.example.org', 1300, true), external('https://ads.example.io', 90_000, true)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ externalOrigin: 'https://widget.example.org', externalEmbedded: true });
    const gaps = (await db.sessions.get('s1'))!.gaps;
    expect(gaps.map((g) => [g.externalOrigin, g.embedded])).toEqual([
      ['https://widget.example.org', true],
      ['https://ads.example.io', true],
    ]);
    const spec = buildPlaywrightSpec({ id: 's1', origin: 'x.test', targetLabel: 'T', entryRoute: '/', gaps } as any, rows, []);
    expect(spec).toContain('loads https://widget.example.org in an embedded frame');
    expect(spec).toMatch(/\/\/ WARNING: Embedded frame from https:\/\/ads\.example\.io/);
  });
});
