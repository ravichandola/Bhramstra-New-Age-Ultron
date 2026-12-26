import { db } from '../storage/db';

/**
 * Team sync. Dexie stays the source of truth on this computer; the workspace on Supabase is the shared copy.
 *
 * Push: every change to shared work is written to the `outbox` table first, then sent in order, in batches,
 * when the panel is online and signed in. A failure that may pass (offline, server busy) is retried with
 * growing waits; a refusal from the database (a rule said no) is dropped and reported to the table's owner.
 *
 * Pull: each table is fetched from the last `updated_at` seen, per workspace, in pages ordered by
 * (`updated_at`, `id`). Each page after the first starts after the last row of the one before, so any number of
 * rows changed at the same moment (one UPDATE gives them all the same time) still arrive. A row with a change still
 * waiting in the outbox is skipped, so a local edit is not overwritten before it is sent (last write wins).
 * Review status is the exception: only the server changes it, and the review functions return the new row.
 */

export type SyncTable = 'test_cases' | 'suites' | 'manual_suites' | 'manual_runs' | 'regression_runs' | 'scan_reports' | 'environments' | 'page_labels' | 'shared_elements' | 'reusable_blocks';

export interface OutboxEntry {
  seq?: number;
  workspaceId: string;
  table: SyncTable;
  /** Id of the record the change is about. */
  key: string;
  /** `upsert` and `tombstone` are sent in batches; any other op is a call to a server function. */
  op: string;
  payload: unknown;
  at: number;
  attempts: number;
  /** Not sent before this time (backoff after a failure). */
  nextAt: number;
  lastError?: string;
}

export interface SyncCursor {
  /** `<workspace id>:<table>` */
  key: string;
  since: string;
}

export type Row = Record<string, unknown> & { updated_at?: string };

/** A failure the engine should try again later (offline, server busy, update not installed yet). */
export class RetryableSyncError extends Error {}
/** The database refused the change: retrying will not help. The message is written for people. */
export class RejectedSyncError extends Error {}

/** What the engine needs from Supabase. The real one is in syncClient.ts; tests use a fake. */
export interface SyncClient {
  rpc(fn: string, args: Record<string, unknown>): Promise<unknown>;
  upsert(table: SyncTable, rows: Row[]): Promise<Row[]>;
  /**
   * Rows of one workspace, ordered by `updated_at` then `id`, including tombstones (deleted_at set). Without
   * `afterId`: changed at or after `since`. With it: after the row (`since`, `afterId`), that is, changed later than
   * `since`, or at exactly `since` with a greater id. `afterId` is ignored when `since` is null.
   */
  changes(table: SyncTable, workspaceId: string, since: string | null, limit: number, afterId?: string): Promise<Row[]>;
  upload(path: string, body: Blob | string, contentType: string): Promise<void>;
  download(path: string): Promise<Blob>;
}

export interface ApplyContext {
  workspaceId: string;
  client: SyncClient;
  /** Ids with a change still waiting in the outbox. */
  pending: ReadonlySet<string>;
}

/** How one table is sent and received. */
export interface TableAdapter {
  table: SyncTable;
  /** False for a table this computer only sends (nothing to pull). */
  pull?: boolean;
  /** Send one function-call entry; returns server rows to apply right away. */
  push?(client: SyncClient, entry: OutboxEntry): Promise<Row[] | void>;
  /** Send upserts and tombstones together. Defaults to client.upsert with each payload. */
  pushBatch?(client: SyncClient, entries: OutboxEntry[]): Promise<Row[] | void>;
  applyRemote(rows: Row[], ctx: ApplyContext): Promise<void>;
  /** The database refused an entry: put the local copy back and tell the person. */
  onRejected?(entry: OutboxEntry, message: string): Promise<void> | void;
}

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'retrying';

export interface SyncStatus {
  phase: SyncPhase;
  pending: number;
  /** A plain sentence about the last failure that is being retried. */
  problem: string | null;
  lastSyncedAt: number | null;
}

