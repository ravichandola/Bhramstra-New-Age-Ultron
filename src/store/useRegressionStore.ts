import { create } from 'zustand';
import type { RunSnapshot } from '../regression/protocol';
import { profileForOrigin, suiteOrigin } from '../regression/auth';
import { buildSuiteRequest, failedTestCaseIds, toRegressionRun } from '../regression/runModel';
import type { RegressionResult, ResultStatus } from '../regression/types';
import type { AllowedOriginEntry } from '../scan/messages';
import type { TestCasePreparer } from '../testcase/prepare';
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
  /** The suite of the current (or last) run: the person may open another one while it runs. */
  runSuiteId: string | null;
  /** Live status of each test case in the current (or last) run, by test case id. */
  statuses: Record<string, RowStatus>;
  results: Record<string, RegressionResult>;
  headed: boolean;
  /** How many tests run at the same time. */
  workers: number;
  error: { message: string; code?: string } | null;
  /** Typed for runs only. Kept in memory, never stored, cleared with the panel. */
  credentials: { username: string; password: string };
  /** Whether a login is saved in the companion for the suite's address. */
  savedLogin: { exists: boolean; savedAt?: number } | null;
  /** idle, or the window is open and waiting for the person to sign in and press Done. */
  loginPhase: 'idle' | 'opening' | 'waiting' | 'saving';
  loginId: string | null;
  /** Addresses the companion may test besides local ones, as the companion last reported them. */
  allowed: AllowedOriginEntry[];
  /** An allow or remove is in progress, or it failed. */
  allowBusy: boolean;
  allowError: string | null;
  /** The panel does not start the companion just to list: a missing companion leaves the list empty. */
  loadAllowed: () => Promise<void>;
  /** Allow one address. Clears a "not allowed" error, so the person can press Run suite again. */
  allowOrigin: (origin: string) => Promise<boolean>;
  removeAllowed: (origin: string) => Promise<void>;
  setCredentials: (c: Partial<{ username: string; password: string }>) => void;
  /** Mark the suite as needing a login (creates the profile name from its address) or clear it. */
  setNeedsLogin: (needs: boolean) => Promise<void>;
  refreshLogin: () => Promise<void>;
  startLogin: () => Promise<void>;
  finishLogin: () => Promise<void>;
  forgetLogin: () => Promise<void>;
  /** Fetch a report, the bundle or an artifact of the current run from the companion. */
  fetchRunFile: (file: 'report.html' | 'report.json' | 'report.xml' | 'bundle.zip' | 'artifact', path?: string) => Promise<{ base64: string; contentType: string } | null>;
  setHeaded: (headed: boolean) => void;
  setWorkers: (workers: number) => void;
  /**
   * Run the suite (or only `only` when re-running failed tests). `prepare` turns stored test cases into what is
   * replayed (data rows, ...); the panel passes it so the store knows nothing about the stages.
   */
  start: (opts?: {
    only?: ReadonlySet<string>;
    prepare?: TestCasePreparer;
    credentials?: RegressionState['credentials'];
    workers?: number;
  }) => Promise<void>;
  /** Runs again only what failed last time: a failed data row runs alone, not its whole test case. */
  rerunFailed: (opts?: { prepare?: TestCasePreparer }) => Promise<void>;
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
    const suiteId = get().runSuiteId ?? useSuiteStore.getState().suite?.id ?? 'default-suite';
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
    runSuiteId: null,
    statuses: {},
    results: {},
    headed: false,
    workers: 1,
    error: null,
    credentials: { username: '', password: '' },
    allowed: [],
    allowBusy: false,
    allowError: null,
    savedLogin: null,
    loginPhase: 'idle',
    loginId: null,

    setHeaded: (headed) => set({ headed }),
    setWorkers: (workers) => set({ workers }),

    loadAllowed: async () => {
      try {
        set({ allowed: await client.allowedOrigins() });
      } catch {
        // Companion not running: nothing is allowed beyond local addresses until it starts.
      }
    },

    allowOrigin: async (origin) => {
      if (get().allowBusy) return false;
      set({ allowBusy: true, allowError: null });
      try {
        const allowed = await client.allowOrigin(origin);
        set((state) => ({ allowed, allowBusy: false, error: state.error?.code === 'origin_not_allowed' ? null : state.error }));
        return true;
      } catch (e) {
        set({ allowBusy: false, allowError: messageOf(e) });
        return false;
      }
    },

    removeAllowed: async (origin) => {
      if (get().allowBusy) return;
      set({ allowBusy: true, allowError: null });
      try {
        set({ allowed: await client.removeOrigin(origin), allowBusy: false });
      } catch (e) {
        set({ allowBusy: false, allowError: messageOf(e) });
      }
    },
    setCredentials: (c) => set((state) => ({ credentials: { ...state.credentials, ...c } })),

    setNeedsLogin: async (needs) => {
      const suites = useSuiteStore.getState();
      const suite = suites.suite;
      if (!suite) return;
      if (!needs) {
        await suites.setAuthProfile(undefined);
        set({ savedLogin: null });
        return;
      }
      const origin = suiteOrigin(suite, useTestCaseStore.getState().testCases);
      const profile = origin ? profileForOrigin(origin) : null;
      if (!profile) {
        set({ error: { message: 'Enter the address to test first, so the login can be saved for it.' } });
        return;
      }
      await suites.setAuthProfile(profile);
      await get().refreshLogin();
    },

    refreshLogin: async () => {
      const profile = useSuiteStore.getState().suite?.authProfile;
      if (!profile) return set({ savedLogin: null });
      try {
        set({ savedLogin: await client.authStatus(profile) });
      } catch {
        set({ savedLogin: null });
      }
    },

    startLogin: async () => {
      const suite = useSuiteStore.getState().suite;
      const origin = suite ? suiteOrigin(suite, useTestCaseStore.getState().testCases) : null;
      const profile = suite?.authProfile ?? (origin ? profileForOrigin(origin) : null);
      if (!suite || !origin || !profile) {
        set({ error: { message: 'Enter the address to test first, then log in.' } });
        return;
      }
      set({ loginPhase: 'opening', error: null });
      try {
        const started = await client.loginStart({ baseUrl: origin, loginPath: suite.login?.loginPath || '/', profile });
        if (!suite.authProfile) await useSuiteStore.getState().setAuthProfile(started.profile);
        set({ loginPhase: 'waiting', loginId: started.loginId });
      } catch (e) {
        set({ loginPhase: 'idle', error: { message: messageOf(e), code: codeOf(e) } });
      }
    },

    finishLogin: async () => {
      const { loginId } = get();
      if (!loginId) return;
      set({ loginPhase: 'saving' });
      try {
        await client.loginFinish(loginId);
        set({ loginPhase: 'idle', loginId: null });
        await get().refreshLogin();
      } catch (e) {
        set({ loginPhase: 'waiting', error: { message: messageOf(e), code: codeOf(e) } });
      }
    },

    fetchRunFile: async (file, path) => {
      const runId = get().runId;
      if (!runId) return null;
      try {
        return await client.runFile(runId, file, path);
      } catch (e) {
        set({ error: { message: messageOf(e), code: codeOf(e) } });
        return null;
      }
    },

    forgetLogin: async () => {
      const profile = useSuiteStore.getState().suite?.authProfile;
      if (!profile) return;
      try {
        await client.forget(profile);
      } catch (e) {
        set({ error: { message: messageOf(e), code: codeOf(e) } });
      }
      await get().refreshLogin();
    },

    start: async (opts) => {
      const { phase, headed } = get();
      if (phase === 'starting' || phase === 'running' || phase === 'stopping') return;
      const suite = useSuiteStore.getState().suite;
      if (!suite) {
        set({ error: { message: 'The suite is still loading.' } });
        return;
      }
      const built = buildSuiteRequest(suite, useTestCaseStore.getState().testCases, { headed, workers: opts?.workers ?? get().workers, only: opts?.only, prepare: opts?.prepare, credentials: opts?.credentials ?? get().credentials });
      if (!built.ok) {
        set({ error: { message: built.error } });
        return;
      }
      const queued: Record<string, RowStatus> = {};
      for (const item of built.request.items) queued[item.testCase.id] = 'queued';
      set({ phase: 'starting', error: null, statuses: queued, results: {}, runId: null, runSuiteId: suite.id });
      try {
        const started = await client.start(built.request);
        set({ phase: 'running', runId: started.runId });
        pollTimer = setTimeout(() => void poll(started.runId), 300);
      } catch (e) {
        set({ phase: 'idle', statuses: {}, error: { message: messageOf(e), code: codeOf(e) } });
      }
    },

    rerunFailed: async (opts) => {
      const { suite, runs } = useSuiteStore.getState();
      const last = runs.find((run) => run.suiteId === suite?.id);
      const ids = new Set(failedTestCaseIds(last));
      if (ids.size === 0) {
        set({ error: { message: 'No failed tests in the last run.' } });
        return;
      }
      await get().start({ only: ids, prepare: opts?.prepare });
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
      set({ phase: 'idle', runId: null, statuses: {}, results: {}, error: null, allowed: [], allowBusy: false, allowError: null, credentials: { username: '', password: '' }, savedLogin: null, loginPhase: 'idle', loginId: null });
    },
  };
});
