import { formatSampleCount, formatVitalValue } from './metricsUtils';
import { CORE_VITAL_NAMES, WEB_VITALS_THRESHOLDS } from './webVitalsThresholds';
import type { MetricRating, VitalsSummary } from './webVitalsTypes';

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
            <div
              key={metric}
              data-testid={`vital-card-${metric}`}
              className="theme-surface flex flex-col gap-1 rounded-[var(--radius-card)] border border-line bg-card p-3"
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
            </div>
          );
        })}
      </div>
    </section>
  );
}
