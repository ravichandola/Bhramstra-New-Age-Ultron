import { BookOpen, Moon, Sun, Terminal } from 'lucide-react';
import type { ThemeMode } from '../../types/session';
import { THEME_META } from './themeConfig';
import { useThemeStore } from './useThemeStore';

function ThemeIcon({ mode }: { mode: ThemeMode }) {
  const iconProps = { size: 15, strokeWidth: 2, 'aria-hidden': true as const };
  switch (mode) {
    case 'dark':
      return <Moon {...iconProps} />;
    case 'light':
      return <Sun {...iconProps} />;
    case 'reading':
      return <BookOpen {...iconProps} />;
    case 'matrix':
      return <Terminal {...iconProps} />;
  }
}

export function ThemeToggleButton() {
  const theme = useThemeStore((state) => state.theme);
  const cycleTheme = useThemeStore((state) => state.cycleTheme);
  const meta = THEME_META[theme];

  return (
    <button
      type="button"
      onClick={() => void cycleTheme()}
      data-testid="theme-toggle"
      aria-label={`Theme: ${meta.label}. Switch to ${meta.nextLabel}`}
      title={`Switch to ${meta.nextLabel}`}
      className="theme-surface inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-btn)] border border-line bg-card px-2.5 text-[11.5px] font-medium text-text hover:border-accent max-[500px]:px-0"
    >
      <ThemeIcon mode={theme} />
      {/* Icon only below 500 px (the longest name, "Matrix mode", cut the wordmark at 480): the name is in aria-label and title, and the header needs the room for the status pill. */}
      <span className="max-[500px]:hidden">{meta.label}</span>
    </button>
  );
}
