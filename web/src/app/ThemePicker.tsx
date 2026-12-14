import { Field, Select } from '@bhramastra/ui';
import { useState } from 'react';
import { saveTheme, storedTheme, THEMES, type Theme } from './theme';

/** Dark, light, reading or matrix, as in the extension. Remembered in this browser only. */
export function ThemePicker() {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  return (
    <Field label="Theme">
      <Select
        size="small"
        value={theme}
        data-testid="theme-pick"
        onChange={(e) => {
          const next = e.target.value as Theme;
          saveTheme(next);
          setTheme(next);
        }}
      >
        {THEMES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </Select>
    </Field>
  );
}
