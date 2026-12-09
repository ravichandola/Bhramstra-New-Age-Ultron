import type { RegressionResult, ResultStatus, RunSummary } from './types';
import type { TestCase } from '../testcase/types';

/** What the panel sends to start a run. Data only: the companion builds every spec itself. */
export interface SuiteRunRequest {
  suiteId: string;
  /** Environment override for every test (an origin). Absent: each test uses the address it was recorded on. */
  baseUrl?: string;
  /** Show the browser window. Default headless. */
  headed?: boolean;
  /** Authorized test cases to run, in order. */
  items: { testCase: TestCase }[];
  /** Name of a saved login state to load into every test (see POST /v1/auth/login-once). */
  authProfile?: string;
}

export interface RunPlanEntry {
  index: number;
  testCaseId: string;
  title: string;
}

/** One NDJSON line of GET /v1/runs/:id/events. */
export type RunEvent =
  | { type: 'run-start'; runId: string; startedAt: number; baseUrl: string; tests: RunPlanEntry[] }
  | { type: 'auth'; status: 'checking' | 'ok' | 'refreshing' | 'failed'; message?: string }
  | { type: 'test-start'; index: number; testCaseId: string; attempt: number }
  | { type: 'test-end'; index: number; result: RegressionResult }
  | {
      type: 'run-end';
      outcome: 'completed' | 'stopped' | 'error';
      summary: RunSummary;
      durationMs: number;
      errorMessage?: string;
    };

export type RunPhase = 'running' | 'completed' | 'stopped' | 'error';

/** GET /v1/runs/:id */
export interface RunSnapshot {
  runId: string;
  phase: RunPhase;
  startedAt: number;
  baseUrl: string;
  tests: RunPlanEntry[];
  results: RegressionResult[];
  statuses: Record<number, ResultStatus | 'queued' | 'running'>;
  /** Present once the run is over. */
  finished?: { outcome: 'completed' | 'stopped' | 'error'; summary: RunSummary; durationMs: number; errorMessage?: string };
}
