import { formatDurationMmSs } from '../../store/timer';
import type { RecordingSession } from '../../types/session';

interface ExportSummaryProps {
  session: RecordingSession;
  actionsCount: number;
  checkpointsCount: number;
  activeDurationMs: number;
}

export function ExportSummary({
  session,
  actionsCount,
  checkpointsCount,
  activeDurationMs,
}: ExportSummaryProps) {
  return (
    <section
      aria-labelledby="export-summary-heading"
      data-testid="export-summary"
      className="theme-surface overflow-hidden rounded-[var(--radius-card)] border border-line bg-card"
    >
      <div className="border-b border-line px-4 py-2.5">
        <h2
          id="export-summary-heading"
          className="m-0 text-[12px] font-semibold uppercase tracking-wider text-muted"
        >
          Export summary
        </h2>
      </div>

      <dl className="m-0 divide-y divide-line text-[13px]">
        <div className="flex items-start justify-between gap-3 px-4 py-2.5">
          <dt className="text-muted">Environment</dt>
          <dd className="m-0 min-w-0 text-right font-medium text-text [overflow-wrap:anywhere]">{session.targetLabel}</dd>
        </div>
        <div className="flex items-start justify-between gap-3 px-4 py-2.5">
          <dt className="text-muted">Origin</dt>
          <dd className="m-0 min-w-0 text-right font-mono text-[12px] text-text [overflow-wrap:anywhere]">{session.origin}</dd>
        </div>
        <div className="flex items-center justify-between px-4 py-2.5">
          <dt className="text-muted">Duration</dt>
          <dd className="m-0 font-mono tabular-nums text-text">
            {formatDurationMmSs(activeDurationMs)}
          </dd>
        </div>
        <div className="flex items-center justify-between px-4 py-2.5">
          <dt className="text-muted">Actions · Checkpoints · Gaps</dt>
          <dd className="m-0 font-mono font-semibold text-text">
            {actionsCount} · {checkpointsCount} · {session.gaps.length}
          </dd>
        </div>
      </dl>
    </section>
  );
}
