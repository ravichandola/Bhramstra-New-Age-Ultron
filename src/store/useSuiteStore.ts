import { create } from 'zustand';
import { moveItem, newSuite, normalizeBaseUrl, patchItem, syncSuiteItems } from '../regression/suite';
import type { RegressionRun, Suite, SuiteItem } from '../regression/types';
import { db } from '../storage/db';
import type { TestCase } from '../testcase/types';

/** The newest runs kept in storage, per the plan's retention of the last 10. */
export const MAX_STORED_RUNS = 10;

interface SuiteState {
  suite: Suite | null;
  runs: RegressionRun[];
  /** The last problem (for example an invalid base URL), shown next to the field. */
  error: string | null;
  /** Load (or create) the suite and its saved runs. */
  load: () => Promise<void>;
  /** Add newly authorized test cases and drop deleted or no longer authorized ones. */
  sync: (testCases: readonly TestCase[]) => Promise<void>;
  setBaseUrl: (raw: string) => Promise<boolean>;
  setAuthProfile: (profile: string | undefined) => Promise<void>;
  setLogin: (login: Suite['login']) => Promise<void>;
  patchItem: (testCaseId: string, patch: Partial<Pick<SuiteItem, 'enabled' | 'mode'>>) => Promise<void>;
  move: (testCaseId: string, delta: -1 | 1) => Promise<void>;
  saveRun: (run: RegressionRun) => Promise<void>;
  reset: () => void;
}

const newestFirst = (runs: RegressionRun[]) => [...runs].sort((a, b) => b.startedAt - a.startedAt);

export const useSuiteStore = create<SuiteState>((set, get) => {
  const commit = async (suite: Suite) => {
    set({ suite, error: null });
    await db.suites.put(suite);
  };

  return {
    suite: null,
    runs: [],
    error: null,

    load: async () => {
      const [suites, runs] = await Promise.all([db.suites.toArray(), db.regressionRuns.toArray()]);
      const suite = suites[0] ?? newSuite();
      if (!suites[0]) await db.suites.put(suite);
      set({ suite, runs: newestFirst(runs), error: null });
    },

    sync: async (testCases) => {
      const current = get().suite ?? (await db.suites.toArray())[0] ?? newSuite();
      const next = syncSuiteItems(current, testCases);
      if (next !== current || !get().suite) await commit(next);
    },

    setBaseUrl: async (raw) => {
      const suite = get().suite;
      if (!suite) return false;
      const parsed = normalizeBaseUrl(raw);
      if (!parsed.ok) {
        set({ error: parsed.error });
        return false;
      }
      await commit({ ...suite, baseUrl: parsed.value });
      return true;
    },

    setAuthProfile: async (profile) => {
      const suite = get().suite;
      if (suite) await commit({ ...suite, authProfile: profile });
    },

    setLogin: async (login) => {
      const suite = get().suite;
      if (suite) await commit({ ...suite, login });
    },

    patchItem: async (testCaseId, patch) => {
      const suite = get().suite;
      if (suite) await commit(patchItem(suite, testCaseId, patch));
    },

    move: async (testCaseId, delta) => {
      const suite = get().suite;
      if (!suite) return;
      const next = moveItem(suite, testCaseId, delta);
      if (next !== suite) await commit(next);
    },

    saveRun: async (run) => {
      await db.regressionRuns.put(run);
      const all = newestFirst(await db.regressionRuns.toArray());
      const stale = all.slice(MAX_STORED_RUNS).map((r) => r.id);
      if (stale.length) await db.regressionRuns.bulkDelete(stale);
      set({ runs: all.slice(0, MAX_STORED_RUNS) });
    },

    reset: () => set({ suite: null, runs: [], error: null }),
  };
});
