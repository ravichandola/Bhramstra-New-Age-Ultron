import { typesOwnPassword } from '../services/exportService';
import { baseTestCaseId } from '../testcase/dataSets';
import { asStored, type TestCasePreparer } from '../testcase/prepare';
import { resolveApprovedTestCase } from '../testcase/published';
import { hasRecording } from '../testcase/recording';
import type { TestCase } from '../testcase/types';
import type { RunSnapshot, SuiteRunRequest } from './protocol';
import { enabledItems, isRunnable, normalizeBaseUrl, summarize } from './suite';
import type { RegressionRun, RegressionResult, ResultStatus, Suite } from './types';

export interface RunOptions {
  /** Overrides the suite's base URL for this run only. */
  baseUrl?: string;
  headed?: boolean;
  workers?: number;
  /**
   * Run only these (Re-run failed): ids of stored test cases, which run every row, or of single data rows
   * (`tc::row`), which run just that row.
   */
  only?: ReadonlySet<string>;
  /** Typed for this run only; never stored. */
  credentials?: { username: string; password: string };
  /** Turns the chosen test cases into what is replayed (shared elements, blocks, data rows). Default: as stored. */
  prepare?: TestCasePreparer;
}

export const needsStepPassword = (tc: TestCase): boolean => hasRecording(tc) && typesOwnPassword(tc.recording.actions);

/** The request for the companion: enabled, authorized test cases in suite order. */
export function buildSuiteRequest(
  suite: Suite,
  testCases: readonly TestCase[],
  opts: RunOptions = {}
): { ok: true; request: SuiteRunRequest } | { ok: false; error: string } {
  const byId = new Map(testCases.map((t) => [t.id, t]));
  const only = opts.only;
  const onlyBase = only ? new Set([...only].map(baseTestCaseId)) : undefined;
  const chosen: TestCase[] = [];
  for (const item of enabledItems(suite)) {
    if (onlyBase && !onlyBase.has(item.testCaseId)) continue;
    const raw = byId.get(item.testCaseId);
    const tc = raw ? resolveApprovedTestCase(raw) : null;
    if (tc && isRunnable(tc)) chosen.push(tc);
  }
  const prepared = (opts.prepare ?? asStored)(chosen);
  const items = (only ? prepared.filter((tc) => only.has(tc.id) || only.has(baseTestCaseId(tc.id))) : prepared).map((testCase) => ({ testCase }));
  if (items.length === 0) {
    return { ok: false, error: opts.only ? 'None of those test cases can run any more.' : 'No authorized test case is ready to run.' };
  }
  const password = opts.credentials?.password;
  const typing = items.find((i) => needsStepPassword(i.testCase));
  if (typing && !password) {
    return { ok: false, error: `"${typing.testCase.title}" types a password, which recordings never store. Enter it in the password box for this run.` };
  }
  const base = normalizeBaseUrl(opts.baseUrl ?? suite.baseUrl);
  if (!base.ok) return base;
  // A password alone is fine when recorded steps type it and the saved login does the signing in.
  const username = opts.credentials?.username.trim();
  if (suite.authProfile && ((username && !password) || (!username && password && !typing))) {
    return { ok: false, error: 'Enter both username and password, or clear both to use the saved login.' };
  }
  if (suite.authProfile && suite.login?.loginPath && !/^\/[^\s\u0000-\u001f]{0,299}$/.test(suite.login.loginPath)) {
    return { ok: false, error: 'The sign-in page must start with / and contain no spaces.' };
  }
  return {
    ok: true,
    request: {
      suiteId: suite.id,
      suiteName: suite.name,
      ...(base.value ? { baseUrl: base.value } : {}),
      ...(opts.headed ? { headed: true } : {}),
      ...(opts.workers && opts.workers > 1 ? { workers: opts.workers } : {}),
      ...(suite.authProfile ? { auth: { profile: suite.authProfile, ...(suite.login ?? {}), ...(opts.credentials?.username.trim() && opts.credentials.password ? { credentials: opts.credentials } : {}) } } : {}),
      ...(typing ? { stepPassword: password } : {}),
      items,
    },
  };
}

/** The stored record of a finished run, from the companion's last snapshot. */
export function toRegressionRun(snapshot: RunSnapshot, suiteId: string, now = Date.now()): RegressionRun {
  const finished = snapshot.finished;
  return {
    id: snapshot.runId,
    suiteId,
    startedAt: snapshot.startedAt,
    durationMs: finished?.durationMs ?? Math.max(0, now - snapshot.startedAt),
    baseUrl: snapshot.baseUrl,
    outcome: finished?.outcome ?? (snapshot.phase === 'running' ? 'error' : snapshot.phase),
    summary: finished?.summary ?? summarize(snapshot.results),
    results: snapshot.results,
    ...(finished?.errorMessage ? { errorMessage: finished.errorMessage } : {}),
  };
}

/** The status a stored test case shows for its rows: anything still running, then the worst result. */
export function groupStatus<S extends string>(statuses: readonly S[]): S | undefined {
  const order = ['running', 'queued', 'failed', 'flaky', 'passed', 'skipped'];
  return [...statuses].sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
}

/** Ids of the failed runs: a stored test case, or one data row of it (`tc::row`). */
export const failedTestCaseIds = (run: Pick<RegressionRun, 'results'> | undefined): string[] =>
  (run?.results ?? []).filter((r) => r.status === 'failed').map((r) => r.testCaseId);

export interface RunDiff {
  newlyFailing: RegressionResult[];
  fixed: RegressionResult[];
  stillFailing: RegressionResult[];
  newlyFlaky: RegressionResult[];
}

/** What changed since the previous run: the part of a report people read first. */
export function diffRuns(previous: Pick<RegressionRun, 'results'> | undefined, current: Pick<RegressionRun, 'results'>): RunDiff {
  const before = new Map((previous?.results ?? []).map((r) => [r.testCaseId, r.status]));
  const diff: RunDiff = { newlyFailing: [], fixed: [], stillFailing: [], newlyFlaky: [] };
  for (const r of current.results) {
    const was: ResultStatus | undefined = before.get(r.testCaseId);
    if (r.status === 'failed') (was === 'failed' ? diff.stillFailing : diff.newlyFailing).push(r);
    else if (r.status === 'flaky' && was !== 'flaky') diff.newlyFlaky.push(r);
    else if (r.status === 'passed' && was === 'failed') diff.fixed.push(r);
  }
  return diff;
}
