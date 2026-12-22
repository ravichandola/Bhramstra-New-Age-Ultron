import { describe, expect, it } from 'vitest';
import { isFinished, mergeEvents, progressOf, verdictText, type ApiRunEvent } from './apiRuns';

const ev = (seq: number, type: string, data: ApiRunEvent['data'] = {}): ApiRunEvent => ({ seq, type, data, at: 't' });

describe('api runs', () => {
  it('merges events once each in order, so polling twice shows the same list', () => {
    const a = [ev(1, 'run_queued'), ev(2, 'run_started')];
    expect(mergeEvents(a, [ev(2, 'run_started'), ev(3, 'row_started')]).map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(mergeEvents([], [ev(3, 'x'), ev(1, 'y')]).map((e) => e.seq)).toEqual([1, 3]);
  });
  it('derives progress from events, including whether the request has left', () => {
    const events = [ev(1, 'row_started'), ev(2, 'step_started', { step: 's1' }), ev(3, 'step_sent'), ev(4, 'step_finished'), ev(5, 'step_started', { step: 's2' })];
    expect(progressOf(events)).toEqual({ rows: 1, stepsFinished: 1, current: 's2', sentCurrent: false, cancelRequested: false });
    expect(progressOf(events.slice(0, 3))).toMatchObject({ current: 's1', sentCurrent: true });
    expect(progressOf([ev(1, 'cancel_requested')]).cancelRequested).toBe(true);
  });
  it('says what happened in plain words', () => {
    expect(isFinished({ state: 'running' })).toBe(false);
    expect(isFinished({ state: 'cancelled' })).toBe(true);
    expect(verdictText({ state: 'completed', verdict: 'needs_attention', cancelSent: null })).toBe('Needs attention');
    expect(verdictText({ state: 'cancelled', verdict: 'cancelled', cancelSent: true })).toMatch(/after a request was sent/);
    expect(verdictText({ state: 'cancelled', verdict: 'cancelled', cancelSent: false })).toMatch(/before any request/);
    expect(verdictText({ state: 'queued', verdict: null, cancelSent: null })).toBe('Waiting to start');
  });
});
