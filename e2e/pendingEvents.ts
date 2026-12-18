import type { Worker } from '@playwright/test';

const PENDING_KEY = 'bhramastra:pendingLiveEvents';

/**
 * The events the recorder has queued for the panel, in order. The queue keeps them in chunks under `<key>:<n>` with a
 * small meta value under the key (`src/shared/pendingQueue.ts`); an array under the key is the layout older versions wrote.
 */
export function pendingEvents(sw: Worker): Promise<any[]> {
  return sw.evaluate(async (key) => {
    const meta = (await chrome.storage.local.get(key))[key] as any;
    if (Array.isArray(meta)) return meta;
    if (!meta || meta.v !== 2) return [];
    const keys = Array.from({ length: meta.tail - meta.head + 1 }, (_, i) => `${key}:${meta.head + i}`);
    const stored = await chrome.storage.local.get(keys);
    return keys.flatMap((k) => (Array.isArray(stored[k]) ? stored[k] : []));
  }, PENDING_KEY);
}

/** Empties the queue: the meta value and every chunk, so nothing queued before is read again. */
export function clearPendingEvents(sw: Worker): Promise<void> {
  return sw.evaluate(async (key) => {
    const stored = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(stored).filter((k) => k === key || k.startsWith(`${key}:`)));
  }, PENDING_KEY);
}
