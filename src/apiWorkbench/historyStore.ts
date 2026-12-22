import Dexie, { type Table } from 'dexie';

/**
 * Local history of API Workbench sends (plan 15). Metadata of the last 50 sends, and, only when the person turns on
 * "Keep response bodies on this computer", the bodies as bytes in IndexedDB: 50 MB in all, 7 days each.
 * Nothing here is ever written to `chrome.storage.sync`, and a URL is stored without query values or credentials.
 */
export const MAX_HISTORY_ENTRIES = 50;
export const MAX_BODY_BYTES_TOTAL = 50 * 1024 * 1024;
export const BODY_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

export interface HistoryInput {
  method: string;
  url: string;
  status: number | null;
  elapsedMs: number | null;
  runner: 'browser' | 'companion' | 'cloud';
}

export interface HistoryEntry extends Omit<HistoryInput, 'url'> {
  id: string;
  url: string;
  at: number;
  bodyKept: boolean;
  bodyExpired: boolean;
  bodyTooLarge: boolean;
  bodyBytes: number;
}

interface BodyRow { id: string; at: number; bytes: Uint8Array; size: number }
interface SettingRow { key: string; value: boolean }

class HistoryDb extends Dexie {
  entries!: Table<HistoryEntry, string>;
  bodies!: Table<BodyRow, string>;
  settings!: Table<SettingRow, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ entries: 'id, at', bodies: 'id, at', settings: 'key' });
  }
}

export interface HistoryStore {
  record(input: HistoryInput, body?: Uint8Array): Promise<string>;
  list(): Promise<HistoryEntry[]>;
  body(id: string): Promise<Uint8Array | null>;
  keepBodies(): Promise<boolean>;
  setKeepBodies(on: boolean): Promise<void>;
  clear(): Promise<void>;
  close(): Promise<void>;
}

/** Drops credentials and query values so a secret in a URL never lands in history. */
export function safeHistoryUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.username = '';
    u.password = '';
    u.hash = '';
    for (const key of [...u.searchParams.keys()]) u.searchParams.set(key, '');
    return u.toString();
  } catch {
    return raw.split(/[?#]/)[0]!.replace(/\/\/[^/@]*@/, '//');
  }
}

export function createHistoryStore(name = 'bhramastra-workbench-history'): HistoryStore {
  const db = new HistoryDb(name);
  let seq = 0;

  const keepBodies = async (): Promise<boolean> => (await db.settings.get('keepBodies'))?.value === true;

  async function sweep(now: number): Promise<void> {
    const old = await db.bodies.where('at').belowOrEqual(now - BODY_EXPIRY_MS).primaryKeys();
    if (old.length) await db.bodies.bulkDelete(old);
    for (const id of old) await db.entries.update(id, { bodyKept: false, bodyExpired: true });
  }

  async function fitCap(): Promise<void> {
    const rows = await db.bodies.orderBy('at').toArray();
    let total = rows.reduce((sum, r) => sum + r.size, 0);
    for (const row of rows) {
      if (total <= MAX_BODY_BYTES_TOTAL) break;
      await db.bodies.delete(row.id);
      await db.entries.update(row.id, { bodyKept: false });
      total -= row.size;
    }
  }

  return {
    async record(input, body) {
      const now = Date.now();
      const id = `h-${now}-${++seq}-${Math.random().toString(36).slice(2, 8)}`;
      const wantBody = body !== undefined && (await keepBodies());
      const tooLarge = wantBody && body.byteLength > MAX_BODY_BYTES_TOTAL;
      const entry: HistoryEntry = {
        ...input, url: safeHistoryUrl(input.url), id, at: now,
        bodyKept: wantBody && !tooLarge, bodyExpired: false, bodyTooLarge: tooLarge,
        bodyBytes: wantBody ? body.byteLength : 0,
      };
      await db.transaction('rw', db.entries, db.bodies, async () => {
        await db.entries.put(entry);
        if (entry.bodyKept && body) await db.bodies.put({ id, at: now, bytes: body.slice(), size: body.byteLength });
        const extra = (await db.entries.orderBy('at').reverse().offset(MAX_HISTORY_ENTRIES).primaryKeys());
        if (extra.length) {
          await db.entries.bulkDelete(extra);
          await db.bodies.bulkDelete(extra);
        }
        await sweep(now);
        await fitCap();
      });
      return id;
    },
    async list() {
      await sweep(Date.now());
      return db.entries.orderBy('at').reverse().toArray();
    },
    async body(id) {
      await sweep(Date.now());
      const row = await db.bodies.get(id);
      return row ? new Uint8Array(row.bytes) : null;
    },
    keepBodies,
    async setKeepBodies(on) {
      await db.settings.put({ key: 'keepBodies', value: on });
      if (!on) {
        const ids = await db.bodies.toCollection().primaryKeys();
        await db.bodies.clear();
        for (const id of ids) await db.entries.update(id, { bodyKept: false });
      }
    },
    async clear() {
      await Promise.all([db.entries.clear(), db.bodies.clear()]);
    },
    async close() { db.close(); },
  };
}
