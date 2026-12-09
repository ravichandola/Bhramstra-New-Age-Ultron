import crypto from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { RunEvent, RunPhase, RunPlanEntry, RunSnapshot, SuiteRunRequest } from '../../../src/regression/protocol.ts';
import { toRegressionRun } from '../../../src/regression/runModel.ts';
import { summarize } from '../../../src/regression/suite.ts';
import type { RegressionResult } from '../../../src/regression/types.ts';
import type { AuthStore } from './auth.ts';
import { findPreviousRun, writeRunReports } from './reportFiles.ts';
import { pruneRunFolders } from './retention.ts';
import { executeSuiteRun, planOf, type RunnerOptions, type RunnerOutcome } from './runner.ts';

export const MAX_RETAINED_RUNS = 10;

export class RunBusyError extends Error {
  constructor(public readonly activeRunId: string) {
    super('Another regression run is already in progress.');
  }
}

export interface RunState {
  runId: string;
  phase: RunPhase;
  startedAt: number;
  baseUrl: string;
  plan: RunPlanEntry[];
  request: SuiteRunRequest;
  /** Every event so far, so a late subscriber replays the run from the start. */
  events: RunEvent[];
  results: Map<number, RegressionResult>;
  abort: AbortController;
  done: Promise<void>;
  runDir: string;
}

export type SuiteRunner = (req: SuiteRunRequest, opts: RunnerOptions) => Promise<RunnerOutcome>;

export interface RunManagerOptions {
  /** Where each run's evidence lives: `<runsDir>/<runId>/`. Default `~/.bhramastra/runs`. */
  runsDir?: string;
  runner?: SuiteRunner;
  /** Where saved logins live. Default `~/.bhramastra/auth`. */
  authStore?: AuthStore;
  deadlineMs?: number;
  onRunFinished?: (state: RunState) => void | Promise<void>;
}

export const defaultRunsDir = () => join(homedir(), '.bhramastra', 'runs');

/** The single-run lock, the live event log and Stop. No HTTP in here. */
export class SuiteRunManager {
  private readonly runs = new Map<string, RunState>();
  private readonly listeners = new Map<string, Set<(event: RunEvent) => void>>();
  readonly runsDir: string;
  private readonly runner: SuiteRunner;

  constructor(private readonly options: RunManagerOptions = {}) {
    this.runsDir = options.runsDir ?? defaultRunsDir();
    this.runner = options.runner ?? executeSuiteRun;
  }

  get active(): RunState | null {
    for (const run of this.runs.values()) if (run.phase === 'running') return run;
    return null;
  }

  get(runId: string): RunState | undefined {
    return this.runs.get(runId);
  }

  start(request: SuiteRunRequest, baseUrl: string): RunState {
    const active = this.active;
    if (active) throw new RunBusyError(active.runId);
    const runId = crypto.randomUUID();
    const abort = new AbortController();
    const state: RunState = {
      runId,
      phase: 'running',
      startedAt: Date.now(),
      baseUrl,
      plan: planOf(request),
      request,
      events: [],
      results: new Map(),
      abort,
      done: Promise.resolve(),
      runDir: join(this.runsDir, runId),
    };
    this.runs.set(runId, state);
    this.prune();
    try {
      pruneRunFolders(this.runsDir, { protect: [runId] });
    } catch {
      // Retention is housekeeping; a failure must not block a run.
    }
    this.emit(state, { type: 'run-start', runId, startedAt: state.startedAt, baseUrl, tests: state.plan });

    state.done = (async () => {
      let outcome: RunnerOutcome;
      try {
        outcome = await this.runner(request, {
          runId,
          runDir: state.runDir,
          signal: abort.signal,
          deadlineMs: this.options.deadlineMs,
          authStore: this.options.authStore,
          onEvent: (event) => {
            if (event.type === 'test-end') state.results.set(event.index, event.result);
            this.emit(state, event);
          },
        });
      } catch {
        outcome = { outcome: 'error', results: [], durationMs: Date.now() - state.startedAt, errorMessage: 'The test runner failed unexpectedly.' };
      }
      state.phase = outcome.outcome;
      const results = state.plan.map((e) => state.results.get(e.index)).filter((r): r is RegressionResult => !!r);
      this.emit(state, {
        type: 'run-end',
        outcome: outcome.outcome,
        summary: summarize(results),
        durationMs: outcome.durationMs,
        ...(outcome.errorMessage ? { errorMessage: outcome.errorMessage } : {}),
      });
      try {
        this.finalize(state);
        await this.options.onRunFinished?.(state);
      } catch {
        // Writing reports must never take the companion down.
      }
      this.listeners.delete(runId);
    })();
    return state;
  }

