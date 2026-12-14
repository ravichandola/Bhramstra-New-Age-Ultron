/** The same four themes as the extension (see packages/ui/src/tokens.css). */
export const THEMES = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'reading', label: 'Reading' },
  { id: 'matrix', label: 'Matrix' },
] as const;
export type Theme = (typeof THEMES)[number]['id'];

const KEY = 'bhramastra-admin:theme';

/** The theme chosen in this browser, dark when none was chosen. */
export function storedTheme(): Theme {
  let value: string | null = null;
  try {
    value = localStorage.getItem(KEY);
  } catch {
    // Storage can be blocked; the console still works in the default theme.
  }
  return THEMES.find((t) => t.id === value)?.id ?? 'dark';
}

export function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute('data-theme', theme);
}

const listeners = new Set<() => void>();

export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // Not remembered, but still applied for this visit.
  }
  applyTheme(theme);
  listeners.forEach((listener) => listener());
}
