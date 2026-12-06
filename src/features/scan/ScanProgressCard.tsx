import { Loader2, Square } from 'lucide-react';
import { isTerminalScanStatus, type ScanRun } from '../../scan/contracts';

interface ScanProgressCardProps {
  run: ScanRun;
  isCancelling: boolean;
  onCancel: () => void;
}

export function ScanProgressCard({
  run,
  isCancelling,
  onCancel,
}: ScanProgressCardProps) {
  const isTerminal = isTerminalScanStatus(run.status);
  const isPartial =
    run.status === 'partial' ||
    run.status === 'cancelled' ||
    run.status === 'interrupted';

  const statusBadgeClass =
    run.status === 'completed'
      ? 'border-success/40 bg-success/15 text-success'
      : run.status === 'failed'
        ? 'border-danger/40 bg-danger/15 text-danger'
        : isPartial
          ? 'border-warning/40 bg-warning/15 text-warning'
          : 'border-accent/40 bg-accent/15 text-accent-text';

  return (
    <section
      aria-label="Scan progress"
      data-testid="scan-progress-card"
      className="theme-surface flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {!isTerminal && (
            <Loader2
              size={15}
              className="shrink-0 animate-spin text-accent-text"
              aria-hidden="true"
            />
          )}
          <span className="truncate font-mono text-[12px] font-semibold text-text">
            {run.sanitizedTarget}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isPartial && (
            <span
              data-testid="scan-partial-badge"
              className="rounded-full border border-warning/40 bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning"
            >
              Partial results
            </span>
          )}
          <span
            data-testid="scan-status-badge"
            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${statusBadgeClass}`}
          >
            {run.status}
          </span>
        </div>
      </div>

      <progress
        value={run.progress.attemptedPages}
        max={Math.max(1, run.progress.maxPages)}
        aria-label="Scan page progress"
        className="h-2 w-full overflow-hidden rounded-full accent-[var(--accent)]"
      />

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <span data-testid="scan-progress-pages" className="font-mono text-text">
          Attempted {run.progress.attemptedPages} / {run.progress.maxPages} pages
          {run.progress.maxLinkProbes > 0
            ? ` · Probed ${run.progress.probedLinks} / ${run.progress.maxLinkProbes} links`
            : ''}
        </span>
        <span data-testid="scan-current-check" className="truncate text-muted">
          {run.progress.currentCheck}
        </span>
      </div>

      {!isTerminal && (
        <button
          type="button"
          disabled={isCancelling}
          data-testid="scan-cancel-btn"
          onClick={onCancel}
          className="theme-surface inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-4 text-[13px] font-semibold text-danger hover:bg-danger/20 disabled:opacity-50"
        >
          <Square size={14} aria-hidden="true" />
          <span>{isCancelling ? 'Cancelling…' : 'Cancel'}</span>
        </button>
      )}
    </section>
  );
}
