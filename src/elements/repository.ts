import { db } from '../storage/db';
import type { TestCase } from '../testcase/types';
import type { SharedElement } from './types';

/** Where the element library is kept. The store depends on this, so tests can pass an in-memory one. */
export interface ElementRepository {
  list(): Promise<SharedElement[]>;
  put(elements: readonly SharedElement[]): Promise<void>;
  /** Saves new elements and the test cases that now point at them together, so a link never dangles. */
  saveLinks(elements: readonly SharedElement[], testCases: readonly TestCase[]): Promise<void>;
}

/** The library in the panel's IndexedDB (Dexie table `elements`). */
export const dexieElementRepository: ElementRepository = {
  list: () => db.elements.toArray(),
  put: async (elements) => {
    if (elements.length) await db.elements.bulkPut([...elements]);
  },
  saveLinks: async (elements, testCases) => {
    if (!elements.length && !testCases.length) return;
    await db.transaction('rw', db.elements, db.testCases, async () => {
      if (elements.length) await db.elements.bulkPut([...elements]);
      if (testCases.length) await db.testCases.bulkPut([...testCases]);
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
    },
  };
}
