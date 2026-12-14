import { describe, expect, it } from 'vitest';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import type { RunSnapshot } from '../protocol';
import { createPreparer } from '../../features/regression/preparer';
import { buildSuiteRequest, diffRuns, failedTestCaseIds, groupStatus, needsStepPassword, toRegressionRun } from '../runModel';
import { addItems, newSuite, patchItem, syncSuiteItems } from '../suite';
import type { RegressionResult } from '../types';

const session = { id: 's', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const action = { id: 'a', sessionId: 's', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;
const tc = (id: string, over: Partial<TestCase> = {}): TestCase => ({
  ...generateTestCase({ ...session, id }, [action], []), status: 'approved', reviewer: 'R', decidedAt: 1, recording: snapshotRecording(session, [action], []), ...over,
});
const res = (id: string, status: RegressionResult['status']): RegressionResult => ({ testCaseId: id, title: id, status, attempts: 1, durationMs: 1, artifacts: [] });

describe('buildSuiteRequest', () => {
  const cases = [tc('a'), tc('b'), tc('c', { status: 'submitted' })];
  const suite = syncSuiteItems(addItems({ ...newSuite(1), baseUrl: 'https://staging.example.com' }, cases.map((c) => c.id)), cases);

  it('lists enabled, authorized test cases in order with the suite address', () => {
    const r = buildSuiteRequest(patchItem(suite, 'b', { enabled: false }), cases, { headed: true });
    expect(r).toMatchObject({ ok: true, request: { suiteId: 'default-suite', baseUrl: 'https://staging.example.com', headed: true } });
    expect(r.ok && r.request.items.map((i) => i.testCase.id)).toEqual(['a']);
  });

  it('lets a run override the address and limits to given ids for re-run failed', () => {
    const r = buildSuiteRequest(suite, cases, { baseUrl: 'http://localhost:3000', only: new Set(['b']) });
    expect(r.ok && r.request.baseUrl).toBe('http://localhost:3000');
    expect(r.ok && r.request.items.map((i) => i.testCase.id)).toEqual(['b']);
  });

  it('runs every enabled data row through the preparer, and re-runs only the failed rows', () => {
    const rows = [{ id: 'r1', name: 'One', enabled: true, values: {} }, { id: 'r2', name: 'Two', enabled: true, values: {} }];
    const withRows = [tc('a', { dataSets: rows }), tc('b')];
    const rowSuite = syncSuiteItems(addItems(newSuite(1), ['a', 'b']), withRows);
    const prepare = createPreparer();
    const ids = (r: ReturnType<typeof buildSuiteRequest>) => (r.ok ? r.request.items.map((i) => i.testCase.id) : r.error);
    expect(ids(buildSuiteRequest(rowSuite, withRows, { prepare }))).toEqual(['a::r1', 'a::r2', 'b']);
    // Re-run failed passes the ids of the failed runs: a failed row runs alone, a failed plain test case as before.
    const failed = new Set(failedTestCaseIds({ results: [res('a::r1', 'passed'), res('a::r2', 'failed'), res('b', 'failed')] }));
    expect(ids(buildSuiteRequest(rowSuite, withRows, { prepare, only: failed }))).toEqual(['a::r2', 'b']);
    // A stored test case id still runs all of its rows.
    expect(ids(buildSuiteRequest(rowSuite, withRows, { prepare, only: new Set(['a']) }))).toEqual(['a::r1', 'a::r2']);
    // A row that was removed since has nothing left to run.
    expect(buildSuiteRequest(rowSuite, withRows, { prepare, only: new Set(['a::gone']) })).toMatchObject({ ok: false });
  });

  it('still asks for the step password when a data row runs a test that types one', () => {
    const password = { ...action, id: 'p', kind: 'input', label: 'Type in "Password" field', elementType: 'password', inputValue: '' } as ActionItem;
    const typing = tc('a', { recording: snapshotRecording(session, [password], []), dataSets: [{ id: 'r1', name: '', enabled: true, values: {} }] });
    const s = syncSuiteItems(addItems(newSuite(1), ['a']), [typing]);
    const r = buildSuiteRequest(s, [typing], { prepare: createPreparer() });
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('types a password') });
    const withPass = buildSuiteRequest(s, [typing], { prepare: createPreparer(), credentials: { username: '', password: 'pw' } });
    expect(withPass.ok && withPass.request.stepPassword).toBe('pw');
    expect(withPass.ok && needsStepPassword(withPass.request.items[0]!.testCase)).toBe(true);
  });

  it('sums up the rows of a test case: running first, then the worst result', () => {
    expect(groupStatus(['passed', 'failed', 'flaky'])).toBe('failed');
    expect(groupStatus(['passed', 'running', 'failed'])).toBe('running');
    expect(groupStatus(['passed', 'flaky'])).toBe('flaky');
    expect(groupStatus([])).toBeUndefined();
  });

  it('reports a bad address and an empty suite', () => {
    expect(buildSuiteRequest(suite, cases, { baseUrl: 'nope' })).toMatchObject({ ok: false });
    expect(buildSuiteRequest(newSuite(1), cases)).toMatchObject({ ok: false });
  });

  it('rejects incomplete login details before sending a run request', () => {
    const loginSuite = { ...suite, authProfile: 'staging', login: { loginPath: '/login', provider: 'form' as const } };
    expect(buildSuiteRequest(loginSuite, cases, { credentials: { username: 'alice', password: '' } })).toMatchObject({ ok: false, error: expect.stringContaining('both username and password') });
    expect(buildSuiteRequest(loginSuite, cases, { credentials: { username: '  ', password: 'secret' } })).toMatchObject({ ok: false });
    expect(buildSuiteRequest({ ...loginSuite, login: { ...loginSuite.login, loginPath: 'login page' } }, cases)).toMatchObject({ ok: false, error: expect.stringContaining('sign-in page') });
  });
});

