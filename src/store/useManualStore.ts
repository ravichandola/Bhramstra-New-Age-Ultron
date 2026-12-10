import { create } from 'zustand';
import { addCases, cleanName, createManualSuite, finishRun, isFinished, MAX_MANUAL_RUNS_PER_SUITE, moveCase, pruneManualSuite, removeCase, setNote, setResult, startRun } from '../manual/model';
import type { ManualRun, ManualStatus, ManualSuite } from '../manual/types';
import { db } from '../storage/db';
import { shareRecord, tagForWorkspace, visibleHere } from '../backend/recordSync';
import type { TestCase } from '../testcase/types';

const ACTIVE_KEY = 'bhramastra.activeManualSuite';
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

const newestFirst = (runs: ManualRun[]) => [...runs].sort((a, b) => b.startedAt - a.startedAt);

interface ManualState {
  suites: ManualSuite[];
  suite: ManualSuite | null;
  /** Every saved run, newest first. A run without `finishedAt` is still in progress. */
  runs: ManualRun[];
  tester: string;
  error: string | null;
  load: () => Promise<void>;
  /** Drop test cases that were deleted or are no longer authorized. */
  sync: (testCases: readonly TestCase[]) => Promise<void>;
  create: (name: string) => Promise<string | null>;
  select: (id: string) => void;
  rename: (name: string) => Promise<void>;
  removeSuite: (id: string) => Promise<void>;
  addCases: (ids: readonly string[]) => Promise<void>;
  removeCase: (id: string) => Promise<void>;
  move: (id: string, delta: -1 | 1) => Promise<void>;
  setTester: (name: string) => void;
  /** Start a run of the open suite, or return the one already in progress. */
  start: (testCases: readonly TestCase[]) => Promise<void>;
  mark: (testCaseId: string, status: ManualStatus) => Promise<void>;
  note: (testCaseId: string, note: string) => Promise<void>;
  finish: () => Promise<void>;
  /** Throw away the run in progress. */
  discard: () => Promise<void>;
  reset: () => void;
}

/** The run of the open suite that is still in progress, if any. */
export const inProgressRun = (state: Pick<ManualState, 'suite' | 'runs'>): ManualRun | undefined =>
  state.suite ? state.runs.find((r) => r.suiteId === state.suite!.id && !isFinished(r)) : undefined;

export const useManualStore = create<ManualState>((set, get) => {
  // A suite changed while a workspace is open is shared with it; its runs are shared once finished.
  const commitSuite = async (changed: ManualSuite) => {
    const suite = tagForWorkspace(changed);
    set((state) => ({ suite: state.suite?.id === suite.id ? suite : state.suite, suites: state.suites.map((x) => (x.id === suite.id ? suite : x)), error: null }));
    await db.manualSuites.put(suite);
    await shareRecord('manual_suites', suite);
  };
  const commitRun = async (changed: ManualRun) => {
    const workspaceId = get().suites.find((x) => x.id === changed.suiteId)?.workspaceId;
    const run = workspaceId ? { ...changed, workspaceId } : changed;
    set((state) => ({ runs: state.runs.some((r) => r.id === run.id) ? state.runs.map((r) => (r.id === run.id ? run : r)) : newestFirst([run, ...state.runs]) }));
    await db.manualRuns.put(run);
    if (isFinished(run)) await shareRecord('manual_runs', run);
  };

  return {
    suites: [],
    suite: null,
    runs: [],
    tester: '',
    error: null,

    load: async () => {
      const [all, allRuns] = await Promise.all([db.manualSuites.toArray(), db.manualRuns.toArray()]);
      const stored = all.filter(visibleHere);
      const runs = allRuns.filter(visibleHere);
      const suites = [...stored].sort((a, b) => a.createdAt - b.createdAt);
      const wanted = readActive();
      set({ suites, suite: suites.find((x) => x.id === wanted) ?? suites[0] ?? null, runs: newestFirst(runs), error: null });
    },

    sync: async (testCases) => {
      for (const current of get().suites) {
        const next = pruneManualSuite(current, testCases);
        if (next !== current) await commitSuite(next);
      }
    },

    create: async (name) => {
      const cleaned = cleanName(name);
      if (!cleaned) {
        set({ error: 'Give the suite a name.' });
        return null;
      }
      const suite = tagForWorkspace(createManualSuite(cleaned));
      await db.manualSuites.put(suite);
      await shareRecord('manual_suites', suite);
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
      const cleaned = cleanName(name);
      if (!suite) return;
      if (!cleaned) {
        set({ error: 'Give the suite a name.' });
        return;
      }
      await commitSuite({ ...suite, name: cleaned });
    },

    removeSuite: async (id) => {
      const { suites, runs } = get();
      if (!suites.some((x) => x.id === id)) return;
      const rest = suites.filter((x) => x.id !== id);
      const goneRuns = runs.filter((r) => r.suiteId === id).map((r) => r.id);
      const gone = suites.find((x) => x.id === id)!;
      await db.manualSuites.delete(id);
      await shareRecord('manual_suites', gone, true);
      if (goneRuns.length) await db.manualRuns.bulkDelete(goneRuns);
      const suite = get().suite?.id === id ? rest[0] ?? null : get().suite;
      if (suite) writeActive(suite.id);
      set({ suites: rest, suite, runs: runs.filter((r) => r.suiteId !== id), error: null });
    },

    addCases: async (ids) => {
      const suite = get().suite;
      if (!suite) return;
      const next = addCases(suite, ids);
      if (next !== suite) await commitSuite(next);
    },

    removeCase: async (id) => {
      const suite = get().suite;
      if (!suite) return;
      const next = removeCase(suite, id);
      if (next !== suite) await commitSuite(next);
    },

    move: async (id, delta) => {
      const suite = get().suite;
      if (!suite) return;
      const next = moveCase(suite, id, delta);
      if (next !== suite) await commitSuite(next);
    },

    setTester: (name) => set({ tester: name.slice(0, 80) }),

    start: async (testCases) => {
      const state = get();
      if (!state.suite || inProgressRun(state)) return;
      const run = startRun(state.suite, testCases, state.tester);
      if (run.results.length === 0) {
        set({ error: 'Add test cases to the suite first.' });
        return;
      }
      await commitRun(run);
    },

    mark: async (testCaseId, status) => {
      const run = inProgressRun(get());
      if (run) await commitRun(setResult(run, testCaseId, status));
    },

    note: async (testCaseId, note) => {
      const run = inProgressRun(get());
      if (run) await commitRun(setNote(run, testCaseId, note));
    },

    finish: async () => {
      const run = inProgressRun(get());
      if (!run) return;
      await commitRun(finishRun(run));
      // Keep the newest runs of each suite.
      const finished = get().runs.filter((r) => r.suiteId === run.suiteId && isFinished(r));
      const stale = finished.slice(MAX_MANUAL_RUNS_PER_SUITE).map((r) => r.id);
      if (stale.length) {
        await db.manualRuns.bulkDelete(stale);
        set((state) => ({ runs: state.runs.filter((r) => !stale.includes(r.id)) }));
      }
    },

    discard: async () => {
      const run = inProgressRun(get());
      if (!run) return;
      await db.manualRuns.delete(run.id);
      set((state) => ({ runs: state.runs.filter((r) => r.id !== run.id) }));
    },

    reset: () => set({ suites: [], suite: null, runs: [], tester: '', error: null }),
  };
});
