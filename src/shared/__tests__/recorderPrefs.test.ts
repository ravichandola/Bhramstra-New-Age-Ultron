import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECORDER_PREFS_KEY, parseRecorderPrefs, readRecorderPrefs, saveRecorderPrefs, unsureClicksOn } from '../recorderPrefs';

afterEach(() => vi.unstubAllGlobals());

describe('recorder prefs', () => {
  it('is on unless switched off', () => {
    expect(unsureClicksOn({})).toBe(true);
    expect(unsureClicksOn({ recordUnsureClicks: true })).toBe(true);
    expect(unsureClicksOn({ recordUnsureClicks: false })).toBe(false);
  });

  it.each([undefined, null, 'x', 3, [], { recordUnsureClicks: 'no' }])('takes %j as the defaults', (value) => {
    expect(parseRecorderPrefs(value)).toEqual({});
  });

  it('reads and writes chrome.storage.local, and falls back when storage fails', async () => {
    const set = vi.fn(async () => {});
    vi.stubGlobal('chrome', { storage: { local: { get: async () => ({ [RECORDER_PREFS_KEY]: { recordUnsureClicks: false } }), set } } });
    expect(await readRecorderPrefs()).toEqual({ recordUnsureClicks: false });
    await saveRecorderPrefs({ recordUnsureClicks: true });
    expect(set).toHaveBeenCalledWith({ [RECORDER_PREFS_KEY]: { recordUnsureClicks: true } });
    vi.stubGlobal('chrome', { storage: { local: { get: async () => { throw new Error('gone'); } } } });
    expect(await readRecorderPrefs()).toEqual({});
  });
});
