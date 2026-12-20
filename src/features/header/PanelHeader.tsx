import { signInEnabled, useAuthStore } from '../../store/useAuthStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useSessionStore } from '../../store/useSessionStore';
import { ThemeToggleButton } from '../theme/ThemeToggleButton';
import { BrandLogo } from './BrandLogo';
import { HeaderMenu } from './HeaderMenu';

export function PanelHeader() {
  const activeTab = useSessionStore((state) => state.activeTab);
  const inRecord = activeTab === 'overview';
  const status = useSessionStore((state) => state.session?.status ?? 'idle');

  const signedIn = useAuthStore((state) => state.status === 'signedIn') && signInEnabled();
  const workspaceName = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === state.activeId)?.name);

  const isRecording = status === 'recording';
  const isPaused = status === 'paused';
  const statusLabel = isRecording
    ? 'Recording'
    : isPaused
      ? 'Paused'
      : 'Ready';

  return (
    <header className="theme-surface flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-line bg-gradient-to-b from-accent/10 to-transparent px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <BrandLogo />
        <span
          data-testid="brand-wordmark"
          // While recording or paused the pill needs the room: below 440 px the logo alone stands for the name
          // (half a word, "hra…", reads worse than none).
          className={`truncate bg-gradient-to-r from-text to-accent-text bg-clip-text text-[30px] font-bold leading-none tracking-[0.06em] text-transparent ${isRecording || isPaused ? 'max-[440px]:hidden' : ''}`}
          style={{ fontFamily: 'var(--font-brand)' }}
        >
          <span className="sr-only">B</span>
          <span aria-hidden="true">hramastra</span>
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {(inRecord || isRecording || isPaused) && <span
          data-testid="status-pill"
          role="status"
          aria-live="polite"
          className={`theme-surface inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${!isRecording && !isPaused ? 'max-[360px]:hidden' : ''} ${
            isRecording
              ? 'border-danger/40 bg-danger/15 text-danger shadow-[0_0_12px_-2px_var(--danger)]'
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
        <HeaderMenu />
      </div>

      {signedIn && workspaceName && (
        <p data-testid="header-workspace" title={workspaceName} className="m-0 w-full truncate text-[11.5px] text-muted">
          Workspace: <span className="font-semibold text-text">{workspaceName}</span>
        </p>
      )}
    </header>
  );
}