  /** Drop every finished run from memory and delete all run folders. Refused while a run is going. */
  purge(): boolean {
    if (this.active) return false;
    for (const id of [...this.runs.keys()]) this.runs.delete(id);
    pruneRunFolders(this.runsDir, { keep: 0, maxAgeMs: 0 });
    return true;
  }

  /** Ask the run to stop. Resolves when the runner has ended. */
  async stop(runId: string): Promise<RunState | undefined> {
    const state = this.runs.get(runId);
    if (!state) return undefined;
    if (state.phase === 'running') {
      state.abort.abort();
      await state.done;
    }
    return state;
  }

  /** Replay past events, then follow live ones until the run ends. Returns an unsubscribe function. */
  subscribe(runId: string, onEvent: (event: RunEvent) => void): (() => void) | undefined {
    const state = this.runs.get(runId);
    if (!state) return undefined;
    for (const event of state.events) onEvent(event);
    if (state.phase !== 'running') return () => {};
    const set = this.listeners.get(runId) ?? new Set();
    set.add(onEvent);
    this.listeners.set(runId, set);
    return () => set.delete(onEvent);
  }

  snapshot(state: RunState): RunSnapshot {
    const statuses: RunSnapshot['statuses'] = {};
    for (const entry of state.plan) {
      const result = state.results.get(entry.index);
      statuses[entry.index] = result ? result.status : 'queued';
    }
    for (const event of state.events) {
      if (event.type === 'test-start' && !state.results.has(event.index)) statuses[event.index] = 'running';
    }
    const end = state.events.find((e): e is Extract<RunEvent, { type: 'run-end' }> => e.type === 'run-end');
    return {
      runId: state.runId,
      phase: state.phase,
      startedAt: state.startedAt,
      baseUrl: state.baseUrl,
      tests: state.plan,
      results: state.plan.map((e) => state.results.get(e.index)).filter((r): r is RegressionResult => !!r),
      statuses,
      ...(end ? { finished: { outcome: end.outcome, summary: end.summary, durationMs: end.durationMs, ...(end.errorMessage ? { errorMessage: end.errorMessage } : {}) } } : {}),
    };
  }

  async closeAll(): Promise<void> {
    const active = this.active;
    if (!active) return;
    active.abort.abort();
    await active.done;
  }

  /** Write run.json and the HTML, JSON and JUnit reports next to the evidence, then apply retention. */
  private finalize(state: RunState): void {
    const run = toRegressionRun(this.snapshot(state), state.request.suiteId);
    writeRunReports(state.runDir, run, state.request.suiteName ?? 'Regression suite', findPreviousRun(this.runsDir, run));
    pruneRunFolders(this.runsDir, { protect: [state.runId] });
  }

  private emit(state: RunState, event: RunEvent): void {
    state.events.push(event);
    for (const listener of this.listeners.get(state.runId) ?? []) listener(event);
  }

  private prune(): void {
    const finished = [...this.runs.values()].filter((r) => r.phase !== 'running').sort((a, b) => a.startedAt - b.startedAt);
    while (this.runs.size > MAX_RETAINED_RUNS && finished.length) this.runs.delete(finished.shift()!.runId);
  }
}
