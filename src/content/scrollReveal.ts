/**
 * Virtualized and endless lists only hold the rows near the screen. A scroll that adds or removes rows is noted,
 * and the next step inside that container says so, so that the replay scrolls until its element exists.
 */

const EXPIRES_MS = 15_000;

export interface Revealed {
  container: Element;
  direction: 'down' | 'up';
}

interface Watch {
  observer: MutationObserver;
  changed: boolean;
  top: number;
  direction: 'down' | 'up';
  at: number;
}

const changesElements = (records: MutationRecord[]) => records.some((r) => [...r.addedNodes, ...r.removedNodes].some((n) => n.nodeType === Node.ELEMENT_NODE));

export function createScrollTracker(now: () => number = Date.now) {
  const watches = new Map<Element, Watch>();
  const drop = (container: Element) => {
    watches.get(container)?.observer.disconnect();
    watches.delete(container);
  };
  return {
    scrolled(container: Element): void {
      let watch = watches.get(container);
      if (!watch) {
        const created: Watch = { observer: new MutationObserver((records) => { created.changed ||= changesElements(records); }), changed: false, top: 0, direction: 'down', at: 0 };
        created.observer.observe(container, { childList: true, subtree: true });
        watches.set(container, created);
        watch = created;
      }
      const top = container.scrollTop;
      if (top !== watch.top) watch.direction = top > watch.top ? 'down' : 'up';
      watch.top = top;
      watch.at = now();
    },
    /** The reveal the step on `target` needs, or null. Each reveal is used once. */
    claim(target: Element): Revealed | null {
      for (const [container, watch] of watches) {
        if (now() - watch.at > EXPIRES_MS) {
          drop(container);
          continue;
        }
        watch.changed ||= changesElements(watch.observer.takeRecords());
        if (!watch.changed || container === target || !container.contains(target)) continue;
        drop(container);
        return { container, direction: watch.direction };
      }
      return null;
    },
    reset(): void {
      for (const container of [...watches.keys()]) drop(container);
    },
  };
}
