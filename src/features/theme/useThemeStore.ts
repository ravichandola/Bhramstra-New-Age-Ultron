import { create } from 'zustand';
import {
  getCachedThemeSync,
  loadTheme,
  saveTheme,
} from '../../services/storageService';
import type { ThemeMode } from '../../types/session';
import {
  type LogoVariant,
  getLogoVariantForTheme,
  getNextTheme,
} from './themeConfig';

interface ThemeStoreState {
  theme: ThemeMode;
  logoVariant: LogoVariant;
  hydrated: boolean;
  hydrateTheme: () => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
  cycleTheme: () => Promise<void>;
}

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

const initialTheme: ThemeMode =
  typeof window !== 'undefined' ? getCachedThemeSync() : 'dark';

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  theme: initialTheme,
  logoVariant: getLogoVariantForTheme(initialTheme),
  hydrated: false,

  hydrateTheme: async () => {
    const stored = await loadTheme();
    applyThemeToDocument(stored);
    set({
      theme: stored,
      logoVariant: getLogoVariantForTheme(stored),
      hydrated: true,
    });
  },

  setTheme: async (theme: ThemeMode) => {
    applyThemeToDocument(theme);
    set({
      theme,
      logoVariant: getLogoVariantForTheme(theme),
    });
    await saveTheme(theme);
  },

  cycleTheme: async () => {
    const next = getNextTheme(get().theme);
    await get().setTheme(next);
  },
}));
