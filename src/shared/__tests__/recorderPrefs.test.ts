import { afterEach, describe, expect, it, vi } from 'vitest';
import { OTHER_SITES_DEFAULT, RECORDER_PREFS_KEY, otherSitesOn, parseRecorderPrefs, readRecorderPrefs, saveRecorderPrefs, unsureClicksOn } from '../recorderPrefs';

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

describe('recording on other sites', () => {
  it('reads the setting next to the other one and ignores values that are not booleans', () => {
    expect(parseRecorderPrefs({ recordUnsureClicks: false, recordOtherSites: true })).toEqual({ recordUnsureClicks: false, recordOtherSites: true });
    expect(parseRecorderPrefs({ recordOtherSites: 1 })).toEqual({});
  });

  it('follows the default until it is set', () => {
    expect(OTHER_SITES_DEFAULT).toBe(true);
    expect(otherSitesOn({})).toBe(true);
    expect(otherSitesOn({ recordOtherSites: true })).toBe(true);
    expect(otherSitesOn({ recordOtherSites: false })).toBe(false);
  });

  it('saving one setting keeps the other', async () => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set: async (o: Record<string, unknown>) => void Object.assign(store, o) } },
    });
    await saveRecorderPrefs({ recordUnsureClicks: false });
    await saveRecorderPrefs({ recordOtherSites: true });
    expect(await readRecorderPrefs()).toEqual({ recordUnsureClicks: false, recordOtherSites: true });
    await saveRecorderPrefs({ recordOtherSites: false });
    expect((await readRecorderPrefs()).recordOtherSites).toBe(false);
  });
});
