/** The slice of chrome.storage.local the queue needs, so it can be tested with a slow fake. */
export interface QueueStorage {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
}

/** Events in one stored chunk. An append rewrites only the last chunk, so its cost does not grow with the queue. */
export const QUEUE_CHUNK_SIZE = 100;

interface Meta {
  v: 2;
  /** First chunk that may hold events, and the last one (the one appends go to). */
  head: number;
  tail: number;
  /** Counts changes, so the value differs after every write and `chrome.storage.onChanged` always fires. */
  n: number;
}

const isMeta = (value: unknown): value is Meta => {
  const m = value as Partial<Meta> | null;
  return !!m && typeof m === 'object' && m.v === 2 && Number.isInteger(m.head) && Number.isInteger(m.tail) && Number.isInteger(m.n) && m.head! >= 0 && m.tail! >= m.head!;
};

/**
 * A list kept in storage that several things add to and one reader empties. Storage has no atomic "append" or
 * "take all", so each is a read followed by a write. Done from two places at once (the background adding, the
 * panel emptying) a write lands between the other's read and write and an event vanishes. A fast agent on a busy
 * page hits that constantly. So every change goes through this one queue, in one context, one at a time.
 *
 * Layout: events live in chunks of up to {@link QUEUE_CHUNK_SIZE} under `<key>:<n>`, and a small meta value under
 * `key` says which chunks are in use. A list written by an older version (an array under `key`) is moved into
 * chunks the first time the queue is used, so an update in the middle of a recording keeps its events.
 * `onMalformed` is told when the meta value is unreadable (it is then read as empty).
 */
export function createPendingQueue<T>(storage: QueueStorage, key: string, onMalformed?: () => void) {
  let lock: Promise<unknown> = Promise.resolve();
  let reported = false;
  const exclusive = <R>(fn: () => Promise<R>): Promise<R> => {
    const next = lock.then(fn);
    lock = next.catch(() => undefined);
    return next;
  };
  const chunkKey = (n: number) => `${key}:${n}`;
  const chunked = (events: T[], from: number): Record<string, T[]> => {
    const out: Record<string, T[]> = {};
    for (let i = 0; i < events.length; i += QUEUE_CHUNK_SIZE) out[chunkKey(from + i / QUEUE_CHUNK_SIZE)] = events.slice(i, i + QUEUE_CHUNK_SIZE);
    return out;
  };

  /** The current meta value, moving an older array into chunks (in one write) when that is what is stored. */
  const load = async (): Promise<{ meta: Meta; empty: boolean }> => {
    const raw = (await storage.get([key]))[key];
    if (isMeta(raw)) return { meta: raw, empty: false };
    if (Array.isArray(raw)) {
      const legacy = raw as T[];
      const parts = chunked(legacy, 0);
      const meta: Meta = { v: 2, head: 0, tail: Math.max(0, Math.ceil(legacy.length / QUEUE_CHUNK_SIZE) - 1), n: 1 };
      await storage.set({ ...parts, [key]: meta });
      return { meta, empty: false };
    }
    if (raw !== undefined && raw !== null) {
      // Say so once, then replace the bad value, so it is not counted again on every take.
      const fresh: Meta = { v: 2, head: 0, tail: 0, n: 1 };
      if (!reported) onMalformed?.();
      reported = true;
      await storage.set({ [key]: fresh }).catch(() => undefined);
      return { meta: fresh, empty: true };
    }
    return { meta: { v: 2, head: 0, tail: 0, n: 0 }, empty: true };
  };

  return {
    append: (event: T) =>
      exclusive(async () => {
        const { meta } = await load();
        const last = (await storage.get([chunkKey(meta.tail)]))[chunkKey(meta.tail)];
        let tail = meta.tail;
        let events = Array.isArray(last) ? (last as T[]) : [];
        if (events.length >= QUEUE_CHUNK_SIZE) {
          tail += 1;
          events = [];
        }
        await storage.set({ [chunkKey(tail)]: [...events, event], [key]: { v: 2, head: meta.head, tail, n: meta.n + 1 } satisfies Meta });
      }),
    /** Everything queued so far, in order, removed from the queue in the same step. */
    take: () =>
      exclusive(async () => {
        const { meta, empty } = await load();
        if (empty) return [];
        const keys = Array.from({ length: meta.tail - meta.head + 1 }, (_, i) => chunkKey(meta.head + i));
        const stored = await storage.get(keys);
        const events = keys.flatMap((k) => (Array.isArray(stored[k]) ? (stored[k] as T[]) : []));
        if (events.length) {
          // New events go to a fresh chunk, so nothing taken can be overwritten.
          await storage.set({ [key]: { v: 2, head: meta.tail + 1, tail: meta.tail + 1, n: meta.n + 1 } satisfies Meta });
          await storage.remove(keys).catch(() => undefined);
        }
        return events;
      }),
    clear: () =>
      exclusive(async () => {
        const { meta, empty } = await load();
        const keys = empty ? [] : Array.from({ length: meta.tail - meta.head + 1 }, (_, i) => chunkKey(meta.head + i));
        await storage.set({ [key]: { v: 2, head: meta.tail + 1, tail: meta.tail + 1, n: meta.n + 1 } satisfies Meta });
        if (keys.length) await storage.remove(keys).catch(() => undefined);
      }),
  };
}
