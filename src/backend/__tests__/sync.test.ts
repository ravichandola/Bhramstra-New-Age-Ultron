import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../storage/db';
import {
  backoffMs,
  createSyncEngine,
  PULL_OVERLAP_MS,
  RejectedSyncError,
  RetryableSyncError,
  type Row,
  type SyncClient,
  type TableAdapter,
} from '../sync';

const WS = 'ws-1';

function fakeClient(over: Partial<SyncClient> = {}): SyncClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    rpc: vi.fn(async (fn: string) => {
      calls.push(`rpc:${fn}`);
      return null;
    }),
    upsert: vi.fn(async (table: string, rows: Row[]) => {
      calls.push(`upsert:${table}:${rows.map((r) => r.id).join(',')}`);
      return [];
    }),
    changes: vi.fn(async () => []),
    upload: vi.fn(async () => undefined),
    download: vi.fn(async () => new Blob(['{}'])),
    ...over,
  };
}

function adapter(over: Partial<TableAdapter> = {}): TableAdapter & { applied: Row[][]; rejected: string[] } {
  const applied: Row[][] = [];
  const rejected: string[] = [];
  return {
    table: 'suites',
    applied,
    rejected,
    push: async (client, entry) => {
      await client.rpc(`do_${entry.op}`, {});
    },
    applyRemote: async (rows, ctx) => {
      applied.push(rows.filter((r) => !ctx.pending.has(String(r.id))));
    },
    onRejected: (entry, message) => {
      rejected.push(`${entry.key}:${message}`);
    },
    ...over,
  };
}

beforeEach(async () => {
  await db.open();
  await db.outbox.clear();
  await db.syncCursors.clear();
});

describe('push', () => {
  it('keeps changes in the outbox while offline and sends them in order once online', async () => {
    let online = false;
    const client = fakeClient();
    const engine = createSyncEngine({ client, adapters: [adapter()], online: () => online });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'a', op: 'submit', payload: null });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'b', op: 'review', payload: null });
    await engine.flush(WS);
    expect(client.calls).toEqual([]);
    expect(engine.status()).toMatchObject({ phase: 'offline', pending: 2 });

    online = true;
    await engine.flush(WS);
    expect(client.calls).toEqual(['rpc:do_submit', 'rpc:do_review']);
    expect(await db.outbox.count()).toBe(0);
    expect(engine.status()).toMatchObject({ phase: 'idle', pending: 0 });
  });

  it('sends upserts of one table in a single batch, and a newer upsert replaces the waiting one', async () => {
    const client = fakeClient();
    const engine = createSyncEngine({ client, adapters: [adapter()] });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'a', op: 'upsert', payload: { id: 'a', name: 'old' } });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'b', op: 'upsert', payload: { id: 'b' } });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'a', op: 'upsert', payload: { id: 'a', name: 'new' } });
    await engine.flush(WS);
    expect(client.calls).toEqual(['upsert:suites:b,a']);
    expect(vi.mocked(client.upsert).mock.calls[0]![1]).toEqual([{ id: 'b' }, { id: 'a', name: 'new' }]);
  });

  it('retries a failure that may pass with growing waits, keeping the order', async () => {
    let now = 1_000;
    let fail = 2;
    const client = fakeClient({
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'do_submit' && fail-- > 0) throw new RetryableSyncError('Could not reach the server.');
        return null;
      }),
    });
    const engine = createSyncEngine({ client, adapters: [adapter()], now: () => now });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'a', op: 'submit', payload: null });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'b', op: 'review', payload: null });

    await engine.flush(WS);
    let head = (await db.outbox.toArray())[0]!;
    expect(head).toMatchObject({ key: 'a', attempts: 1, nextAt: now + backoffMs(1), lastError: 'Could not reach the server.' });
    expect(engine.status()).toMatchObject({ phase: 'retrying', problem: 'Could not reach the server.', pending: 2 });

    await engine.flush(WS); // Too early: nothing is sent.
    expect(vi.mocked(client.rpc)).toHaveBeenCalledTimes(1);

    now += backoffMs(1);
    await engine.flush(WS);
    head = (await db.outbox.toArray())[0]!;
    expect(head).toMatchObject({ key: 'a', attempts: 2, nextAt: now + backoffMs(2) });
    expect(await engine.nextRetryAt(WS)).toBe(now + backoffMs(2));

    now += backoffMs(2);
    await engine.flush(WS);
    expect(await db.outbox.count()).toBe(0);
    expect(vi.mocked(client.rpc).mock.calls.map((c) => c[0])).toEqual(['do_submit', 'do_submit', 'do_submit', 'do_review']);
  });

  it('drops a change the database refused and tells the table, then goes on', async () => {
    const client = fakeClient({
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'do_review') throw new RejectedSyncError('You submitted this test case, so someone else must authorize it.');
        return null;
      }),
    });
    const a = adapter();
    const engine = createSyncEngine({ client, adapters: [a] });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'x', op: 'review', payload: null });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'y', op: 'submit', payload: null });
    await engine.flush(WS);
    expect(a.rejected).toEqual(['x:You submitted this test case, so someone else must authorize it.']);
    expect(await db.outbox.count()).toBe(0);
  });

  it('backs off from 1 second up to 5 minutes', () => {
    expect([1, 2, 3, 10, 30].map(backoffMs)).toEqual([1000, 2000, 4000, 300_000, 300_000]);
  });

  it('keeps each workspace’s changes apart', async () => {
    const client = fakeClient();
    const engine = createSyncEngine({ client, adapters: [adapter()] });
    await engine.enqueue({ workspaceId: 'other', table: 'suites', key: 'a', op: 'submit', payload: null });
    await engine.flush(WS);
    expect(client.calls).toEqual([]);
    expect(await db.outbox.count()).toBe(1);
  });
});

