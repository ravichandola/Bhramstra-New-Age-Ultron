/**
 * Steps the background could not save (storage full, a write that failed) are counted, never dropped silently.
 * The count lives in session storage, a separate quota from the queue, and the panel listens to that key. The
 * toolbar badge shows `!` until the panel has written the gap into a recording and acknowledged the count.
 */
export const LOST_EVENTS_KEY = 'bhramastra:lostEvents';

export interface LostEventsStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}
export interface BadgeApi {
  setBadgeText(details: { text: string }): Promise<void> | void;
}

export function createLostEvents(storage: LostEventsStorage, badge: BadgeApi) {
  let lock: Promise<unknown> = Promise.resolve();
  const exclusive = <R>(fn: () => Promise<R>): Promise<R> => {
    const next = lock.then(fn);
    lock = next.catch(() => undefined);
    return next;
  };
  const count = async (): Promise<number> => {
    const v = (await storage.get(LOST_EVENTS_KEY))[LOST_EVENTS_KEY];
    return typeof v === 'number' && v > 0 ? v : 0;
  };
  return {
    /** One or more steps could not be saved. Never throws. */
    record: (n = 1) =>
      exclusive(async () => {
        try {
          await storage.set({ [LOST_EVENTS_KEY]: (await count()) + n });
        } catch {
          // Even the counter could not be written: the badge still tells the tester.
        }
        try {
          await badge.setBadgeText({ text: '!' });
        } catch {
          // No toolbar to show it on.
        }
      }),
    /** How many are lost and not yet written into a recording. Does not reset: see `acknowledge`. */
    peek: () => exclusive(() => count().catch(() => 0)),
    /** The panel wrote `n` of them into a recording as a gap: forget those, and clear the badge once none is left. */
    acknowledge: (n: number) =>
      exclusive(async () => {
        const left = Math.max(0, (await count().catch(() => 0)) - n);
        await storage.set({ [LOST_EVENTS_KEY]: left }).catch(() => undefined);
        if (left === 0) await Promise.resolve(badge.setBadgeText({ text: '' })).catch(() => undefined);
      }),
  };
}

/** The coverage-gap reason for steps that were not saved. */
export const lostStepsReason = (n: number): string => `${n} step${n === 1 ? '' : 's'} could not be saved`;
