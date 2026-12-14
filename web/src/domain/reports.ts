import type { RegressionRun } from '../shared-kernel/runReports';

export type { ExecutedStep, RegressionResult, RegressionRun } from '../shared-kernel/runReports';

/** What the extension shares for the team to look at: regression runs, scans, Web Vitals; and CI tokens. */

export interface RunFailure {
  title: string;
  error: string | null;
  screenshots: string[];
  testCaseId: string;
  failedStep: string | null;
  steps: Array<{ title: string }>;
}

export interface TeamRun {
  id: string;
  suite: string;
  startedAt: string;
  durationMs: number;
  outcome: 'completed' | 'stopped' | 'error';
  passed: number;
  failed: number;
  flaky: number;
  total: number;
  ranBy: string | null;
  failures: RunFailure[];
}

/** Everything a run shared, for its report. */
export interface RunReport {
  suiteName: string;
  ranBy: string | null;
  run: RegressionRun;
}

export type RunResultFilter = 'all' | 'passed' | 'failed';

/** Passed means it finished and nothing failed; a run that stopped or could not run is not a pass. */
export const runPassed = (r: Pick<TeamRun, 'outcome' | 'failed'>): boolean => r.outcome === 'completed' && r.failed === 0;

export function filterRuns(runs: readonly TeamRun[], filter: { suite: string; result: RunResultFilter }): TeamRun[] {
  return runs.filter((r) => (!filter.suite || r.suite === filter.suite) && (filter.result === 'all' || runPassed(r) === (filter.result === 'passed')));
}

export const duration = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;

export interface TeamScan {
  id: string;
  origin: string;
  target: string;
  mode: 'quick' | 'deep';
  status: string;
  finishedAt: string | null;
  issues: number;
  failedChecks: number;
  passedChecks: number;
  htmlPath: string | null;
  sharedBy: string | null;
}

export interface TeamMetric {
  page: string;
  metric: 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';
  samples: number;
  p75: number;
  goodShare: number;
  testCases: number;
}

export interface CiToken {
  id: string;
  name: string;
  hint: string;
  createdBy: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export const METRICS: TeamMetric['metric'][] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'];
/** Good up to the first number, poor above the second (web.dev thresholds). */
const LIMITS: Record<TeamMetric['metric'], [number, number]> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
};

export function rate(metric: TeamMetric['metric'], p75: number): 'ok' | 'warn' | 'error' {
  const [good, poor] = LIMITS[metric];
  return p75 <= good ? 'ok' : p75 <= poor ? 'warn' : 'error';
}

export function formatMetric(metric: TeamMetric['metric'], value: number): string {
  if (metric === 'CLS') return value.toFixed(2);
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
}

export function byPage(metrics: readonly TeamMetric[]): Array<[string, Map<string, TeamMetric>]> {
  const pages = new Map<string, Map<string, TeamMetric>>();
  for (const m of metrics) {
    if (!pages.has(m.page)) pages.set(m.page, new Map());
    pages.get(m.page)!.set(m.metric, m);
  }
  return [...pages.entries()];
}
