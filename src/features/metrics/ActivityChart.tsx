import { formatDurationMmSs } from '../../store/timer';

interface ActivityChartProps {
  buckets: number[];
  activeDurationMs: number;
}

export function ActivityChart({
  buckets,
  activeDurationMs,
}: ActivityChartProps) {
  const maxCount = Math.max(1, ...buckets);
  const width = 280;
  const height = 88;
  const barGap = 8;
  const barWidth = (width - barGap * (buckets.length - 1)) / buckets.length;
  const totalEvents = buckets.reduce((sum, n) => sum + n, 0);

  return (
    <figure className="theme-surface m-0 rounded-[var(--radius-card)] border border-line bg-card p-4">
      <figcaption className="mb-3 flex items-center justify-between gap-2">
        <span className="text-[13.5px] font-semibold text-text">
          Activity over time
          <span className="ml-2 text-[11.5px] font-normal text-muted">
            {totalEvents} {totalEvents === 1 ? 'action' : 'actions'}
          </span>
        </span>
        <span className="font-mono text-[11px] uppercase tracking-wider text-muted">
          {buckets.length} intervals
        </span>
      </figcaption>

      <svg
        role="img"
        aria-label={`Activity over time bar chart showing ${totalEvents} recorded actions across ${buckets.length} intervals`}
        viewBox={`0 0 ${width} ${height}`}
        className="mt-3 h-[88px] w-full overflow-visible"
      >
        {buckets.map((count, index) => {
          const normalized = count / maxCount;
          const barHeight = count === 0 ? 6 : Math.max(12, Math.round(normalized * (height - 8)));
          const x = index * (barWidth + barGap);
          const y = height - barHeight;
          const isLatest = index === buckets.length - 1;
          const span = activeDurationMs / buckets.length;
          const tip = `${formatDurationMmSs(span * index)}–${formatDurationMmSs(span * (index + 1))}: ${count} ${count === 1 ? 'action' : 'actions'}`;

          return (
            <g key={index}>
              <title>{tip}</title>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={barHeight}
              rx={5}
              fill="var(--accent)"
              fillOpacity={count === 0 ? 0.16 : isLatest ? 1 : 0.45}
            />
            {count > 0 && (
              <text
                x={x + barWidth / 2}
                y={y - 4}
                textAnchor="middle"
                fontSize="10"
                fontFamily="var(--font-mono)"
                fill="var(--muted)"
              >
                {count}
              </text>
            )}
            </g>
          );
        })}
      </svg>

      <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-muted">
        <span>00:00</span>
        <span>{formatDurationMmSs(activeDurationMs / 2)}</span>
        <span>{formatDurationMmSs(activeDurationMs)}</span>
      </div>
    </figure>
  );
}
