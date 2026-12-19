/** Recorder settings kept in `chrome.storage.local`, so the panel writes them and the content script follows them. */
export const RECORDER_PREFS_KEY = 'bhramastra:recorderPrefs';

export interface RecorderPrefs {
  /** Record clicks with no visible effect and no sign of being a control, marked unsure. On unless set to false. */
  recordUnsureClicks?: boolean;
  /** Keep recording when the tab goes to another site than the app (not a sign-in or payment provider, which are always followed). */
  recordOtherSites?: boolean;
}

/** What a stored value means; anything that is not an object is the defaults. */
export function parseRecorderPrefs(value: unknown): RecorderPrefs {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Record<string, unknown>;
  return {
    ...(typeof raw.recordUnsureClicks === 'boolean' ? { recordUnsureClicks: raw.recordUnsureClicks } : {}),
    ...(typeof raw.recordOtherSites === 'boolean' ? { recordOtherSites: raw.recordOtherSites } : {}),
  };
}

export const unsureClicksOn = (prefs: RecorderPrefs): boolean => prefs.recordUnsureClicks !== false;

/** What the setting means when nobody has set it. */
export const OTHER_SITES_DEFAULT = false;
export const otherSitesOn = (prefs: RecorderPrefs): boolean => prefs.recordOtherSites ?? OTHER_SITES_DEFAULT;

export async function readRecorderPrefs(): Promise<RecorderPrefs> {
  try {
    const stored = await chrome.storage.local.get(RECORDER_PREFS_KEY);
    return parseRecorderPrefs(stored[RECORDER_PREFS_KEY]);
  } catch {
    return {};
  }
}

/** Saves the settings given and keeps the ones not given, so one switch never resets another. */
export async function saveRecorderPrefs(next: RecorderPrefs): Promise<void> {
  const current = await readRecorderPrefs();
  await chrome.storage.local.set({ [RECORDER_PREFS_KEY]: { ...current, ...parseRecorderPrefs(next) } });
}
