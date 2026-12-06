import { X } from 'lucide-react';
import { formatVitalValue } from './metricsUtils';
import { RATING_BADGE_CLASS, RATING_LABEL } from './WebVitalsCards';
import { CORE_VITAL_NAMES, isVitalApplicableForNavigation } from './webVitalsThresholds';
import type {
  CoreVitalName,
  PageVitalsRecord,
  StepVitalsRecord,
  VitalSample,
} from './webVitalsTypes';

export type VitalsDetailRecord = StepVitalsRecord | PageVitalsRecord;

function getSample(record: VitalsDetailRecord, metric: CoreVitalName): VitalSample | null | undefined {
  switch (metric) {
    case 'LCP':
      return record.lcp;
    case 'INP':
      return record.inp;
    case 'CLS':
      return record.cls;
    case 'FCP':
      return record.fcp;
    case 'TTFB':
      return record.ttfb;
  }
}

interface StepVitalsDrawerProps {
  record: VitalsDetailRecord | null;
  onClose: () => void;
}

export function StepVitalsDrawer({ record, onClose }: StepVitalsDrawerProps) {
  if (!record) return null;

  const isStep = 'stepOrder' in record;
  const title = isStep
    ? `Step ${record.stepOrder}: ${record.stepLabel ?? record.stepId}`
    : record.pathname || record.pageUrl;

  return (
    <section
      aria-label="Vitals attribution details"
      data-testid="vitals-detail-drawer"
      className="theme-surface flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-accent/50 bg-card p-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="m-0 text-[12.5px] font-semibold text-text [overflow-wrap:anywhere]">
            {title}
          </p>
          <p className="m-0 mt-0.5 font-mono text-[11px] text-muted [overflow-wrap:anywhere]">
            {record.pageUrl} · {record.navigationType}
            {isStep && ` · settle ${record.settleWindowMs}ms`}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close vitals details"
          data-testid="close-vitals-drawer"
          className="rounded-[var(--radius-btn)] border border-line bg-bg p-1 text-muted hover:text-text"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex flex-col gap-1.5">
        {CORE_VITAL_NAMES.map((metric) => {
          const applicable = isVitalApplicableForNavigation(metric, record.navigationType);
          const sample = applicable ? getSample(record, metric) : null;
          const attrEntries = sample?.attribution
            ? Object.entries(sample.attribution).filter(
                ([, val]) => val !== undefined && val !== ''
              )
            : [];

          return (
            <div
              key={metric}
              className="rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[11.5px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-text">{metric}</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold tabular-nums text-text">
                    {applicable && sample ? formatVitalValue(metric, sample.value) : 'N/A'}
                  </span>
                  {applicable && sample?.rating && (
                    <span
                      className={`rounded-full border px-1.5 py-0 text-[10px] font-semibold ${RATING_BADGE_CLASS[sample.rating]}`}
                    >
                      {RATING_LABEL[sample.rating]}
                    </span>
                  )}
                </div>
              </div>
              {!applicable && (
                <p className="m-0 mt-1 text-[10.5px] text-muted">
                  Not applicable for SPA soft navigation
                </p>
              )}
              {attrEntries.length > 0 && (
                <dl className="mb-0 mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 border-t border-line pt-1 text-[10.5px]">
                  {attrEntries.map(([key, val]) => (
                    <div key={key} className="contents">
                      <dt className="text-muted">{key}</dt>
                      <dd className="m-0 break-all font-mono text-text">{String(val)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[11px]">
        <span className="font-semibold text-text">Long Tasks &amp; TBT: </span>
        {record.longTasks && record.longTasks.count > 0 ? (
          <span className="font-mono text-text">
            {record.longTasks.count} tasks · total {record.longTasks.totalDurationMs} ms · max{' '}
            {record.longTasks.maxDurationMs} ms
            {record.clientPerf?.cpuRendering?.tbtMs !== undefined &&
              ` · TBT ${record.clientPerf.cpuRendering.tbtMs} ms`}
          </span>
        ) : (
          <span className="text-muted">
            None observed
            {record.clientPerf?.cpuRendering?.tbtMs !== undefined &&
              ` · TBT ${record.clientPerf.cpuRendering.tbtMs} ms`}
          </span>
        )}
      </div>

      {record.clientPerf && (
        <div
          data-testid="drawer-client-perf"
          className="rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[11px] font-mono text-muted"
        >
          {record.clientPerf.dom && (
            <span>DOM {record.clientPerf.dom.domNodes} nodes</span>
          )}
          {record.clientPerf.navigation && (
            <span>
              {' · '}DCL {record.clientPerf.navigation.domContentLoadedMs} ms · Load{' '}
              {record.clientPerf.navigation.loadEventMs} ms
            </span>
          )}
          {record.clientPerf.network && (
            <span>
              {' · '}
              {record.clientPerf.network.totalRequests} reqs (
              {(record.clientPerf.network.transferBytes / 1024).toFixed(1)} KB)
            </span>
          )}
        </div>
      )}
    </section>
  );
}
