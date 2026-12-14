import { Field, Select } from '@bhramastra/ui';
import { useSyncExternalStore } from 'react';
import { onThemeChange, saveTheme, storedTheme, THEMES, type Theme } from './theme';

/** Dark, light, reading or matrix, as in the extension. Remembered in this browser only. */
export function ThemePicker({ compact = false }: { compact?: boolean }) {
  // More than one picker can be on screen; they all show the theme in use.
  const theme = useSyncExternalStore(onThemeChange, storedTheme);
  return (
    <Field label="Theme" hideLabel={compact}>
      <Select
        size="small"
        value={theme}
        data-testid="theme-pick"
        onChange={(e) => saveTheme(e.target.value as Theme)}
      >
        {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </Select>
    </Field>
  );
}
