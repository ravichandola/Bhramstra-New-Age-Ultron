/** The slice of chrome.storage.local the queue needs, so it can be tested with a slow fake. */
export interface QueueStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/**
 * A list kept in storage that several things add to and one reader empties. Storage has no atomic "append" or
 * "take all", so each is a read followed by a write. Done from two places at once (the background adding, the
 * panel emptying) a write lands between the other's read and write and an event vanishes. A fast agent on a busy
 * page hits that constantly. So every change goes through this one queue, in one context, one at a time.
 */
export function createPendingQueue<T>(storage: QueueStorage, key: string) {
  let lock: Promise<unknown> = Promise.resolve();
  const exclusive = <R>(fn: () => Promise<R>): Promise<R> => {
    const next = lock.then(fn);
    lock = next.catch(() => undefined);
    return next;
  };
  const read = async (): Promise<T[]> => {
    const value = (await storage.get(key))[key];
    return Array.isArray(value) ? (value as T[]) : [];
  };
  return {
    append: (event: T) =>
      exclusive(async () => {
        await storage.set({ [key]: [...(await read()), event] });
      }),
    /** Everything queued so far, removed from the queue in the same step. */
    take: () =>
      exclusive(async () => {
        const events = await read();
        if (events.length) await storage.set({ [key]: [] });
        return events;
      }),
    clear: () => exclusive(() => storage.set({ [key]: [] })),
  };
}
