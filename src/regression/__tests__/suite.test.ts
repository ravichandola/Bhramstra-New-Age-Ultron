import { describe, expect, it } from 'vitest';
import { generateTestCase } from '../../testcase/generate';
import { snapshotRecording } from '../../testcase/recording';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { enabledItems, isRunnable, moveItem, newSuite, normalizeBaseUrl, patchItem, summarize, syncSuiteItems } from '../suite';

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
  it('adds only authorized test cases that have a recording', () => {
    const suite = syncSuiteItems(newSuite(1), [
      tc('a'),
      tc('b', { status: 'submitted' }),
      tc('c', { recording: undefined }),
    ]);
    expect(suite.items.map((i) => i.testCaseId)).toEqual(['a']);
    expect(isRunnable(tc('c', { recording: undefined }))).toBe(false);
  });

  it('keeps order and flags, appends new ones, drops removed ones, and is stable when nothing changed', () => {
    let suite = syncSuiteItems(newSuite(1), [tc('a', { decidedAt: 1 }), tc('b', { decidedAt: 2 })]);
    suite = patchItem(moveItem(suite, 'b', -1), 'a', { enabled: false });
    const next = syncSuiteItems(suite, [tc('a'), tc('b'), tc('c', { decidedAt: 99 })]);
    expect(next.items.map((i) => [i.testCaseId, i.order, i.enabled])).toEqual([['b', 0, true], ['a', 1, false], ['c', 2, true]]);
    expect(syncSuiteItems(next, [tc('a'), tc('b'), tc('c')])).toBe(next);
    expect(syncSuiteItems(next, [tc('b')]).items.map((i) => i.testCaseId)).toEqual(['b']);
    expect(enabledItems(next).map((i) => i.testCaseId)).toEqual(['b', 'c']);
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
