import { describe, expect, it } from 'vitest';
import { generateTestCase } from '../../testcase/generate';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { addCases, cleanName, createManualSuite, finishRun, isManualEligible, moveCase, pruneManualSuite, removeCase, setNote, setResult, startRun, summarizeRun, verdict } from '../model';

const session = { id: 's', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const action = { id: 'a', sessionId: 's', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;
const tc = (id: string, over: Partial<TestCase> = {}): TestCase => ({ ...generateTestCase({ ...session, id }, [{ ...action, sessionId: id }], []), status: 'approved', ...over });

describe('manual suites', () => {
  it('makes a suite with a clean name and a safe id', () => {
    const s = createManualSuite('  Smoke   pack ', 7, () => 'abc');
    expect(s).toEqual({ id: 'manual-abc', name: 'Smoke pack', testCaseIds: [], createdAt: 7 });
    expect(createManualSuite('   ').name).toBe('Untitled suite');
    expect(cleanName('x'.repeat(90))).toHaveLength(60);
  });

  it('clubs test cases at the end without duplicates, removes and reorders them', () => {
    let s = addCases(createManualSuite('S'), ['a', 'b']);
    s = addCases(s, ['b', 'c', 'c']);
    expect(s.testCaseIds).toEqual(['a', 'b', 'c']);
    expect(addCases(s, ['a'])).toBe(s);
    expect(moveCase(s, 'c', -1).testCaseIds).toEqual(['a', 'c', 'b']);
    expect(moveCase(s, 'a', -1)).toBe(s);
    expect(removeCase(s, 'b').testCaseIds).toEqual(['a', 'c']);
    expect(removeCase(s, 'zzz')).toBe(s);
  });

  it('only authorized test cases can join, and deleted or reopened ones drop out', () => {
    expect(isManualEligible(tc('a'))).toBe(true);
    expect(isManualEligible(tc('b', { status: 'draft' }))).toBe(false);
    const s = addCases(createManualSuite('S'), ['a', 'b', 'c']);
    const pruned = pruneManualSuite(s, [tc('a'), tc('b', { status: 'rejected' })]);
    expect(pruned.testCaseIds).toEqual(['a']);
    expect(pruneManualSuite(pruned, [tc('a')])).toBe(pruned);
  });
});

describe('manual runs', () => {
  const suite = addCases(createManualSuite('S', 1, () => 's'), ['a', 'b', 'gone']);
  const run = () => startRun(suite, [tc('a', { title: 'Login' }), tc('b', { title: 'Cart' })], '  Rita   K ', 100, () => 'r1');

  it('starts with every test case still to do, in suite order, skipping deleted ones', () => {
    expect(run()).toMatchObject({ id: 'mrun-r1', suiteId: suite.id, suiteName: 'S', tester: 'Rita K', startedAt: 100 });
    expect(run().results).toEqual([
      { testCaseId: 'a', title: 'Login', status: 'pending' },
      { testCaseId: 'b', title: 'Cart', status: 'pending' },
    ]);
  });

  it('marks results, keeps a note across a change of result, and clears nothing else', () => {
    let r = setNote(setResult(run(), 'a', 'failed', 'Button is missing'), 'b', 'later');
    r = setResult(r, 'a', 'blocked');
    expect(r.results[0]).toEqual({ testCaseId: 'a', title: 'Login', status: 'blocked', note: 'Button is missing' });
    expect(r.results[1]).toMatchObject({ status: 'pending', note: 'later' });
    expect(setResult(run(), 'a', 'passed').results[0]).not.toHaveProperty('note');
  });

  it('counts results and gives a verdict: a failure fails it, anything not passed makes it incomplete', () => {
    let r = run();
    expect(summarizeRun(r)).toEqual({ total: 2, passed: 0, failed: 0, blocked: 0, skipped: 0, pending: 2 });
    expect(verdict(r)).toBe('incomplete');
    r = setResult(setResult(r, 'a', 'passed'), 'b', 'passed');
    expect(verdict(r)).toBe('passed');
    expect(verdict(setResult(r, 'b', 'skipped'))).toBe('incomplete');
    expect(verdict(setResult(r, 'b', 'failed'))).toBe('failed');
    expect(verdict({ results: [] })).toBe('empty');
  });

  it('finishing stamps the time', () => {
    expect(finishRun(run(), 555).finishedAt).toBe(555);
  });
});
