import { create } from 'zustand';
import type { RunSnapshot } from '../regression/protocol';
import { buildSuiteRequest, failedTestCaseIds, toRegressionRun } from '../regression/runModel';
import type { RegressionResult, ResultStatus } from '../regression/types';
import { chromeRegressionClient, RegressionError, type RegressionClient } from '../services/regressionService';
import { useSuiteStore } from './useSuiteStore';
import { useTestCaseStore } from './useTestCaseStore';

export type RowStatus = 'queued' | 'running' | ResultStatus;
export type RegressionPhase = 'idle' | 'starting' | 'running' | 'stopping' | 'done';

export const POLL_INTERVAL_MS = 1000;
const MAX_POLL_FAILURES = 4;

interface RegressionState {
  phase: RegressionPhase;
  runId: string | null;
  /** Live status of each test case in the current (or last) run, by test case id. */
  statuses: Record<string, RowStatus>;
  results: Record<string, RegressionResult>;
  headed: boolean;
  error: { message: string; code?: string } | null;
  setHeaded: (headed: boolean) => void;
  /** Run the suite (or only `only` when re-running failed tests). */
  start: (opts?: { only?: ReadonlySet<string> }) => Promise<void>;
  rerunFailed: () => Promise<void>;
  stop: () => Promise<void>;
  reset: () => void;
}

let client: RegressionClient = chromeRegressionClient;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let pollInterval = POLL_INTERVAL_MS;

/** Tests swap the companion client and the poll interval. */
export function configureRegression(next: { client?: RegressionClient; pollIntervalMs?: number }): void {
  if (next.client) client = next.client;
  if (next.pollIntervalMs !== undefined) pollInterval = next.pollIntervalMs;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
const codeOf = (e: unknown) => (e instanceof RegressionError ? e.code : undefined);

export const useRegressionStore = create<RegressionState>((set, get) => {
  const clearTimer = () => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = undefined;
  };

  const apply = (snapshot: RunSnapshot) => {
    const statuses: Record<string, RowStatus> = {};
    const results: Record<string, RegressionResult> = {};
    for (const test of snapshot.tests) statuses[test.testCaseId] = snapshot.statuses[test.index] ?? 'queued';
    for (const r of snapshot.results) results[r.testCaseId] = r;
    set({ statuses, results });
  };

  const finish = async (snapshot: RunSnapshot) => {
    clearTimer();
    apply(snapshot);
    const suiteId = useSuiteStore.getState().suite?.id ?? 'default-suite';
    await useSuiteStore.getState().saveRun(toRegressionRun(snapshot, suiteId));
    set({ phase: 'done', error: snapshot.finished?.outcome === 'error' ? { message: snapshot.finished.errorMessage ?? 'The run could not finish.' } : null });
  };

  const poll = async (runId: string, failures = 0): Promise<void> => {
    if (get().runId !== runId) return;
    try {
      const snapshot = await client.get(runId);
      if (get().runId !== runId) return;
      apply(snapshot);
      if (snapshot.phase !== 'running') {
        await finish(snapshot);
        return;
      }
      pollTimer = setTimeout(() => void poll(runId), pollInterval);
    } catch (e) {
      if (failures + 1 >= MAX_POLL_FAILURES) {
        clearTimer();
        set({ phase: 'done', error: { message: 'Lost contact with the local companion. The run may still be going: check it, then run again.', code: codeOf(e) } });
        return;
      }
      pollTimer = setTimeout(() => void poll(runId, failures + 1), pollInterval);
    }
  };

  return {
    phase: 'idle',
    runId: null,
    statuses: {},
    results: {},
    headed: false,
    error: null,

    setHeaded: (headed) => set({ headed }),

    start: async (opts) => {
      const { phase, headed } = get();
      if (phase === 'starting' || phase === 'running' || phase === 'stopping') return;
      const suite = useSuiteStore.getState().suite;
      if (!suite) {
        set({ error: { message: 'The suite is still loading.' } });
        return;
      }
      const built = buildSuiteRequest(suite, useTestCaseStore.getState().testCases, { headed, only: opts?.only });
      if (!built.ok) {
        set({ error: { message: built.error } });
        return;
      }
      const queued: Record<string, RowStatus> = {};
      for (const item of built.request.items) queued[item.testCase.id] = 'queued';
      set({ phase: 'starting', error: null, statuses: queued, results: {}, runId: null });
      try {
        const started = await client.start(built.request);
        set({ phase: 'running', runId: started.runId });
        pollTimer = setTimeout(() => void poll(started.runId), 300);
      } catch (e) {
        set({ phase: 'idle', statuses: {}, error: { message: messageOf(e), code: codeOf(e) } });
      }
    },

    rerunFailed: async () => {
      const last = useSuiteStore.getState().runs[0];
      const ids = new Set(failedTestCaseIds(last));
      if (ids.size === 0) {
        set({ error: { message: 'No failed tests in the last run.' } });
        return;
      }
      await get().start({ only: ids });
    },

    stop: async () => {
      const { runId, phase } = get();
      if (!runId || phase !== 'running') return;
      set({ phase: 'stopping' });
      clearTimer();
      try {
        await finish(await client.stop(runId));
      } catch (e) {
        set({ phase: 'running', error: { message: messageOf(e), code: codeOf(e) } });
        pollTimer = setTimeout(() => void poll(runId), pollInterval);
      }
    },

    reset: () => {
      clearTimer();
      set({ phase: 'idle', runId: null, statuses: {}, results: {}, error: null });
    },
  };
});
