import { BarChart3 } from 'lucide-react';
import { formatDurationMmSs } from '../../store/timer';
import { useSessionStore } from '../../store/useSessionStore';
import { ActivityChart } from './ActivityChart';
import { BreakdownTable } from './BreakdownTable';
import { computeSessionMetrics } from './metricsUtils';
import { StatTile } from './StatTile';

export function MetricsTab() {
  const session = useSessionStore((state) => state.session);
  const actions = useSessionStore((state) => state.actions);
  const checkpoints = useSessionStore((state) => state.checkpoints);
  const activeDurationMs = useSessionStore((state) => state.activeDurationMs);

  if (!session) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
            Metrics
          </h1>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Coverage, pass rate, and timing telemetry.
          </p>
        </div>

        <div
          data-testid="metrics-empty"
          className="theme-surface flex flex-col items-center gap-2 rounded-[var(--radius-card)] border border-line bg-card px-4 py-8 text-center"
        >
          <BarChart3 size={22} className="text-muted" aria-hidden="true" />
          <p className="m-0 text-[14px] font-semibold text-text">
            No session metrics yet
          </p>
          <p className="m-0 text-[12.5px] text-muted">
            Start a recording session to view coverage, pass rate, and activity over time.
          </p>
        </div>
      </div>
    );
  }

  const metrics = computeSessionMetrics(
    session,
    actions,
    checkpoints,
    activeDurationMs
  );

  const gapSublabel =
    session.gaps.length === 0
      ? 'No gaps recorded'
      : `${session.gaps.length} gap recorded`;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
          Metrics
        </h1>
        <p className="mt-0.5 text-[12.5px] text-muted">
          {session.targetLabel} · {session.origin}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StatTile
          label="Coverage"
          value={`${metrics.coveragePct}%`}
          sublabel={gapSublabel}
          testId="metric-coverage"
        />
        <StatTile
          label="Pass rate"
          value={metrics.passRateLabel}
          sublabel={metrics.passRateSublabel}
          testId="metric-pass-rate"
        />
        <StatTile
          label="Actions / min"
          value={metrics.actionsPerMin}
          sublabel={session.status === 'recording' ? 'Live pace' : 'Session avg'}
          testId="metric-actions-per-min"
        />
        <StatTile
          label="Duration"
          value={formatDurationMmSs(activeDurationMs)}
          sublabel={session.collector}
          mono
          testId="metric-duration"
        />
      </div>

      <ActivityChart
        buckets={metrics.buckets}
        activeDurationMs={activeDurationMs}
      />

      <BreakdownTable
        clicks={metrics.clicks}
        inputs={metrics.inputs}
        navigations={metrics.navigations}
        checkpointsCount={metrics.checkpointsCount}
      />
    </div>
  );
}
