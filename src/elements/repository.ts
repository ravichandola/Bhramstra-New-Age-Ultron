import { db } from '../storage/db';
import type { TestCase } from '../testcase/types';
import type { SharedElement } from './types';

/** Where the element library is kept. The store depends on this, so tests can pass an in-memory one. */
export interface ElementRepository {
  list(): Promise<SharedElement[]>;
  put(elements: readonly SharedElement[]): Promise<void>;
  /**
   * Saves new elements and the element ids of test cases that now point at them together, so a link never dangles.
   * Only the ids are applied to the stored copy, which may have changed since it was linked. Returns what was saved.
   */
  saveLinks(elements: readonly SharedElement[], testCases: readonly TestCase[]): Promise<TestCase[]>;
}

/** `stored` with the element ids of `linked`; null when it is no longer authorized or has no recording. */
function withElementIds(stored: TestCase, linked: TestCase): TestCase | null {
  if (stored.status !== 'approved' || !stored.recording || !linked.recording) return null;
  const ids = <T extends { id: string; elementId?: string }>(items: readonly T[]) => new Map(items.map((i) => [i.id, i.elementId]));
  const apply = <T extends { id: string; elementId?: string }>(items: readonly T[], found: Map<string, string | undefined>) =>
    items.map((i) => (found.get(i.id) ? { ...i, elementId: found.get(i.id) } : i));
  const { actions, checkpoints } = linked.recording;
  return {
    ...stored,
    recording: {
      ...stored.recording,
      actions: apply(stored.recording.actions, ids(actions)),
      checkpoints: apply(stored.recording.checkpoints, ids(checkpoints)),
    },
  };
}

/** The library in the panel's IndexedDB (Dexie table `elements`). */
export const dexieElementRepository: ElementRepository = {
  list: () => db.elements.toArray(),
  put: async (elements) => {
    if (elements.length) await db.elements.bulkPut([...elements]);
  },
  saveLinks: async (elements, testCases) => {
    if (!elements.length && !testCases.length) return [];
    return db.transaction('rw', db.elements, db.testCases, async () => {
      if (elements.length) await db.elements.bulkPut([...elements]);
      const saved: TestCase[] = [];
      for (const linked of testCases) {
        const stored = await db.testCases.get(linked.id);
        const next = stored && withElementIds(stored, linked);
        if (!next) continue;
        await db.testCases.put(next);
        saved.push(next);
      }
      return saved;
    });
  },
};

/** An in-memory library, for tests and previews. */
export function memoryElementRepository(seed: readonly SharedElement[] = []): ElementRepository & { testCases: Map<string, TestCase> } {
  const elements = new Map(seed.map((e) => [e.id, e]));
  const testCases = new Map<string, TestCase>();
  return {
    testCases,
    list: async () => [...elements.values()],
    put: async (list) => {
      for (const e of list) elements.set(e.id, e);
    },
    saveLinks: async (list, cases) => {
      for (const e of list) elements.set(e.id, e);
      for (const tc of cases) testCases.set(tc.id, tc);
      return [...cases];
    },
  };
}
