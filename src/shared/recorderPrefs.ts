/** Recorder settings kept in `chrome.storage.local`, so the panel writes them and the content script follows them. */
export const RECORDER_PREFS_KEY = 'bhramastra:recorderPrefs';

export interface RecorderPrefs {
  /** Record clicks with no visible effect and no sign of being a control, marked unsure. On unless set to false. */
  recordUnsureClicks?: boolean;
}

/** What a stored value means; anything that is not an object is the defaults. */
export function parseRecorderPrefs(value: unknown): RecorderPrefs {
  if (!value || typeof value !== 'object') return {};
  const raw = (value as Record<string, unknown>).recordUnsureClicks;
  return typeof raw === 'boolean' ? { recordUnsureClicks: raw } : {};
}

export const unsureClicksOn = (prefs: RecorderPrefs): boolean => prefs.recordUnsureClicks !== false;

export async function readRecorderPrefs(): Promise<RecorderPrefs> {
  try {
    const stored = await chrome.storage.local.get(RECORDER_PREFS_KEY);
    return parseRecorderPrefs(stored[RECORDER_PREFS_KEY]);
  } catch {
    return {};
  }
}

export async function saveRecorderPrefs(next: RecorderPrefs): Promise<void> {
  await chrome.storage.local.set({ [RECORDER_PREFS_KEY]: parseRecorderPrefs(next) });
}
