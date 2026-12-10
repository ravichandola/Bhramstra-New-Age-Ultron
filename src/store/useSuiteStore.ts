import { create } from 'zustand';
import { addItems, cleanSuiteName, createSuite, moveItem, newSuite, normalizeBaseUrl, patchItem, removeItem, syncSuiteItems } from '../regression/suite';
import type { RegressionRun, Suite, SuiteItem } from '../regression/types';
import { db } from '../storage/db';
import { shareRecord, tagForWorkspace, visibleHere } from '../backend/recordSync';
import { shareTarget } from '../backend/shareTarget';
import type { TestCase } from '../testcase/types';

/** The newest runs kept in storage for each suite, per the plan's retention of the last 10. */
export const MAX_STORED_RUNS = 10;

const ACTIVE_KEY = 'bhramastra.activeSuite';
const readActive = (): string | null => {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
};
const writeActive = (id: string) => {
  try {
    localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    // Not remembered: the first suite opens next time.
  }
};

interface SuiteState {
  /** Every automation suite, oldest first. */
  suites: Suite[];
  /** The suite shown and run now. */
  suite: Suite | null;
  runs: RegressionRun[];
  /** The last problem (for example an invalid base URL), shown next to the field. */
  error: string | null;
  /** Load (or create) the suite and its saved runs. */
  load: () => Promise<void>;
  /** Drop test cases that were deleted or are no longer authorized from every suite. Nothing is added by itself. */
  sync: (testCases: readonly TestCase[]) => Promise<void>;
  /** Make a new empty suite and open it. Returns its id, or null when the name is empty. */
  create: (name: string) => Promise<string | null>;
  select: (id: string) => void;
  rename: (name: string) => Promise<void>;
  /** Delete a suite and its saved runs. The last suite cannot be deleted. */
  removeSuite: (id: string) => Promise<void>;
  addCases: (testCaseIds: readonly string[]) => Promise<void>;
  removeCase: (testCaseId: string) => Promise<void>;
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
  // A suite changed while a workspace is open is shared with it.
  const commit = async (changed: Suite) => {
    const suite = tagForWorkspace(changed);
    set((state) => ({ suite: state.suite?.id === suite.id ? suite : state.suite, suites: state.suites.map((x) => (x.id === suite.id ? suite : x)), error: null }));
    await db.suites.put(suite);
    await shareRecord('suites', suite);
  };

  return {
    suites: [],
    suite: null,
    runs: [],
    error: null,

    load: async () => {
      const [all, allRuns] = await Promise.all([db.suites.toArray(), db.regressionRuns.toArray()]);
      // Suites of another workspace stay stored but are not shown.
      const stored = all.filter(visibleHere);
      const runs = allRuns.filter(visibleHere);
      const suites = [...stored].sort((a, b) => a.createdAt - b.createdAt);
      if (suites.length === 0) {
        const first = newSuite();
        await db.suites.put(first);
        suites.push(first);
      }
      const wanted = readActive();
      const suite = suites.find((x) => x.id === wanted) ?? suites[0]!;
      set({ suites, suite, runs: newestFirst(runs), error: null });
    },

    sync: async (testCases) => {
      const { suites } = get();
      if (suites.length === 0) {
        await get().load();
      }
      for (const current of get().suites) {
        const next = syncSuiteItems(current, testCases);
        if (next !== current) await commit(next);
      }
    },

    create: async (name) => {
      const cleaned = cleanSuiteName(name);
      if (!cleaned) {
        set({ error: 'Give the suite a name.' });
        return null;
      }
      const suite = tagForWorkspace(createSuite(cleaned));
      await db.suites.put(suite);
      await shareRecord('suites', suite);
      writeActive(suite.id);
      set((state) => ({ suites: [...state.suites, suite], suite, error: null }));
      return suite.id;
    },

    select: (id) => {
      const suite = get().suites.find((x) => x.id === id);
      if (!suite) return;
      writeActive(id);
      set({ suite, error: null });
    },

    rename: async (name) => {
      const suite = get().suite;
      const cleaned = cleanSuiteName(name);
      if (!suite) return;
      if (!cleaned) {
        set({ error: 'Give the suite a name.' });
        return;
      }
      await commit({ ...suite, name: cleaned });
    },

    removeSuite: async (id) => {
      const { suites, runs } = get();
      if (suites.length <= 1 || !suites.some((x) => x.id === id)) return;
      const rest = suites.filter((x) => x.id !== id);
      const staleRuns = runs.filter((r) => r.suiteId === id).map((r) => r.id);
      const gone = suites.find((x) => x.id === id)!;
      await db.suites.delete(id);
      await shareRecord('suites', gone, true);
      if (staleRuns.length) await db.regressionRuns.bulkDelete(staleRuns);
      const suite = get().suite?.id === id ? rest[0]! : get().suite;
      if (suite) writeActive(suite.id);
      set({ suites: rest, suite, runs: runs.filter((r) => r.suiteId !== id), error: null });
    },

    addCases: async (testCaseIds) => {
      const suite = get().suite;
      if (!suite) return;
      const next = addItems(suite, testCaseIds);
      if (next !== suite) await commit(next);
    },

    removeCase: async (testCaseId) => {
      const suite = get().suite;
      if (!suite) return;
      const next = removeItem(suite, testCaseId);
      if (next !== suite) await commit(next);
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

    saveRun: async (finished) => {
      // A run of a shared suite is shared too (with its failure screenshots, see recordSync).
      const suiteOfRun = get().suites.find((x) => x.id === finished.suiteId);
      const shared = suiteOfRun?.workspaceId && suiteOfRun.workspaceId === shareTarget()?.workspaceId;
      const run = shared ? { ...finished, workspaceId: suiteOfRun.workspaceId } : finished;
      await db.regressionRuns.put(run);
      if (shared) await shareRecord('regression_runs', run);
      const all = newestFirst((await db.regressionRuns.toArray()).filter(visibleHere));
      // The newest runs of each suite are kept, so a busy suite does not push out another suite's history.
      const seen = new Map<string, number>();
      const keep: RegressionRun[] = [];
      const stale: string[] = [];
      for (const r of all) {
        const n = (seen.get(r.suiteId) ?? 0) + 1;
        seen.set(r.suiteId, n);
        if (n <= MAX_STORED_RUNS) keep.push(r);
        else stale.push(r.id);
      }
      if (stale.length) await db.regressionRuns.bulkDelete(stale);
      set({ runs: keep });
    },

    reset: () => set({ suites: [], suite: null, runs: [], error: null }),
  };
});
