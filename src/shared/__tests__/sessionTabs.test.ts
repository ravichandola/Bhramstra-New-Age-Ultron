import { describe, expect, it } from 'vitest';
import { withPanelStatus, afterBrowserRestart, afterTabClosed, autoPauseReason, canonicalTabId, hasNoSessionTab, pauseIfTabsGone, rebind, tabBelongsToRecording, type SessionTabs } from '../sessionTabs';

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

describe('canonicalTabId', () => {
  it('maps a tab bound by Resume to the one it replaced, and leaves other tabs alone', () => {
    expect(canonicalTabId({ 7: 1 }, 7)).toBe(1);
    expect(canonicalTabId({ 7: 1 }, 3)).toBe(3);
    expect(canonicalTabId(undefined, 3)).toBe(3);
    expect(canonicalTabId({ 7: 1 }, undefined)).toBeUndefined();
  });
});

describe('rebind', () => {
  const paused = (over: Partial<SessionTabs> = {}): SessionTabs =>
    binding({ recordingId: 's1', allowedOrigin: 'https://shop.test', lastRoute: '/cart', status: 'paused', pausedReason: 'tab-closed', sessionTabIds: [], ...over });
  const ask = (over: Record<string, unknown> = {}) => ({ recordingId: 's1', tabId: 7, url: 'https://shop.test/cart', ...over });

  it('records the new tab, forgets the pause reason and stands in for the old tab', () => {
    const result = rebind(paused(), ask());
    expect(result).toMatchObject({ ok: true, binding: { tabId: 7, sessionTabIds: [7], replacedTabs: { 7: 1 }, status: 'paused' } });
    if (result.ok) {
      expect(result.binding.pausedReason).toBeUndefined();
      expect(result.navigatedTo).toBeUndefined();
    }
  });

  it('reports a navigation when the page differs from the last one recorded', () => {
    const result = rebind(paused(), ask({ url: 'https://shop.test/orders?x=1' }));
    expect(result).toMatchObject({ ok: true, navigatedTo: '/orders?x=1', binding: { lastRoute: '/orders?x=1' } });
  });

  it('keeps pointing at the first recorded tab across several rebinds', () => {
    const first = rebind(paused(), ask());
    if (!first.ok) throw new Error('expected ok');
    const second = rebind({ ...first.binding, sessionTabIds: [], status: 'paused' }, ask({ tabId: 9 }));
    expect(second).toMatchObject({ ok: true, binding: { replacedTabs: { 7: 1, 9: 1 } } });
  });

  it('refuses another site and names the recorded one', () => {
    expect(rebind(paused(), ask({ url: 'https://elsewhere.test/' }))).toEqual({ ok: false, reason: 'origin', allowedOrigin: 'https://shop.test' });
  });

  it('refuses a page that is not http(s), a missing url, another recording, a missing binding and a bad tab id', () => {
    expect(rebind(paused(), ask({ url: 'chrome://newtab/' }))).toMatchObject({ ok: false, reason: 'origin' });
    expect(rebind(paused(), ask({ url: undefined }))).toMatchObject({ ok: false, reason: 'origin' });
    expect(rebind(paused(), ask({ recordingId: 'other' }))).toMatchObject({ ok: false, reason: 'no-recording' });
    expect(rebind(null, ask())).toMatchObject({ ok: false, reason: 'no-recording' });
    expect(rebind(paused(), ask({ tabId: '7' }))).toMatchObject({ ok: false, reason: 'no-recording' });
  });

  it('does not accept a followed sign-in site as the recorded one', () => {
    const followed = { ...paused(), followOrigins: ['https://accounts.google.com'] };
    expect(rebind(followed, ask({ url: 'https://accounts.google.com/signin' }))).toMatchObject({ ok: false, reason: 'origin' });
  });
});

describe('afterBrowserRestart', () => {
  it('pauses a live recording when none of its tabs is open, and says why', () => {
    const next = afterBrowserRestart(binding({ tabId: 2, sessionTabIds: [1, 2] }), [9]);
    expect(next).toMatchObject({ status: 'paused', pausedReason: 'browser-restarted', sessionTabIds: [] });
  });

  it('leaves a recording alone while any of its tabs is open', () => {
    expect(afterBrowserRestart(binding({ tabId: 2, sessionTabIds: [1, 2] }), [1])).toBeNull();
  });

  it('leaves a paused or stopped recording alone', () => {
    expect(afterBrowserRestart(binding({ status: 'paused' }), [])).toBeNull();
    expect(afterBrowserRestart(binding({ status: 'stopped' }), [])).toBeNull();
  });
});

describe('tabBelongsToRecording and pauseIfTabsGone', () => {
  const live = binding({ allowedOrigin: 'https://shop.test', followOrigins: ['https://accounts.test'] });

  it('needs the tab to exist', () => {
    expect(tabBelongsToRecording(live, null, false)).toBe(false);
    expect(tabBelongsToRecording(live, { url: 'https://other.test/' }, false)).toBe(true);
  });

  it('when strict, rejects a reused tab id showing an unknown site', () => {
    expect(tabBelongsToRecording(live, { url: 'chrome://newtab/' }, true)).toBe(false);
    expect(tabBelongsToRecording(live, { url: 'https://other.test/' }, true)).toBe(false);
    expect(tabBelongsToRecording(live, { url: 'https://shop.test/a' }, true)).toBe(true);
    expect(tabBelongsToRecording(live, { url: 'https://accounts.test/' }, true)).toBe(true);
    expect(tabBelongsToRecording(live, {}, true)).toBe(true);
  });

  it('pauses when every tab lookup fails', async () => {
    const paused = await pauseIfTabsGone(live, () => Promise.reject(new Error('No tab')));
    expect(paused).toMatchObject({ status: 'paused', pausedReason: 'browser-restarted' });
  });

  it('keeps recording when the tab exists (a stopped worker, not a restart)', async () => {
    expect(await pauseIfTabsGone(live, async () => ({ url: 'https://shop.test/' }))).toBeNull();
  });

  it('on a browser start, pauses when the old id is now another page', async () => {
    expect(await pauseIfTabsGone(live, async () => ({ url: 'chrome://newtab/' }), true)).toMatchObject({ status: 'paused' });
  });
});

describe('autoPauseReason', () => {
  it('reads the reason for this recording only', () => {
    const stored = { recordingId: 'r', status: 'paused', pausedReason: 'browser-restarted' };
    expect(autoPauseReason(stored, 'r')).toBe('browser-restarted');
    expect(autoPauseReason({ ...stored, pausedReason: 'tab-closed' }, 'r')).toBe('tab-closed');
    expect(autoPauseReason(stored, 'other')).toBeNull();
    expect(autoPauseReason({ ...stored, status: 'recording' }, 'r')).toBeNull();
    expect(autoPauseReason(undefined, 'r')).toBeNull();
  });
});

describe('withPanelStatus', () => {
  it('keeps the pause reason when the panel pauses, so a panel opened later still says why', () => {
    expect(withPanelStatus(binding({ status: 'paused', pausedReason: 'tab-closed' }), 'paused')).toMatchObject({ status: 'paused', pausedReason: 'tab-closed' });
  });

  it('clears the reason on Resume and on Stop', () => {
    const paused = binding({ status: 'paused', pausedReason: 'browser-restarted' });
    expect(withPanelStatus(paused, 'recording').pausedReason).toBeUndefined();
    expect(withPanelStatus(paused, 'stopped').pausedReason).toBeUndefined();
  });

  it('a manual pause has no reason to keep', () => {
    expect(withPanelStatus(binding(), 'paused').pausedReason).toBeUndefined();
  });
});
