import type { ThemeMode } from '../types/session';

const THEME_KEY = 'bhramastra:theme';
const LAST_TARGET_KEY = 'bhramastra:lastTargetId';

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.local !== 'undefined'
  );
}

function isThemeMode(value: unknown): value is ThemeMode {
  return (
    value === 'dark' ||
    value === 'light' ||
    value === 'reading' ||
    value === 'matrix'
  );
}

export function getCachedThemeSync(): ThemeMode {
  try {
    const raw = window.localStorage.getItem(THEME_KEY);
    if (isThemeMode(raw)) return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'dark';
}

export async function loadTheme(): Promise<ThemeMode> {
  if (hasChromeStorage()) {
    try {
      const result = await chrome.storage.local.get(THEME_KEY);
      const value = result[THEME_KEY];
      if (isThemeMode(value)) {
        try {
          window.localStorage.setItem(THEME_KEY, value);
        } catch {
          // Ignore mirror failure
        }
        return value;
      }
    } catch {
      // Fallback to localStorage
    }
  }
  return getCachedThemeSync();
}

export async function saveTheme(theme: ThemeMode): Promise<void> {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore mirror failure
  }
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [THEME_KEY]: theme });
    } catch {
      // Ignore storage error
    }
  }
}

export async function loadLastTargetId(): Promise<string | null> {
  if (hasChromeStorage()) {
    try {
      const result = await chrome.storage.local.get(LAST_TARGET_KEY);
      const value = result[LAST_TARGET_KEY];
      if (typeof value === 'string' && value.length > 0) {
        return value;
      }
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    const raw = window.localStorage.getItem(LAST_TARGET_KEY);
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export async function saveLastTargetId(targetId: string | null): Promise<void> {
  try {
    if (targetId) {
      window.localStorage.setItem(LAST_TARGET_KEY, targetId);
    } else {
      window.localStorage.removeItem(LAST_TARGET_KEY);
    }
  } catch {
    // Ignore storage error
  }
  if (hasChromeStorage()) {
    try {
      if (targetId) {
        await chrome.storage.local.set({ [LAST_TARGET_KEY]: targetId });
      } else {
        await chrome.storage.local.remove(LAST_TARGET_KEY);
      }
    } catch {
      // Ignore storage error
    }
  }
}
