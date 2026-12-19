import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../storage/db';
import { buildPlaywrightSpec } from '../exportService';
import { LiveSessionService } from '../liveSessionService';

const KEY = 'bhramastra:pendingLiveEvents';
const SITE = 'https://en.wikipedia.org';
let stored: Record<string, unknown> = {};

const click = (id: string, label: string, t: number, extra: Record<string, unknown> = {}) => ({
  kind: 'action' as const,
  payload: { id, recordingId: 's1', kind: 'click', elementType: 'button', label, selector: `#${id}`, durationMs: 0, result: 'Clicked', timestamp: t, ...extra },
});
const navigation = (id: string, route: string, t: number) => ({
  kind: 'action' as const,
  payload: { id, recordingId: 's1', kind: 'navigation', elementType: 'navigation', label: `Navigate to en.wikipedia.org${route}`, selector: 'window.location.pathname', durationMs: 0, result: `Route changed → ${route}`, timestamp: t, pageOrigin: SITE, pageFlow: 'site' },
});
const followed = (origin: string, t: number) => ({ kind: 'external' as const, recordingId: 's1', origin, timestamp: t, followed: 'site' as const });
const left = (origin: string, t: number) => ({ kind: 'external' as const, recordingId: 's1', origin, timestamp: t });

async function run(queue: unknown[]) {
  stored[KEY] = queue;
  new LiveSessionService().subscribeActions('s1', () => {});
  await vi.waitFor(async () => expect(stored[KEY]).toEqual([]));
  await vi.waitFor(async () => expect(await db.sessions.get('s1')).toBeTruthy());
  await new Promise((r) => setTimeout(r, 30));
  return { rows: await db.actions.where('sessionId').equals('s1').sortBy('step'), session: (await db.sessions.get('s1'))! };
}

describe('recording on another site', () => {
  beforeEach(async () => {
    stored = {};
    (globalThis as any).chrome = {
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

  it('keeps the steps recorded on the site with where they happened', async () => {
    const { rows } = await run([followed(SITE, 1000), navigation('n1', '/wiki/Talk:Main_Page', 1001), click('c1', 'Check "Main menu" checkbox', 2000, { pageOrigin: SITE, pageFlow: 'site' })]);
    expect(rows.map((r) => [r.kind, r.pageOrigin, r.pageFlow])).toEqual([
      ['navigation', SITE, 'site'],
      ['click', SITE, 'site'],
    ]);
  });

  it('adds one note for the site, not a warning, however often it is reported', async () => {
    const { session } = await run([followed(SITE, 1000), followed(SITE, 1500), click('c1', 'Go', 2000)]);
    expect(session.gaps).toHaveLength(1);
    expect(session.gaps[0]).toMatchObject({ externalOrigin: SITE, followed: true });
    expect(session.gaps[0]!.reason).toContain('Also recording on https://en.wikipedia.org');
    expect(session.gaps[0]!.reason).not.toContain('NOT captured');
  });

  it('does not add a "Leave app" step and does not mark the click before it as leaving the app', async () => {
    const { rows } = await run([click('c1', 'Open wiki', 1000), followed(SITE, 1200), navigation('n1', '/wiki/Main_Page', 1201)]);
    expect(rows.map((r) => r.kind)).toEqual(['click', 'navigation']);
    expect(rows[0]!.externalOrigin).toBeUndefined();
    expect(rows.some((r) => r.label.startsWith('Leave app'))).toBe(false);
  });

  it('exports a note for the site and replays its navigation there', async () => {
    const { rows, session } = await run([click('c1', 'Open wiki', 1000), followed(SITE, 1200), navigation('n1', '/wiki/Main_Page', 1201)]);
    const spec = buildPlaywrightSpec({ ...session, origin: 'x.test' } as any, rows, []);
    expect(spec).toContain('// NOTE: Also recording on https://en.wikipedia.org');
    expect(spec).not.toContain('// WARNING: Also recording');
    expect(spec).toContain('page.waitForURL((url) => url.origin === "https://en.wikipedia.org"');
  });

  it('lists a site as followed even when it was turned away earlier, and says it was stopped by origin', async () => {
    const { session } = await run([left(SITE, 1000), followed(SITE, 5000), { kind: 'gap' as const, recordingId: 's1', reason: 'Stopped recording on x', route: '/', timestamp: 6000, stoppedOrigin: SITE }]);
    expect(session.gaps.filter((g) => g.externalOrigin === SITE).map((g) => Boolean(g.followed)).sort()).toEqual([false, true]);
    expect(session.gaps.find((g) => g.stoppedOrigin)?.stoppedOrigin).toBe(SITE);
  });

  it('still warns about a site that is not followed', async () => {
    const { session, rows } = await run([click('c1', 'Open wiki', 1000), left(SITE, 1200)]);
    expect(session.gaps[0]).toMatchObject({ externalOrigin: SITE });
    expect(session.gaps[0]!.followed).toBeUndefined();
    expect(session.gaps[0]!.reason).toContain('NOT captured');
    expect(rows[0]!.externalOrigin).toBe(SITE);
  });
});
