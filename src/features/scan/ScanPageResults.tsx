import { ArrowRight, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { CheckOutcome, CheckStatus, ScanIssue, ScanReportPage } from '../../scan/contracts';
import { formatScanIssueForCopy, INSPECTION_LABELS, scanCheckLabel } from '../../scan/reportDetails';
import { useScanStore } from '../../store/useScanStore';
import { useSessionStore } from '../../store/useSessionStore';
import { formatVitalValue } from '../metrics/metricsUtils';
import type { MetricRating } from '../metrics/webVitalsTypes';
import { CopyTextButton } from '../export/CopyTextButton';

const INITIAL_PAGE_RENDER_LIMIT = 15;

const VITALS_RATING_STYLE: Record<MetricRating, string> = {
  good: 'border-success/40 bg-success/10 text-success',
  'needs-improvement': 'border-warning/40 bg-warning/10 text-warning',
  poor: 'border-danger/40 bg-danger/10 text-danger',
};

const VITALS_RATING_LABEL: Record<MetricRating, string> = {
  good: 'Good',
  'needs-improvement': 'Needs improvement',
  poor: 'Poor',
};

const OUTCOME_ORDER: CheckStatus[] = ['FAIL', 'RESTRICTED', 'SKIPPED', 'PASS'];
const OUTCOME_COLOR: Record<CheckStatus, string> = {
  PASS: 'text-success',
  FAIL: 'text-danger',
  SKIPPED: 'text-muted',
  RESTRICTED: 'text-warning',
};

export function ScanCheckResult({ outcome, issue = false }: {
  outcome: CheckOutcome | ScanIssue;
  issue?: boolean;
}) {
  const { evidence } = outcome;
  const details = [
    evidence.statusCode !== undefined ? `HTTP ${evidence.statusCode}` : undefined,
    evidence.method,
    evidence.errorClass,
    evidence.detail,
  ].filter(Boolean);

  return (
    <li
      data-testid={issue ? 'scan-issue-item' : 'scan-check-result'}
      className="min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg p-2.5 text-[12px] [overflow-wrap:anywhere]"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="min-w-0">
          <p className="m-0 text-[13px] font-semibold text-text">{scanCheckLabel(outcome.ruleId)}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`rounded-full bg-card px-1.5 py-0.5 text-[10px] font-semibold ${OUTCOME_COLOR[outcome.status]}`}>
              {outcome.status}{outcome.occurrenceCount > 1 && ` ×${outcome.occurrenceCount}`}
            </span>
            {outcome.severity && <span className="text-[11px] capitalize text-muted">{outcome.severity} severity</span>}
          </div>
        </div>
        {issue && (
          <CopyTextButton text={formatScanIssueForCopy(outcome)} label="Copy issue details" testId="copy-scan-issue" />
        )}
      </div>
      <dl className="mb-0 mt-2 grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-[11px]">
        {issue && (
          <>
            <dt className="text-muted">Page</dt>
            <dd className="m-0">
              {outcome.pageUrl}
              {'affectedPages' in outcome && outcome.affectedPageCount && outcome.affectedPageCount > 1 && (
                <details data-testid="scan-issue-affected-pages" className="mt-1">
                  <summary className="cursor-pointer text-muted">
                    +{outcome.affectedPageCount - 1} more {outcome.affectedPageCount - 1 === 1 ? 'page' : 'pages'}
                  </summary>
                  <ul className="m-0 mt-1 list-none p-0">
                    {(outcome.affectedPages ?? []).filter((url) => url !== outcome.pageUrl).map((url) => (
                      <li key={url}>{url}</li>
                    ))}
                  </ul>
                </details>
              )}
            </dd>
          </>
        )}
        <dt className="text-muted">Target</dt><dd className="m-0"><code>{outcome.target}</code></dd>
      </dl>
      {(evidence.expected || evidence.observed || details.length > 0) && (
        <dl className="mb-0 mt-2 grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 gap-y-1 border-t border-line pt-2">
          {evidence.expected && <><dt className="text-muted">Expected</dt><dd className="m-0">{evidence.expected}</dd></>}
          {evidence.observed && <><dt className="text-muted">Observed</dt><dd className="m-0">{evidence.observed}</dd></>}
          {details.length > 0 && <><dt className="text-muted">Details</dt><dd className="m-0">{details.join(' · ')}</dd></>}
        </dl>
      )}
      {outcome.category && <p className="mb-0 mt-2 font-mono text-[10px] text-muted">{outcome.category}</p>}
    </li>
  );
}

