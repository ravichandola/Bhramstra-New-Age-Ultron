import type { RegressionResult, ResultStatus, RunSummary } from './types';
import type { TestCase } from '../testcase/types';

/** What the panel sends to start a run. Data only: the companion builds every spec itself. */
export interface SuiteRunRequest {
  /** Typed for this run only, for recorded steps that type a password. Handled like `auth.credentials`. */
  stepPassword?: string;
  suiteId: string;
  /** Shown in the report. */
  suiteName?: string;
  /** Environment override for every test (an origin). Absent: each test uses the address it was recorded on. */
  baseUrl?: string;
  /** Show the browser window. Default headless. */
  headed?: boolean;
  /** How many tests run at the same time (1 to MAX_WORKERS). Default 1: one after another, in order. */
  workers?: number;
  /** Authorized test cases to run, in order. */
  items: { testCase: TestCase }[];
  /** The suite needs a login. Absent: tests run without one. */
  auth?: SuiteAuth;
}

export const MAX_WORKERS = 8;

export type AuthProvider = 'form' | 'github' | 'microsoft' | 'google';

/** How the setup project signs in. Fixed, validated fields: never code. */
export interface SuiteLogin {
  /** Page that shows the sign-in form (or starts the redirect to the provider). Default /login. */
  loginPath?: string;
  /** An authenticated page, used to check that a saved login still works. Default /. */
  probePath?: string;
  provider?: AuthProvider;
  usernameSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
}

export interface SuiteAuth extends SuiteLogin {
  /** Name of the saved login state in the companion (`~/.bhramastra/auth/<profile>.json`). */
  profile: string;
  /**
   * For this run only. The companion hands them to the browser through its own environment and never
   * writes them to disk, specs, logs, reports or artifacts. Without them a saved login must still be valid.
   */
  credentials?: { username: string; password: string };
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

/**
 * The address a "not allowed" answer from the companion is about, or null. The companion words it as
 * "Origin https://x.test is not a local development address ..."; only a bare http(s) origin is returned.
 */
export function blockedOriginOf(message: string): string | null {
  const match = /Origin (https?:\/\/[^\s/]+) is not a local development address/.exec(message);
  if (!match?.[1]) return null;
  try {
    const url = new URL(match[1]);
    return url.origin === match[1] ? url.origin : null;
  } catch {
    return null;
  }
}
