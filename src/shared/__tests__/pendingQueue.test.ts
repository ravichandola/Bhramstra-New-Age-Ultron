import { describe, expect, it } from 'vitest';
import { createPendingQueue, type QueueStorage } from '../pendingQueue';

/** Storage where every read and write takes a moment, like chrome.storage does under load. */
function slowStorage(): QueueStorage {
  const data: Record<string, unknown> = {};
  const tick = () => new Promise((r) => setTimeout(r, Math.random() * 3));
  return {
    get: async (key) => (await tick(), { [key]: structuredClone(data[key]) }),
    set: async (items) => (await tick(), void Object.assign(data, structuredClone(items))),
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
});
