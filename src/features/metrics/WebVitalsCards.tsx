import { useState } from 'react';
import { formatSampleCount, formatVitalValue } from './metricsUtils';
import { CORE_VITAL_NAMES, WEB_VITALS_THRESHOLDS } from './webVitalsThresholds';
import type { CoreVitalName, MetricRating, VitalsSummary } from './webVitalsTypes';

export const RATING_BADGE_CLASS: Record<MetricRating, string> = {
  good: 'border-success/40 bg-success/10 text-success',
  'needs-improvement': 'border-warning/40 bg-warning/10 text-warning',
  poor: 'border-danger/40 bg-danger/10 text-danger',
};

export const RATING_LABEL: Record<MetricRating, string> = {
  good: 'Good',
  'needs-improvement': 'Needs impr.',
  poor: 'Poor',
};

interface WebVitalsCardsProps {
  summary: VitalsSummary;
}

export function WebVitalsCards({ summary }: WebVitalsCardsProps) {
  const [selectedMetric, setSelectedMetric] = useState<CoreVitalName>('LCP');
  const selected = summary[selectedMetric];
  const selectedMeta = WEB_VITALS_THRESHOLDS[selectedMetric];
  const selectedValue = selected.p75;
  const chartMax = selectedMeta.poor * 1.25;
  const goodPosition = (selectedMeta.good / chartMax) * 100;
  const poorPosition = (selectedMeta.poor / chartMax) * 100;
  const markerPosition = selectedValue === null
    ? 0
    : Math.min(100, (selectedValue / chartMax) * 100);

  return (
    <section aria-labelledby="vitals-summary-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2
          id="vitals-summary-heading"
          className="m-0 text-[11.5px] font-semibold uppercase tracking-wider text-muted"
        >
          Core Web Vitals (p75)
        </h2>
        {summary.overallRating && (
          <span
            data-testid="vitals-overall-rating"
            className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${RATING_BADGE_CLASS[summary.overallRating]}`}
          >
            {RATING_LABEL[summary.overallRating]}
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        {CORE_VITAL_NAMES.map((metric) => {
          const item = summary[metric];
          const meta = WEB_VITALS_THRESHOLDS[metric];
          return (
            <button
              key={metric}
              type="button"
              aria-pressed={selectedMetric === metric}
              data-testid={`vital-card-${metric}`}
              onClick={() => setSelectedMetric(metric)}
              className={`theme-surface flex min-w-0 flex-col gap-1 rounded-[var(--radius-card)] border bg-card p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                selectedMetric === metric
                  ? 'border-accent ring-1 ring-accent/30'
                  : 'border-line hover:border-accent/60'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span
                  title={meta.label}
                  className="text-[11px] font-semibold uppercase tracking-wider text-muted"
                >
                  {metric}
                </span>
                {item.rating ? (
                  <span
                    data-testid={`vital-rating-${metric}`}
                    className={`rounded-full border px-1.5 py-0 text-[10px] font-semibold ${RATING_BADGE_CLASS[item.rating]}`}
                  >
                    {RATING_LABEL[item.rating]}
                  </span>
                ) : (
                  <span className="text-[10px] text-muted">N/A</span>
                )}
              </div>

              <span
                data-testid={`vital-p75-${metric}`}
                className="font-mono text-[19px] font-bold leading-tight tabular-nums text-text"
              >
                {formatVitalValue(metric, item.p75)}
              </span>

              <span
                data-testid={`vital-samples-${metric}`}
                className="text-[11px] text-muted"
              >
                {formatSampleCount(item.sampleCount)}
              </span>
            </button>
          );
        })}
      </div>

      <section
        aria-live="polite"
        data-testid="vital-detail"
        className="theme-surface rounded-[var(--radius-card)] border border-line bg-card p-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="m-0 text-[12px] font-semibold text-text">
              {selectedMeta.label}
            </p>
            <p className="mb-0 mt-0.5 text-[11px] text-muted">
              75th percentile · {formatSampleCount(selected.sampleCount)}
            </p>
          </div>
          <span className="shrink-0 font-mono text-[12px] font-bold tabular-nums text-text">
            {formatVitalValue(selectedMetric, selectedValue)}
          </span>
        </div>
        <div
          className="relative mt-3 h-2 overflow-visible rounded-full bg-bg"
          role="img"
          aria-label={`${selectedMetric} threshold scale: good to ${formatVitalValue(selectedMetric, selectedMeta.good)}, needs improvement to ${formatVitalValue(selectedMetric, selectedMeta.poor)}`}
        >
          <div className="absolute inset-y-0 left-0 rounded-l-full bg-success/50" style={{ width: `${goodPosition}%` }} />
          <div className="absolute inset-y-0 bg-warning/60" style={{ left: `${goodPosition}%`, width: `${poorPosition - goodPosition}%` }} />
          <div className="absolute inset-y-0 right-0 rounded-r-full bg-danger/45" style={{ left: `${poorPosition}%` }} />
          {selectedValue !== null && (
            <span
              data-testid="vital-threshold-marker"
              className="absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full border border-card bg-text shadow"
              style={{ left: `${markerPosition}%` }}
            />
          )}
        </div>
        <div className="mt-1.5 flex justify-between gap-2 text-[10px] text-muted">
          <span>Good ≤ {formatVitalValue(selectedMetric, selectedMeta.good)}</span>
          <span>Needs improvement ≤ {formatVitalValue(selectedMetric, selectedMeta.poor)}</span>
          <span>Poor above</span>
        </div>
      </section>
    </section>
  );
}
