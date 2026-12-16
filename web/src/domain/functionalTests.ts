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

export const AREA_LABEL: Record<FunctionalArea, string> = {
  admin: 'Admin Console',
  extension: 'Extension',
  cross: 'Across both',
};

const WORDS: Record<string, string> = { ci: 'CI', mcp: 'MCP' };

/** `admin/ci-tokens.spec.ts` → `CI tokens`. */
export function specLabel(path: string): string {
  const name = path.replace(/^.*\//, '').replace(/\.spec\.ts$/, '');
  const words = name.split('-').filter(Boolean).map((w) => WORDS[w] ?? w);
  const [first = '', ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ');
}

export interface SpecGroup {
  area: FunctionalArea;
  label: string;
  specs: FunctionalSpec[];
}

/** The specs by area, in the suite's order (console, extension, across both), each area sorted by label. */
export function groupSpecs(specs: readonly FunctionalSpec[]): SpecGroup[] {
  return FUNCTIONAL_AREAS.map((area) => ({
    area,
    label: AREA_LABEL[area],
    specs: specs.filter((s) => s.area === area).sort((a, b) => a.label.localeCompare(b.label)),
  })).filter((g) => g.specs.length > 0);
}

/** Ticks (or unticks) every spec of an area, keeping the rest of the selection. */
export function toggleArea(selected: readonly string[], area: FunctionalArea, specs: readonly FunctionalSpec[], on: boolean): string[] {
  const inArea = new Set(specs.filter((s) => s.area === area).map((s) => s.path));
  const rest = selected.filter((p) => !inArea.has(p));
  return on ? [...rest, ...inArea] : rest;
}

/** Whether every spec is ticked. */
export function isAll(selected: readonly string[], specs: readonly FunctionalSpec[]): boolean {
  const chosen = new Set(selected);
  return specs.length > 0 && specs.every((s) => chosen.has(s.path));
}

/** What to send for a selection: an empty list means every spec. */
export function specsToRequest(selected: readonly string[], specs: readonly FunctionalSpec[]): string[] {
  return isAll(selected, specs) ? [] : [...new Set(selected)].sort();
}

/** How many tests a selection holds. */
export function testsIn(selected: readonly string[], specs: readonly FunctionalSpec[]): number {
  const chosen = new Set(selected);
  return specs.filter((s) => chosen.has(s.path)).reduce((n, s) => n + s.tests, 0);
}

export const STATUS_LABEL: Record<RunStatus, string> = {
  preparing: 'Getting ready',
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  error: 'Could not run',
  interrupted: 'Interrupted',
};

export function isActive(run: Pick<FunctionalRun, 'status'>): boolean {
  return run.status === 'preparing' || run.status === 'running';
}

/** One line on where a run is: its step while it gets ready, then its counts. */
export function progressText(run: FunctionalRun): string {
  const { total, done, passed, failed, skipped } = run.counts;
  if (run.status === 'preparing') return run.phaseText ?? 'Getting ready';
  const counts = [`${passed} passed`, ...(failed ? [`${failed} failed`] : []), ...(skipped ? [`${skipped} skipped`] : [])].join(', ');
  if (run.status === 'running') return total ? `${done} of ${total} tests · ${counts}` : 'Starting the tests';
  if (run.status === 'error' || (run.status !== 'passed' && total === 0)) return STATUS_LABEL[run.status];
  return `${counts} of ${total}`;
}
