import { describe, expect, it } from 'vitest';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { addItems, cleanSuiteName, createSuite, enabledItems, isRunnable, moveItem, newSuite, normalizeBaseUrl, patchItem, removeItem, summarize, syncSuiteItems } from '../suite';

const session = {
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as RecordingSession;
const action = { id: 'a', sessionId: 's1', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;

function tc(id: string, over: Partial<TestCase> = {}): TestCase {
  return {
    ...generateTestCase({ ...session, id }, [{ ...action, sessionId: id }], []),
    status: 'approved', reviewer: 'Rita', decidedAt: 10, recording: snapshotRecording({ ...session, id }, [action], []), ...over,
  };
}

describe('snapshotRecording', () => {
  it('drops vitals telemetry and copies deeply', () => {
    const snap = snapshotRecording({ ...session, vitalsEvents: [{} as never], stepVitals: [{} as never] }, [action], []);
    expect(snap.session).not.toHaveProperty('vitalsEvents');
    expect(snap.session).not.toHaveProperty('stepVitals');
    expect(snap.actions[0]).not.toBe(action);
    expect(snap.actions[0]).toEqual(action);
  });
});

describe('syncSuiteItems', () => {
  it('never adds a test case by itself', () => {
    const suite = syncSuiteItems(newSuite(1), [tc('a'), tc('b')]);
    expect(suite.items).toEqual([]);
  });

  it('drops test cases that are no longer authorized, lost their recording or were deleted, and is stable otherwise', () => {
    const suite = addItems(newSuite(1), ['a', 'b', 'c', 'd']);
    const next = syncSuiteItems(suite, [tc('a'), tc('b', { status: 'submitted' }), tc('c', { recording: undefined })]);
    expect(next.items.map((i) => [i.testCaseId, i.order])).toEqual([['a', 0]]);
    expect(isRunnable(tc('c', { recording: undefined }))).toBe(false);
    expect(syncSuiteItems(next, [tc('a')])).toBe(next);
  });
});

describe('choosing test cases for a suite', () => {
  it('adds at the end without duplicates and leaves existing order and flags alone', () => {
    let suite = addItems(newSuite(1), ['a', 'b']);
    suite = patchItem(moveItem(suite, 'b', -1), 'a', { enabled: false });
    const next = addItems(suite, ['a', 'c', 'c', 'd']);
    expect(next.items.map((i) => [i.testCaseId, i.order, i.enabled])).toEqual([['b', 0, true], ['a', 1, false], ['c', 2, true], ['d', 3, true]]);
    expect(addItems(next, ['a', 'b'])).toBe(next);
    expect(enabledItems(next).map((i) => i.testCaseId)).toEqual(['b', 'c', 'd']);
  });

  it('removes one and renumbers', () => {
    const suite = addItems(newSuite(1), ['a', 'b', 'c']);
    expect(removeItem(suite, 'b').items.map((i) => [i.testCaseId, i.order])).toEqual([['a', 0], ['c', 1]]);
    expect(removeItem(suite, 'zzz')).toBe(suite);
  });

  it('makes a new suite with a clean name and a safe id', () => {
    const s = createSuite('  Checkout   flows  ', 5, () => 'abc123');
    expect(s).toMatchObject({ id: 'suite-abc123', name: 'Checkout flows', items: [], createdAt: 5 });
    expect(createSuite('   ').name).toBe('Untitled suite');
    expect(cleanSuiteName('x'.repeat(100))).toHaveLength(60);
  });
});

describe('normalizeBaseUrl', () => {
  it('normalizes to an origin and rejects anything else', () => {
    expect(normalizeBaseUrl(' https://Staging.example.com/app?x=1 ')).toEqual({ ok: true, value: 'https://staging.example.com' });
    expect(normalizeBaseUrl('')).toEqual({ ok: true, value: '' });
    expect(normalizeBaseUrl('ftp://x.com').ok).toBe(false);
    expect(normalizeBaseUrl('https://user:pw@x.com').ok).toBe(false);
    expect(normalizeBaseUrl('not a url').ok).toBe(false);
  });
});

describe('summarize', () => {
  it('counts by status', () => {
    expect(summarize([{ status: 'passed' }, { status: 'failed' }, { status: 'flaky' }, { status: 'passed' }]))
      .toEqual({ total: 4, passed: 2, failed: 1, flaky: 1, skipped: 0 });
  });
});
