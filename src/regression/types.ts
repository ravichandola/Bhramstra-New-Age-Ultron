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
  /** The workspace it is shared with; absent while it is on this computer only. */
  workspaceId?: string;
}

export interface ArtifactRef {
  kind: 'screenshot' | 'trace' | 'context' | 'video';
  /** Path below the run folder, as served by the companion artifacts route. */
  path: string;
  /** Which attempt it came from (0 = first). The first failed attempt is always kept. */
  attempt: number;
  /** Copy in the workspace bucket, for a run shared with the team (screenshots only). */
  remotePath?: string;
}

export interface StepCoverage {
  /** Replayed steps in the test. */
  steps: number;
  /** Steps that ended in a real assertion, as opposed to a step that only ran. */
  asserted: number;
}

/**
 * One step of a test in the report, in order. `not-run` is a planned step that never started because an earlier
 * one failed. The detail fields come from the spec's own plan (see stepDetail.ts) and are absent for old runs.
 */
export interface ExecutedStep {
  title: string;
  /** Stable step identity from TestCaseStep.id, when available. */
  stepId?: string;
  /** `not-taken`: the other side of an If ran. */
  status: 'passed' | 'failed' | 'not-run' | 'not-taken';
  durationMs?: number;
  type?: 'action' | 'check' | 'safety';
  /** What is done, in plain words. */
  action?: string;
  /** The value typed or chosen; hidden for secrets. */
  data?: string;
  /** What should happen, as the reviewer wrote it. */
  expected?: string;
  /** For a check: what is compared. Its status says whether it held. */
  verify?: string;
}

/**
 * A step whose recorded locator no longer found its element, replayed with another recorded candidate instead.
 * The spec reports it as a `bhramastra-heal` annotation; the person accepts it (the candidate becomes the
 * selected one) or dismisses it.
 */
export interface HealedLocator {
  /** The recorded action (`ActionItem.id`) whose element was found another way. */
  actionId: string;
  /** The `LocatorOption.id` that matched exactly one element. */
  candidateId: string;
  /** That candidate as Playwright code, for people to read. */
  selector: string;
  stepTitle?: string;
}

export interface RegressionResult {
  testCaseId: string;
  /** Approved revision number that ran, when known. */
  revision?: number;
  title: string;
  status: ResultStatus;
  attempts: number;
  durationMs: number;
  failedStep?: string;
  error?: string;
  artifacts: ArtifactRef[];
  coverage?: StepCoverage;
  /** The steps of the attempt that decided the result (the first failed one for a failed test), with what each one did and expected. */
  steps?: ExecutedStep[];
  /** Steps that passed only through a fallback locator, in the attempt that decided the result. */
  healed?: HealedLocator[];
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
  workspaceId?: string;
  /** Who ran it, when it came from a teammate. */
  ranBy?: string;
}
