import type { SuiteLogin } from './protocol';

/** passed on the first try, failed after every attempt, flaky = passed only on a retry, skipped = never ran. */
export type ResultStatus = 'passed' | 'failed' | 'flaky' | 'skipped';

/** Isolated tests each get a fresh browser context. Serial tests share one, in order, for dependent journeys. */
export type SuiteItemMode = 'isolated' | 'serial';

export interface SuiteItem {
  testCaseId: string;
  order: number;
  mode: SuiteItemMode;
  /** Left out of the run without removing it from the suite. */
  enabled: boolean;
}

export interface Suite {
  id: string;
  name: string;
  /** Environment every test runs against. Empty means each test uses the address it was recorded on. */
  baseUrl: string;
  items: SuiteItem[];
  /** Name of the saved login state in the companion, if the suite needs one. */
  authProfile?: string;
  /** How to sign in (no credentials: those are typed per run and never stored). */
  login?: SuiteLogin;
  createdAt: number;
}

export interface ArtifactRef {
  kind: 'screenshot' | 'trace' | 'context' | 'video';
  /** Path below the run folder, as served by the companion artifacts route. */
  path: string;
  /** Which attempt it came from (0 = first). The first failed attempt is always kept. */
  attempt: number;
}

export interface StepCoverage {
  /** Replayed steps in the test. */
  steps: number;
  /** Steps that ended in a real assertion, as opposed to a step that only ran. */
  asserted: number;
}

/** One step the test actually ran, in order. Steps after a failure never ran and are not listed. */
export interface ExecutedStep {
  title: string;
  status: 'passed' | 'failed';
  durationMs?: number;
}

export interface RegressionResult {
  testCaseId: string;
  title: string;
  status: ResultStatus;
  attempts: number;
  durationMs: number;
  failedStep?: string;
  error?: string;
  artifacts: ArtifactRef[];
  coverage?: StepCoverage;
  /** The steps that ran, from the attempt that decided the result (the first failed one for a failed test). */
  steps?: ExecutedStep[];
}

export interface RunSummary {
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
}

export interface RegressionRun {
  id: string;
  suiteId: string;
  startedAt: number;
  durationMs: number;
  baseUrl: string;
  /** stopped = the person pressed Stop; error = the runner could not run at all. */
  outcome: 'completed' | 'stopped' | 'error';
  summary: RunSummary;
  results: RegressionResult[];
  errorMessage?: string;
}
