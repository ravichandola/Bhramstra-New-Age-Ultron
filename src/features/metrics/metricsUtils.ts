import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';

export interface ComputedMetrics {
  coveragePct: number;
  passRateLabel: string;
  passRateSublabel: string;
  actionsPerMin: string;
  clicks: number;
  inputs: number;
  navigations: number;
  checkpointsCount: number;
  buckets: number[];
}

export function computeSessionMetrics(
  session: RecordingSession,
  actions: ActionItem[],
  checkpoints: CheckpointItem[],
  activeDurationMs: number
): ComputedMetrics {
  const gapPenalty = Math.min(40, session.gaps.length * 6);
  const coveragePct = Math.max(60, 100 - gapPenalty);

  const passedCount = checkpoints.filter((c) => c.status === 'pass').length;
  const passRateLabel =
    checkpoints.length === 0
      ? '—'
      : `${Math.round((passedCount / checkpoints.length) * 100)}%`;
  const passRateSublabel =
    checkpoints.length === 0
      ? 'No checks yet'
      : `${passedCount} of ${checkpoints.length} checks`;

  const durationMinutes = Math.max(activeDurationMs / 60_000, 1 / 6);
  const rate = actions.length / durationMinutes;
  const actionsPerMin = rate.toFixed(1);

  const clicks = actions.filter((a) => a.kind === 'click').length;
  const inputs = actions.filter((a) => a.kind === 'input').length;
  const navigations = actions.filter((a) => a.kind === 'navigation').length;
  const checkpointsCount = checkpoints.length;

  const bucketCount = 8;
  const buckets = Array.from({ length: bucketCount }, () => 0);
  if (actions.length > 0) {
    const start = session.startedAt;
    const span = Math.max(1000, activeDurationMs);
    for (const action of actions) {
      const ratio = Math.min(0.999, Math.max(0, (action.timestamp - start) / span));
      const idx = Math.floor(ratio * bucketCount);
      buckets[idx] = (buckets[idx] ?? 0) + 1;
    }
  }

  return {
    coveragePct,
    passRateLabel,
    passRateSublabel,
    actionsPerMin,
    clicks,
    inputs,
    navigations,
    checkpointsCount,
    buckets,
  };
}