export interface SyncEngineOptions {
  client: SyncClient;
  adapters: TableAdapter[];
  now?: () => number;
  online?: () => boolean;
  onStatus?: (status: SyncStatus) => void;
  batchSize?: number;
  pageSize?: number;
}

const BATCH_OPS = new Set(['upsert', 'tombstone']);
/** Pull a little before the last change seen, so a row committed late with an older time is not missed. */
export const PULL_OVERLAP_MS = 5_000;

/** 1 s, 2 s, 4 s … up to 5 minutes. */
export function backoffMs(attempts: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempts - 1), 300_000);
}

export function createSyncEngine(options: SyncEngineOptions) {
  const { client, adapters } = options;
  const now = options.now ?? Date.now;
  const online = options.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const batchSize = options.batchSize ?? 50;
  const pageSize = options.pageSize ?? 500;
  const byTable = new Map(adapters.map((a) => [a.table, a]));
  let status: SyncStatus = { phase: 'idle', pending: 0, problem: null, lastSyncedAt: null };
  let running: Promise<void> | null = null;

  const report = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    options.onStatus?.(status);
  };

  async function pendingCount(workspaceId: string) {
    return db.outbox.where('workspaceId').equals(workspaceId).count();
  }

  /** Records a change. A newer upsert of the same record replaces the waiting one; a tombstone drops it. */
  async function enqueue(entry: Omit<OutboxEntry, 'seq' | 'at' | 'attempts' | 'nextAt'>): Promise<void> {
    await db.transaction('rw', db.outbox, async () => {
      if (BATCH_OPS.has(entry.op)) {
        const same = await db.outbox.where('[table+key]').equals([entry.table, entry.key]).toArray();
        const stale = same.filter((e) => e.workspaceId === entry.workspaceId && BATCH_OPS.has(e.op)).map((e) => e.seq!);
        await db.outbox.bulkDelete(stale);
      }
      await db.outbox.add({ ...entry, at: now(), attempts: 0, nextAt: 0 });
    });
    report({ pending: await pendingCount(entry.workspaceId) });
  }

  async function due(workspaceId: string): Promise<OutboxEntry[]> {
    const all = await db.outbox.where('workspaceId').equals(workspaceId).sortBy('seq');
    return all;
  }

  /** Sends waiting changes in order. Stops at the first failure that may pass, so order is kept. */
  async function flush(workspaceId: string): Promise<void> {
    if (!online()) {
      report({ phase: 'offline', pending: await pendingCount(workspaceId) });
      return;
    }
    for (;;) {
      const queue = await due(workspaceId);
      const head = queue[0];
      if (!head) break;
      if (head.nextAt > now()) {
        report({ phase: 'retrying', pending: queue.length });
        return;
      }
      const adapter = byTable.get(head.table);
      // A batch is the run of upserts/tombstones of one table at the head of the queue.
      const batch = BATCH_OPS.has(head.op)
        ? takeWhile(queue, (e) => e.table === head.table && BATCH_OPS.has(e.op)).slice(0, batchSize)
        : [head];
      if (!adapter) {
        await db.outbox.bulkDelete(batch.map((e) => e.seq!));
        continue;
      }
      try {
        const rows = BATCH_OPS.has(head.op)
          ? await (adapter.pushBatch ? adapter.pushBatch(client, batch) : client.upsert(head.table, batch.map((e) => e.payload as Row)))
          : await adapter.push?.(client, head);
        await db.outbox.bulkDelete(batch.map((e) => e.seq!));
        if (rows && rows.length) await adapter.applyRemote(rows, { workspaceId, client, pending: await pendingKeys(workspaceId, head.table) });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (err instanceof RejectedSyncError) {
          await db.outbox.bulkDelete(batch.map((e) => e.seq!));
          for (const entry of batch) await adapter.onRejected?.(entry, message);
          continue;
        }
        const attempts = head.attempts + 1;
        await db.outbox.update(head.seq!, { attempts, nextAt: now() + backoffMs(attempts), lastError: message });
        report({ phase: online() ? 'retrying' : 'offline', problem: message, pending: queue.length });
        return;
      }
    }
    report({ phase: 'idle', problem: null, pending: 0 });
  }

  async function pendingKeys(workspaceId: string, table: SyncTable): Promise<Set<string>> {
    const rows = await db.outbox.where('workspaceId').equals(workspaceId).filter((e) => e.table === table).toArray();
    return new Set(rows.map((e) => e.key));
  }

  /** Fetches what changed in each table since the last pull of this workspace. */
  async function pull(workspaceId: string, tables?: SyncTable[]): Promise<void> {
    if (!online()) {
      report({ phase: 'offline' });
      return;
    }
    for (const adapter of adapters) {
      if (adapter.pull === false || (tables && !tables.includes(adapter.table))) continue;
      const cursorKey = `${workspaceId}:${adapter.table}`;
      let since = (await db.syncCursors.get(cursorKey))?.since ?? null;
      // Only the first page reaches back; each later page starts after the last row of the page before.
      const from = since ? new Date(Date.parse(since) - PULL_OVERLAP_MS).toISOString() : null;
      let after: PageKey | null = null;
      for (;;) {
        const rows = after
          ? await client.changes(adapter.table, workspaceId, after.updatedAt, pageSize, after.id)
          : await client.changes(adapter.table, workspaceId, from, pageSize);
        if (rows.length) {
          await adapter.applyRemote(rows, { workspaceId, client, pending: await pendingKeys(workspaceId, adapter.table) });
        }
        // The newest time seen; a later row wins a tie, as the server orders them. Only the page key below needs the
        // server's exact string (microseconds): the cursor is read back with 5 seconds of look-back.
        const newest = rows.reduce<string | null>((max, r) => (r.updated_at && (!max || Date.parse(r.updated_at) >= Date.parse(max)) ? r.updated_at : max), since);
        if (newest && newest !== since) {
          since = newest;
          await db.syncCursors.put({ key: cursorKey, since });
        }
        if (rows.length < pageSize) break;
        const next = pageKeyOf(rows[rows.length - 1]!);
        // A server that ignores where the page ended would hand back the same page forever.
        if (!next || (after && next.updatedAt === after.updatedAt && next.id === after.id)) break;
        after = next;
      }
    }
  }

  /** Push, then pull. Calls made while one is running wait for it and then run once more. */
  function sync(workspaceId: string): Promise<void> {
    const run = async () => {
      report({ phase: 'syncing' });
      try {
        await flush(workspaceId);
        await pull(workspaceId);
        if (status.phase === 'syncing') report({ phase: 'idle', problem: null });
        report({ lastSyncedAt: now(), pending: await pendingCount(workspaceId) });
      } catch (err) {
        const message = err instanceof RetryableSyncError || err instanceof RejectedSyncError
          ? err.message
          : 'Could not reach the server. Your changes are kept and sent later.';
        report({ phase: online() ? 'retrying' : 'offline', problem: message });
      }
    };
    const next = (running ?? Promise.resolve()).then(run, run);
    running = next.finally(() => {
      if (running === next) running = null;
    });
    return next;
  }

  /** Forget how far a table was pulled, so the next pull fetches it again from the start. */
  async function resetCursor(workspaceId: string, table: SyncTable): Promise<void> {
    await db.syncCursors.delete(`${workspaceId}:${table}`);
  }

  /** When the earliest waiting change may be sent again, or null when nothing waits. */
  async function nextRetryAt(workspaceId: string): Promise<number | null> {
    const head = (await due(workspaceId))[0];
    return head ? head.nextAt : null;
  }

  return { enqueue, flush, pull, sync, resetCursor, nextRetryAt, status: () => status };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;

/** Where a page ended: the last row's `updated_at`, exactly as the server sent it, and its id. */
interface PageKey {
  updatedAt: string;
  id: string;
}

function pageKeyOf(row: Row): PageKey | null {
  return typeof row.updated_at === 'string' && row.id !== undefined && row.id !== null ? { updatedAt: row.updated_at, id: String(row.id) } : null;
}

function takeWhile<T>(list: T[], keep: (item: T) => boolean): T[] {
  const out: T[] = [];
  for (const item of list) {
    if (!keep(item)) break;
    out.push(item);
  }
  return out;
}
