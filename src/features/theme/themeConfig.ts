import type { ThemeMode } from '../../types/session';

export type LogoVariant = 'amber' | 'cobalt';

export const THEME_ORDER: readonly ThemeMode[] = [
  'dark',
  'light',
  'reading',
  'matrix',
];

export interface ThemeDefinition {
  mode: ThemeMode;
  label: string;
  nextLabel: string;
  logoVariant: LogoVariant;
}

export const THEME_META: Record<ThemeMode, ThemeDefinition> = {
  dark: {
    mode: 'dark',
    label: 'Dark',
    nextLabel: 'Light',
    logoVariant: 'amber',
  },
  light: {
    mode: 'light',
    label: 'Light',
    nextLabel: 'Reading',
    logoVariant: 'cobalt',
  },
  reading: {
    mode: 'reading',
    label: 'Reading',
    nextLabel: 'Matrix mode',
    logoVariant: 'cobalt',
  },
  matrix: {
    mode: 'matrix',
    label: 'Matrix mode',
    nextLabel: 'Dark',
    logoVariant: 'amber',
  },
};

export function getLogoVariantForTheme(theme: ThemeMode): LogoVariant {
  return THEME_META[theme].logoVariant;
}

export function getNextTheme(current: ThemeMode): ThemeMode {
  const index = THEME_ORDER.indexOf(current);
  const nextIndex = (index + 1) % THEME_ORDER.length;
  return THEME_ORDER[nextIndex] ?? 'dark';
}
