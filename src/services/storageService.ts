import type { TargetApp, ThemeMode } from '../types/session';

const THEME_KEY = 'bhramastra:theme';
const LAST_TARGET_KEY = 'bhramastra:lastTargetId';
const CUSTOM_ENVIRONMENTS_KEY = 'bhramastra:customEnvironments';
const SAVED_PAGES_KEY = 'bhramastra:savedPages';
const CURRENT_PAGE_KEY = 'bhramastra:currentPage';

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

function isValidTargetApp(value: unknown): value is TargetApp {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    typeof candidate.label === 'string' &&
    candidate.label.length > 0 &&
    typeof candidate.origin === 'string' &&
    typeof candidate.entryRoute === 'string'
  );
}

function parseCustomEnvironments(raw: unknown): TargetApp[] {
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isValidTargetApp) : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(raw) ? raw.filter(isValidTargetApp) : [];
}

export async function loadCustomEnvironments(): Promise<TargetApp[]> {
  if (hasChromeStorage()) {
    try {
      const result = await chrome.storage.local.get(CUSTOM_ENVIRONMENTS_KEY);
      const parsed = parseCustomEnvironments(result[CUSTOM_ENVIRONMENTS_KEY]);
      if (parsed.length > 0) {
        try {
          window.localStorage.setItem(
            CUSTOM_ENVIRONMENTS_KEY,
            JSON.stringify(parsed)
          );
        } catch {
          // Ignore mirror failure
        }
        return parsed;
      }
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    return parseCustomEnvironments(
      window.localStorage.getItem(CUSTOM_ENVIRONMENTS_KEY)
    );
  } catch {
    return [];
  }
}

export async function saveCustomEnvironments(
  environments: TargetApp[]
): Promise<void> {
  const serialized = JSON.stringify(environments);
  try {
    window.localStorage.setItem(CUSTOM_ENVIRONMENTS_KEY, serialized);
  } catch {
    // Ignore storage error
  }
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [CUSTOM_ENVIRONMENTS_KEY]: environments });
    } catch {
      // Ignore storage error
    }
  }
}

function parseStringList(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

export async function loadSavedPages(): Promise<string[]> {
  if (hasChromeStorage()) {
    try {
      const result = await chrome.storage.local.get(SAVED_PAGES_KEY);
      const parsed = parseStringList(result[SAVED_PAGES_KEY]);
      if (parsed.length > 0) {
        try {
          window.localStorage.setItem(SAVED_PAGES_KEY, JSON.stringify(parsed));
        } catch {
          // Ignore mirror failure
        }
        return parsed;
      }
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    return parseStringList(window.localStorage.getItem(SAVED_PAGES_KEY));
  } catch {
    return [];
  }
}

export async function saveSavedPages(pages: string[]): Promise<void> {
  const serialized = JSON.stringify(pages);
  try {
    window.localStorage.setItem(SAVED_PAGES_KEY, serialized);
  } catch {
    // Ignore storage error
  }
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [SAVED_PAGES_KEY]: pages });
    } catch {
      // Ignore storage error
    }
  }
}

export async function loadCurrentPage(): Promise<string | null> {
  if (hasChromeStorage()) {
    try {
      const result = await chrome.storage.local.get(CURRENT_PAGE_KEY);
      const value = result[CURRENT_PAGE_KEY];
      if (typeof value === 'string' && value.trim().length > 0) {
        return value;
      }
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    const raw = window.localStorage.getItem(CURRENT_PAGE_KEY);
    return raw && raw.trim().length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export async function saveCurrentPage(pageName: string | null): Promise<void> {
  try {
    if (pageName) {
      window.localStorage.setItem(CURRENT_PAGE_KEY, pageName);
    } else {
      window.localStorage.removeItem(CURRENT_PAGE_KEY);
    }
  } catch {
    // Ignore storage error
  }
  if (hasChromeStorage()) {
    try {
      if (pageName) {
        await chrome.storage.local.set({ [CURRENT_PAGE_KEY]: pageName });
      } else {
        await chrome.storage.local.remove(CURRENT_PAGE_KEY);
      }
    } catch {
      // Ignore storage error
    }
  }
}

/**
 * Remove saved environments, page labels and the last selection. Theme and
 * companion pairing are settings, not data, so they stay.
 */
export async function clearUserPreferences(): Promise<void> {
  const keys = [LAST_TARGET_KEY, CUSTOM_ENVIRONMENTS_KEY, SAVED_PAGES_KEY, CURRENT_PAGE_KEY];
  for (const key of keys) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage error
    }
  }
  if (hasChromeStorage()) {
    try {
      // The pending list is a meta value plus chunks under `<key>:<n>`: remove every one, or old events could return.
      const stored = await chrome.storage.local.get(null);
      const chunks = Object.keys(stored).filter((k) => k.startsWith('bhramastra:pendingLiveEvents:'));
      await chrome.storage.local.remove([...keys, 'bhramastra:liveCapture', 'bhramastra:pendingLiveEvents', ...chunks]);
    } catch {
      // Ignore storage error
    }
  }
}