describe('toRegressionRun, failedTestCaseIds and diffRuns', () => {
  const snapshot: RunSnapshot = {
    runId: 'run-12345678', phase: 'completed', startedAt: 100, baseUrl: '', tests: [], statuses: {},
    results: [res('a', 'passed'), res('b', 'failed'), res('c', 'flaky')],
    finished: { outcome: 'completed', durationMs: 900, summary: { total: 3, passed: 1, failed: 1, flaky: 1, skipped: 0 } },
  };

  it('stores the finished run', () => {
    const run = toRegressionRun(snapshot, 'default-suite');
    expect(run).toMatchObject({ id: 'run-12345678', suiteId: 'default-suite', durationMs: 900, outcome: 'completed', summary: { failed: 1 } });
    expect(failedTestCaseIds(run)).toEqual(['b']);
  });

  it('computes a summary when the companion did not send one', () => {
    const { finished: _f, ...open } = snapshot;
    expect(toRegressionRun({ ...open, phase: 'stopped' }, 's', 1000)).toMatchObject({ outcome: 'stopped', summary: { total: 3, passed: 1 }, durationMs: 900 });
  });

  it('says what changed since the previous run', () => {
    const prev = { results: [res('a', 'failed'), res('b', 'failed'), res('c', 'passed'), res('d', 'passed')] };
    const cur = { results: [res('a', 'passed'), res('b', 'failed'), res('c', 'flaky'), res('d', 'failed'), res('e', 'failed')] };
    const d = diffRuns(prev, cur);
    expect(d.fixed.map((r) => r.testCaseId)).toEqual(['a']);
    expect(d.stillFailing.map((r) => r.testCaseId)).toEqual(['b']);
    expect(d.newlyFlaky.map((r) => r.testCaseId)).toEqual(['c']);
    expect(d.newlyFailing.map((r) => r.testCaseId)).toEqual(['d', 'e']);
    expect(diffRuns(undefined, cur).newlyFailing).toHaveLength(3);
  });
});
