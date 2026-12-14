import { create } from 'zustand';
import type { ApiInventory } from '../apiImport/types';
import { upsertSuite, suiteId } from '../apiRun/suite';
import type { ApiRun, ApiSuite, ApiSuiteItem } from '../apiRun/types';
import { db } from '../storage/db';

const RUNS_KEPT = 10;

interface ApiSuiteState {
  suites: ApiSuite[];
  /** The newest run of each suite. */
  lastRuns: Record<string, ApiRun>;
  load: () => Promise<void>;
  /** Create the suite of an imported source, or add the new cases to it. */
  addImport: (inventory: ApiInventory, items: readonly ApiSuiteItem[]) => Promise<ApiSuite>;
  save: (suite: ApiSuite) => Promise<void>;
  remove: (id: string) => Promise<void>;
  saveRun: (run: ApiRun) => Promise<void>;
}

const newestFirst = (suites: ApiSuite[]) => [...suites].sort((a, b) => b.createdAt - a.createdAt);

export const useApiSuiteStore = create<ApiSuiteState>((set, get) => ({
  suites: [],
  lastRuns: {},

  load: async () => {
    const [suites, runs] = await Promise.all([db.apiSuites.toArray(), db.apiRuns.orderBy('startedAt').toArray()]);
    set({ suites: newestFirst(suites), lastRuns: Object.fromEntries(runs.map((r) => [r.suiteId, r])) });
  },

  addImport: async (inventory, items) => {
    const next = upsertSuite(await db.apiSuites.get(suiteId(inventory.sourceKey)), inventory, items, Date.now());
    await get().save(next);
    return next;
  },

  save: async (suite) => {
    set((state) => ({ suites: newestFirst([...state.suites.filter((s) => s.id !== suite.id), suite]) }));
    await db.apiSuites.put(suite);
  },

  remove: async (id) => {
    set((state) => ({ suites: state.suites.filter((s) => s.id !== id) }));
    await db.apiSuites.delete(id);
    await db.apiRuns.where('suiteId').equals(id).delete();
  },

  saveRun: async (run) => {
    set((state) => ({ lastRuns: { ...state.lastRuns, [run.suiteId]: run } }));
    await db.apiRuns.put(run);
    const older = await db.apiRuns.where('suiteId').equals(run.suiteId).sortBy('startedAt');
    await db.apiRuns.bulkDelete(older.slice(0, -RUNS_KEPT).map((r) => r.id));
  },
}));
