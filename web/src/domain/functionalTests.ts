/**
 * The functional regression suite, as the local test runner in `pnpm admin:dev` sees it (docs/plans/2026-12-16-
 * functional-tests-console.md). Shared by the dev server runner (web/dev-runner) and the Functional tests page.
 * Pure: no React, no network.
 */

export type FunctionalArea = 'admin' | 'extension' | 'cross';
export const FUNCTIONAL_AREAS: readonly FunctionalArea[] = ['admin', 'extension', 'cross'];

/** A spec file under tests/functional-regression, such as `admin/ci-tokens.spec.ts`. */
export const SPEC_PATH = /^(admin|extension|cross)\/[a-z0-9-]+\.spec\.ts$/;
/** A run id: when it started (UTC) and six random characters, so ids sort by time. */
export const RUN_ID = /^\d{8}T\d{6}Z-[a-z0-9]{6}$/;

export type FunctionalTag = '@positive' | '@negative';

export interface FunctionalSpec {
  path: string;
  area: FunctionalArea;
  label: string;
  tests: number;
}

export type RunStatus = 'preparing' | 'running' | 'passed' | 'failed' | 'cancelled' | 'error' | 'interrupted';
export type RunPhase = 'docker' | 'supabase' | 'build' | 'tests' | null;

export interface FunctionalFailure {
  title: string;
  file: string;
  line: number;
  message: string;
}

export interface RunCounts {
  total: number;
  done: number;
  passed: number;
  failed: number;
  skipped: number;
}

export interface FunctionalRun {
  version: 1;
  id: string;
  status: RunStatus;
  phase: RunPhase;
  phaseText: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  /** The spec paths chosen; empty means every spec. */
  specs: string[];
  grep: FunctionalTag | null;
  headed: boolean;
  /** Whether the run built the extension. */
  built: boolean;
  counts: RunCounts;
  failures: FunctionalFailure[];
  /** Why the run stopped, or the end of its log, when it did not reach its tests. */
  message: string | null;
  hasReport: boolean;
}

export type TestOutcome = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';

/** One line of a run's tests.ndjson, written by web/dev-runner/eventsReporter.ts. */
export type TestEvent =
  | { seq: number; type: 'begin'; total: number }
  | {
      seq: number;
      type: 'testEnd';
      id: string;
      title: string;
      file: string;
      line: number;
      project: FunctionalArea;
      status: TestOutcome;
      durationMs: number;
      error?: string;
    }
  | { seq: number; type: 'end'; status: 'passed' | 'failed' | 'timedout' | 'interrupted' };

export interface StartFunctionalRun {
  specs: string[];
  grep: FunctionalTag | null;
  headed: boolean;
  rebuild: boolean;
}

/** Removes terminal colour codes from Playwright's error text. */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex -- the escape character is what we remove
  return text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
}