export function ScanPageResults({ pages }: { pages: ScanReportPage[] }) {
  const [showAllPages, setShowAllPages] = useState(false);
  const pageCount = pages.filter((page) => page.kind === 'page').length;
  const probeCount = pages.length - pageCount;
  const visiblePages = showAllPages
    ? pages
    : pages.slice(0, INITIAL_PAGE_RENDER_LIMIT);

  return (
    <section
      aria-labelledby="scan-page-results-heading"
      data-testid="scan-page-results"
      className="theme-surface flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <h2 id="scan-page-results-heading" className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted">
          Page Results
        </h2>
        <span className="text-[11px] text-muted">
          {pageCount} {pageCount === 1 ? 'page' : 'pages'}
          {probeCount > 0 && ` · ${probeCount} link ${probeCount === 1 ? 'probe' : 'probes'}`}
        </span>
      </div>
      {pages.length === 0 && <p className="m-0 text-[12px] text-muted">No page details recorded yet.</p>}
      {visiblePages.map((page, index) => {
        const outcomes = OUTCOME_ORDER.flatMap((status) => page.outcomes.filter((outcome) => outcome.status === status));
        return (
          <details
            key={page.pageId}
            id={`scan-page-${page.pageId}`}
            data-testid="scan-page-result"
            open={index === 0}
            className="group min-w-0 rounded-[var(--radius-btn)] border border-line"
          >
            <summary className="flex cursor-pointer list-none items-start gap-2 p-2.5 focus-visible:outline focus-visible:outline-accent">
              <ChevronDown className="mt-0.5 shrink-0 -rotate-90 text-accent-text group-open:rotate-0" size={15} aria-hidden="true" />
              <div className="min-w-0 grow">
                <p className="m-0 break-all font-mono text-[12px] font-semibold text-text">{page.displayUrl}</p>
                <p className="m-0 text-[11px] text-muted">
                  {page.kind === 'link_probe' && 'Link probe · '}{INSPECTION_LABELS[page.inspectionScope]}
                  {' · '}{page.responseStatus != null ? `HTTP ${page.responseStatus}` : 'HTTP status unavailable'}
                  {page.inspectionScope !== 'pending' && ` · ${page.durationMs} ms`}
                </p>
                <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-[11px] font-semibold" data-testid="scan-page-check-counts">
                  {OUTCOME_ORDER.map((status) => (
                    <span key={status} className={page.checkCounts[status] ? OUTCOME_COLOR[status] : 'text-muted'}>
                      {page.checkCounts[status]} {status.toLowerCase()}
                    </span>
                  ))}
                  {page.vitals?.overallRating && (
                    <span
                      data-testid="scan-page-vitals-rating"
                      className={`rounded-full border px-1.5 py-0 text-[10px] font-semibold ${VITALS_RATING_STYLE[page.vitals.overallRating]}`}
                    >
                      Vitals: {VITALS_RATING_LABEL[page.vitals.overallRating]}
                    </span>
                  )}
                </div>
                {page.vitals && (
                  <div
                    data-testid="scan-page-vitals-strip"
                    className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[10.5px] text-muted"
                  >
                    <span>LCP {formatVitalValue('LCP', page.vitals.lcp?.value)}</span>
                    <span>INP {formatVitalValue('INP', page.vitals.inp?.value)}</span>
                    <span>CLS {formatVitalValue('CLS', page.vitals.cls?.value)}</span>
                    <span>FCP {formatVitalValue('FCP', page.vitals.fcp?.value)}</span>
                    <span>TTFB {formatVitalValue('TTFB', page.vitals.ttfb?.value)}</span>
                    {page.vitals.clientPerf?.cpuRendering && (
                      <span>TBT {page.vitals.clientPerf.cpuRendering.tbtMs} ms</span>
                    )}
                    {page.vitals.clientPerf?.dom && (
                      <span>Nodes {page.vitals.clientPerf.dom.domNodes}</span>
                    )}
                  </div>
                )}
              </div>
            </summary>
            <div className="flex flex-col gap-2 border-t border-line p-2.5">
              {page.requestedUrl && page.requestedUrl !== page.displayUrl && (
                <p className="m-0 break-all text-[11px] text-muted"><strong>Requested URL</strong> {page.requestedUrl}</p>
              )}
              {page.sourcePageUrl && (
                <p className="m-0 break-all text-[11px] text-muted"><strong>Discovered from</strong> {page.sourcePageUrl}</p>
              )}
              {page.coverageEvents.length > 0 && (
                <a className="self-start text-[11px] text-accent-text underline" href="#scan-coverage-heading">Review coverage details</a>
              )}
              {page.vitals && (
                <div className="flex items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[11px]">
                  <span className="text-muted">
                    Full CPU profile, DOM, memory &amp; network breakdown
                  </span>
                  <button
                    type="button"
                    data-testid="view-page-perf-metrics"
                    onClick={() => {
                      useScanStore.getState().setMetricsFocusPageId(page.pageId);
                      useSessionStore.getState().setActiveTab('metrics');
                    }}
                    className="inline-flex shrink-0 items-center gap-1 font-semibold text-accent-text hover:underline"
                  >
                    View performance in Metrics
                    <ArrowRight size={12} aria-hidden="true" />
                  </button>
                </div>
              )}
              {outcomes.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                  {outcomes.map((outcome) => <ScanCheckResult key={outcome.id} outcome={outcome} />)}
                </ul>
              ) : (
                <p className="m-0 text-[12px] text-muted">
                  {page.inspectionScope === 'pending' ? 'Waiting for check results.' : 'No checks completed on this attempt.'}
                </p>
              )}
            </div>
          </details>
        );
      })}
      {pages.length > INITIAL_PAGE_RENDER_LIMIT && (
        <button
          type="button"
          data-testid="scan-show-all-pages"
          aria-expanded={showAllPages}
          onClick={() => setShowAllPages((v) => !v)}
          className="theme-surface min-h-[36px] rounded-[var(--radius-btn)] border border-line bg-bg px-3 text-[12px] font-semibold text-accent-text hover:border-accent"
        >
          {showAllPages ? 'Show fewer pages' : `Show all ${pages.length} pages`}
        </button>
      )}
    </section>
  );
}
