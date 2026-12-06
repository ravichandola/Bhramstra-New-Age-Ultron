import { useSessionStore } from '../../store/useSessionStore';
import { ThemeToggleButton } from '../theme/ThemeToggleButton';
import { BrandLogo } from './BrandLogo';
import { HeaderMenu } from './HeaderMenu';

export function PanelHeader({ inRecord }: { inRecord: boolean }) {
  const status = useSessionStore((state) => state.session?.status ?? 'idle');

  const isRecording = status === 'recording';
  const isPaused = status === 'paused';
  const statusLabel = isRecording
    ? 'Recording'
    : isPaused
      ? 'Paused'
      : 'Idle';

  return (
    <header className="theme-surface flex shrink-0 items-center justify-between gap-2 border-b border-line bg-bg px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <BrandLogo />
        <span className="truncate text-[14px] font-semibold tracking-tight text-text">
          Bhramastra
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {(inRecord || isRecording || isPaused) && <span
          data-testid="status-pill"
          role="status"
          aria-live="polite"
          className={`theme-surface inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
            isRecording
              ? 'border-danger/40 bg-danger/15 text-danger'
              : isPaused
                ? 'border-warning/40 bg-warning/15 text-warning'
                : 'border-line bg-card text-muted'
          }`}
        >
          {isRecording && (
            <span
              aria-hidden="true"
              className="recording-dot h-2 w-2 rounded-full"
            />
          )}
          <span>{statusLabel}</span>
        </span>}

        <ThemeToggleButton />
        {inRecord && <HeaderMenu />}
      </div>
    </header>
  );
}