describe('pull', () => {
  it('fetches from the last change seen, reaching back a little, and remembers where it stopped', async () => {
    const pages: Row[][] = [[{ id: 'a', updated_at: '2026-12-10T10:00:00.000Z' }, { id: 'b', updated_at: '2026-12-10T10:00:05.000Z' }], []];
    const client = fakeClient({ changes: vi.fn(async () => pages.shift() ?? []) });
    const a = adapter();
    const engine = createSyncEngine({ client, adapters: [a] });
    await engine.pull(WS);
    expect(vi.mocked(client.changes).mock.calls[0]).toEqual(['suites', WS, null, 500]);
    expect(a.applied).toEqual([[{ id: 'a', updated_at: '2026-12-10T10:00:00.000Z' }, { id: 'b', updated_at: '2026-12-10T10:00:05.000Z' }]]);
    expect(await db.syncCursors.get(`${WS}:suites`)).toEqual({ key: `${WS}:suites`, since: '2026-12-10T10:00:05.000Z' });

    await engine.pull(WS);
    const since = new Date(Date.parse('2026-12-10T10:00:05.000Z') - PULL_OVERLAP_MS).toISOString();
    expect(vi.mocked(client.changes).mock.calls[1]).toEqual(['suites', WS, since, 500]);
  });

  it('pages through more rows than one request returns', async () => {
    const rows = (n: number, start: number) => Array.from({ length: n }, (_, i) => ({ id: `r${start + i}`, updated_at: new Date(Date.UTC(2026, 11, 10, 0, 0, start + i)).toISOString() }));
    const pages = [rows(2, 0), rows(1, 2)];
    const client = fakeClient({ changes: vi.fn(async () => pages.shift() ?? []) });
    const a = adapter();
    const engine = createSyncEngine({ client, adapters: [a], pageSize: 2 });
    await engine.pull(WS);
    expect(a.applied.flat().map((r) => r.id)).toEqual(['r0', 'r1', 'r2']);
    expect(vi.mocked(client.changes)).toHaveBeenCalledTimes(2);
  });

  it('does not overwrite a record whose local change is still waiting to be sent', async () => {
    const client = fakeClient({ changes: vi.fn(async () => [{ id: 'a', updated_at: '2026-12-10T10:00:00Z' }, { id: 'b', updated_at: '2026-12-10T10:00:00Z' }]) });
    const a = adapter();
    const engine = createSyncEngine({ client, adapters: [a], online: () => false });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'a', op: 'upsert', payload: { id: 'a' } });
    const live = createSyncEngine({ client, adapters: [a] });
    await live.pull(WS);
    expect(a.applied).toEqual([[{ id: 'b', updated_at: '2026-12-10T10:00:00Z' }]]);
  });

  it('does nothing offline', async () => {
    const client = fakeClient();
    const engine = createSyncEngine({ client, adapters: [adapter()], online: () => false });
    await engine.pull(WS);
    expect(client.changes).not.toHaveBeenCalled();
  });

  it('starts again from the beginning after a reset', async () => {
    const client = fakeClient({ changes: vi.fn(async () => [{ id: 'a', updated_at: '2026-12-10T10:00:00Z' }]) });
    const engine = createSyncEngine({ client, adapters: [adapter()] });
    await engine.pull(WS);
    await engine.resetCursor(WS, 'suites');
    await engine.pull(WS);
    expect(vi.mocked(client.changes).mock.calls[1]![2]).toBeNull();
  });

  describe('many rows changed at the same moment', () => {
    // Microseconds, as the server sends them; one UPDATE gives every row the same time.
    const AT = '2026-12-10T10:00:00.123456+00:00';
    const LATER = '2026-12-10T11:00:00.654321+00:00';
    const id = (i: number) => `r${String(i).padStart(4, '0')}`;

    /** A server table that pages by (updated_at, id), as the real client asks for. */
    function keysetServer(rows: Row[]) {
      const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
      const sorted = [...rows].sort((a, b) => cmp(a.updated_at!, b.updated_at!) || cmp(String(a.id), String(b.id)));
      return vi.fn(async (_t: string, _w: string, since: string | null, limit: number, afterId?: string) =>
        sorted
          .filter((r) => !since || (afterId === undefined
            ? r.updated_at! >= since
            : r.updated_at! > since || (r.updated_at === since && String(r.id) > afterId)))
          .slice(0, limit));
    }

    it('fetches all of them in one pull, page after page, and remembers the newest time exactly', async () => {
      const rows: Row[] = [...Array.from({ length: 600 }, (_, i) => ({ id: id(i), updated_at: AT })), { id: 'later', updated_at: LATER }];
      const changes = keysetServer(rows);
      const a = adapter();
      await createSyncEngine({ client: fakeClient({ changes }), adapters: [a] }).pull(WS);
      expect(a.applied.flat()).toHaveLength(601);
      expect(changes.mock.calls).toEqual([
        ['suites', WS, null, 500],
        ['suites', WS, AT, 500, id(499)],
      ]);
      expect(await db.syncCursors.get(`${WS}:suites`)).toEqual({ key: `${WS}:suites`, since: LATER });
    });

    it('gets past more rows than one page inside the look-back window of the next pull', async () => {
      const rows: Row[] = Array.from({ length: 600 }, (_, i) => ({ id: id(i), updated_at: AT }));
      const a = adapter();
      const engine = createSyncEngine({ client: fakeClient({ changes: keysetServer(rows) }), adapters: [a] });
      await engine.pull(WS);
      rows.push({ id: 'later', updated_at: LATER });
      const changes = keysetServer(rows);
      a.applied.length = 0;
      await createSyncEngine({ client: fakeClient({ changes }), adapters: [a] }).pull(WS);
      expect(a.applied.flat().map((r) => r.id)).toContain('later');
    });

    it('stops when the server ignores where the last page ended, instead of asking forever', async () => {
      const page = Array.from({ length: 2 }, (_, i) => ({ id: id(i), updated_at: AT }));
      const changes = vi.fn(async () => page);
      await createSyncEngine({ client: fakeClient({ changes }), adapters: [adapter()], pageSize: 2 }).pull(WS);
      expect(changes).toHaveBeenCalledTimes(2);
    });

    it('keeps the progress of the pages it got when a later page fails, and finishes on the next pull', async () => {
      const rows: Row[] = [...Array.from({ length: 4 }, (_, i) => ({ id: id(i), updated_at: AT })), { id: 'later', updated_at: LATER }];
      const server = keysetServer(rows);
      let calls = 0;
      const flaky = vi.fn(async (...args: Parameters<SyncClient['changes']>) => {
        calls += 1;
        if (calls === 2) throw new RetryableSyncError('Could not reach the server.');
        return server(...args);
      });
      const a = adapter();
      const engine = createSyncEngine({ client: fakeClient({ changes: flaky }), adapters: [a], pageSize: 2 });
      await expect(engine.pull(WS)).rejects.toThrow('Could not reach the server.');
      expect(await db.syncCursors.get(`${WS}:suites`)).toEqual({ key: `${WS}:suites`, since: AT });
      await engine.pull(WS);
      expect(new Set(a.applied.flat().map((r) => r.id))).toEqual(new Set([...rows.map((r) => r.id)]));
    });
  });
});

describe('sync', () => {
  it('pushes then pulls, and reports a plain sentence when the server cannot be reached', async () => {
    const client = fakeClient({ changes: vi.fn(async () => { throw new Error('TypeError: Failed to fetch'); }) });
    const statuses: string[] = [];
    const engine = createSyncEngine({ client, adapters: [adapter()], onStatus: (s) => statuses.push(s.phase) });
    await engine.enqueue({ workspaceId: WS, table: 'suites', key: 'a', op: 'submit', payload: null });
    await engine.sync(WS);
    expect(client.calls).toEqual(['rpc:do_submit']);
    expect(engine.status()).toMatchObject({ phase: 'retrying', problem: 'Could not reach the server. Your changes are kept and sent later.' });
    expect(statuses).toContain('syncing');
  });

  it('runs one sync at a time', async () => {
    let inFlight = 0;
    let most = 0;
    const client = fakeClient({
      changes: vi.fn(async () => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight -= 1;
        return [];
      }),
    });
    const engine = createSyncEngine({ client, adapters: [adapter()] });
    await Promise.all([engine.sync(WS), engine.sync(WS), engine.sync(WS)]);
    expect(most).toBe(1);
  });
});
