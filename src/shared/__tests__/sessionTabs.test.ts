import { describe, expect, it } from 'vitest';
import { afterTabClosed, hasNoSessionTab, type SessionTabs } from '../sessionTabs';

const binding = (over: Partial<SessionTabs> = {}): SessionTabs => ({ tabId: 1, sessionTabIds: [1], status: 'recording', ...over });

describe('afterTabClosed', () => {
  it('ignores a tab that is not part of the recording', () => {
    expect(afterTabClosed(binding(), 99)).toBeNull();
  });

  it('keeps recording on the other tabs and moves to the newest one when the current tab closes', () => {
    const next = afterTabClosed(binding({ tabId: 2, sessionTabIds: [1, 2, 3] }), 2)!;
    expect(next).toMatchObject({ tabId: 3, sessionTabIds: [1, 3], status: 'recording' });
    expect(next.pausedReason).toBeUndefined();
  });

  it('keeps the current tab when a different session tab closes', () => {
    expect(afterTabClosed(binding({ tabId: 3, sessionTabIds: [1, 3] }), 1)).toMatchObject({ tabId: 3, sessionTabIds: [3], status: 'recording' });
  });

  it('pauses a live recording when its last tab closes, and says why', () => {
    expect(afterTabClosed(binding(), 1)).toMatchObject({ sessionTabIds: [], status: 'paused', pausedReason: 'tab-closed' });
  });

  it('leaves a recording the person already paused as paused, with no reason of ours', () => {
    const next = afterTabClosed(binding({ status: 'paused' }), 1)!;
    expect(next.status).toBe('paused');
    expect(next.sessionTabIds).toEqual([]);
    expect(next.pausedReason).toBeUndefined();
  });

  it('does not bring a stopped recording back', () => {
    expect(afterTabClosed(binding({ status: 'stopped' }), 1)!.status).toBe('stopped');
  });

  it('does not change the input', () => {
    const input = binding();
    afterTabClosed(input, 1);
    expect(input).toEqual(binding());
  });
});

describe('hasNoSessionTab', () => {
  it('is true only when no tab is left', () => {
    expect(hasNoSessionTab({ sessionTabIds: [] })).toBe(true);
    expect(hasNoSessionTab({ sessionTabIds: [4] })).toBe(false);
  });
});
