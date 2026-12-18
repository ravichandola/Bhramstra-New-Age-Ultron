import { describe, expect, it } from 'vitest';
import { createPendingQueue, QUEUE_CHUNK_SIZE, type QueueStorage } from '../pendingQueue';

/** Storage where every read and write takes a moment, like chrome.storage does under load. */
function slowStorage(data: Record<string, unknown> = {}, opts: { failSetNumber?: number } = {}): QueueStorage & { data: Record<string, unknown> } {
  let sets = 0;
  const tick = () => new Promise((r) => setTimeout(r, Math.random() * 3));
  return {
    data,
    get: async (keys) => (await tick(), Object.fromEntries(keys.map((k) => [k, structuredClone(data[k])]))),
    set: async (items) => {
      await tick();
      if (++sets === opts.failSetNumber) throw new Error('QUOTA_BYTES quota exceeded');
      Object.assign(data, structuredClone(items));
    },
    remove: async (keys) => (await tick(), void keys.forEach((k) => delete data[k])),
  };
}

describe('pending queue', () => {
  it('loses nothing when events keep arriving while the reader empties it', async () => {
    const queue = createPendingQueue<number>(slowStorage(), 'k');
    const taken: number[] = [];
    const writers = Array.from({ length: 60 }, (_, i) => queue.append(i));
    const readers = Array.from({ length: 15 }, async () => taken.push(...(await queue.take())));
    await Promise.all([...writers, ...readers]);
    taken.push(...(await queue.take()));
    expect(taken.sort((a, b) => a - b)).toEqual(Array.from({ length: 60 }, (_, i) => i));
  });

  it('hands every event over exactly once and in order', async () => {
    const queue = createPendingQueue<string>(slowStorage(), 'k');
    await queue.append('a');
    await queue.append('b');
    expect(await queue.take()).toEqual(['a', 'b']);
    expect(await queue.take()).toEqual([]);
  });

  it('can be cleared', async () => {
    const queue = createPendingQueue<string>(slowStorage(), 'k');
    await queue.append('a');
    await queue.clear();
    expect(await queue.take()).toEqual([]);
  });

  it('rolls over to a new chunk every 100 events and hands them all over in order', async () => {
    const storage = slowStorage();
    const queue = createPendingQueue<number>(storage, 'k');
    const total = QUEUE_CHUNK_SIZE * 2 + 5;
    for (let i = 0; i < total; i += 1) await queue.append(i);
    expect(Object.keys(storage.data).filter((k) => k.startsWith('k:')).sort()).toEqual(['k:0', 'k:1', 'k:2']);
    expect((storage.data['k:0'] as number[]).length).toBe(QUEUE_CHUNK_SIZE);
    expect(await queue.take()).toEqual(Array.from({ length: total }, (_, i) => i));
    // Taken chunks are gone, and the next events start fresh.
    expect(Object.keys(storage.data).filter((k) => k.startsWith('k:'))).toEqual([]);
    await queue.append(999);
    expect(await queue.take()).toEqual([999]);
  });

  it('changes the stored meta value on every append, so the panel always hears about it', async () => {
    const storage = slowStorage();
    const queue = createPendingQueue<number>(storage, 'k');
    await queue.append(1);
    const first = JSON.stringify(storage.data.k);
    await queue.append(2);
    expect(JSON.stringify(storage.data.k)).not.toBe(first);
  });

  it('drains an array written by an older version once, then carries on in chunks, in order', async () => {
    const old = Array.from({ length: 230 }, (_, i) => i);
    const storage = slowStorage({ k: old });
    const queue = createPendingQueue<number>(storage, 'k');
    await queue.append(230);
    expect(await queue.take()).toEqual(Array.from({ length: 231 }, (_, i) => i));
    expect(await queue.take()).toEqual([]);
    expect(Array.isArray(storage.data.k)).toBe(false);
  });

  it('keeps every event with a slow storage and concurrent appends across chunk boundaries', async () => {
    const queue = createPendingQueue<number>(slowStorage(), 'k');
    await Promise.all(Array.from({ length: 450 }, (_, i) => queue.append(i)));
    const taken = await queue.take();
    expect(taken).toHaveLength(450);
    expect([...taken].sort((a, b) => a - b)).toEqual(Array.from({ length: 450 }, (_, i) => i));
  });

  it('rejects an append whose write failed, and keeps what was saved', async () => {
    const storage = slowStorage({}, { failSetNumber: 3 });
    const queue = createPendingQueue<number>(storage, 'k');
    await queue.append(1);
    await queue.append(2);
    await expect(queue.append(3)).rejects.toThrow('quota');
    expect(await queue.take()).toEqual([1, 2]);
  });

  it('says a malformed meta value is bad only once, even when replacing it fails', async () => {
    let told = 0;
    const storage = slowStorage({ k: 'garbage' }, { failSetNumber: 1 });
    const queue = createPendingQueue<number>(storage, 'k', () => { told += 1; });
    expect(await queue.take()).toEqual([]);
    expect(await queue.take()).toEqual([]);
    expect(told).toBe(1);
    await queue.append(5);
    expect(await queue.take()).toEqual([5]);
  });

  it('reads a malformed meta value as empty and says so', async () => {
    let told = 0;
    const queue = createPendingQueue<number>(slowStorage({ k: { v: 2, head: 'x' } }), 'k', () => { told += 1; });
    expect(await queue.take()).toEqual([]);
    expect(told).toBe(1);
  });
});
