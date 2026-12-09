import { CheckCircle2 } from 'lucide-react';
import type { ScanReport } from '../../scan/contracts';
import {
  describeScanCoverage,
  formatScanCoverageForCopy,
  scanCheckLabel,
  scanCoverageLabel,
  summarizeScanPageAttempts,
} from '../../scan/reportDetails';
import { CopyTextButton } from '../export/CopyTextButton';
import { ScanCheckResult, ScanPageResults } from './ScanPageResults';

interface ScanReportViewProps {
  report: ScanReport;
}

export function ScanReportView({ report }: ScanReportViewProps) {
  const { attempts, counts, summary } = summarizeScanPageAttempts(report.pages);
  const passRateText =
    report.summary.passRatePct === null ? '—' : `${report.summary.passRatePct}%`;

  return (
    <div className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]" data-testid="scan-report-view">
      <section
        data-testid="scan-verdict"
        className={`animate-pop flex items-center gap-3 rounded-[var(--radius-card)] border p-4 ${
          report.issues.length === 0 ? 'border-success/40 bg-success/10' : 'border-warning/40 bg-warning/10'
        }`}
      >
        <span className={`font-mono text-[28px] font-bold leading-none ${report.issues.length === 0 ? 'text-success' : 'text-warning'}`}>
          {report.issues.length}
        </span>
        <div className="min-w-0">
          <p className="m-0 text-[14px] font-bold text-text">
            {report.issues.length === 0 ? 'No problems found' : report.issues.length === 1 ? 'Problem found' : 'Problems found'}
          </p>
          <p className="m-0 text-[12px] text-muted">
            {counts.Inspected} {counts.Inspected === 1 ? 'page' : 'pages'} checked · pass rate {passRateText}. Details below; download from the Export tab.
          </p>
        </div>
      </section>

      {/* Issues Detected */}
      <section
        aria-labelledby="issues-detected-heading"
        data-testid="scan-issues-section"
        className="theme-surface flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="issues-detected-heading"
            className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted"
          >
            Issues Detected
          </h2>
          <span className="font-mono text-[12px] font-semibold text-text">
            {report.issues.length}
          </span>
        </div>

        {report.issues.length === 0 ? (
          <div
            data-testid="scan-no-issues"
            className="flex items-center gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-3 py-2.5 text-[12.5px] text-success"
          >
            <CheckCircle2 size={15} aria-hidden="true" />
            <span>{report.summary.passedChecks > 0
              ? 'No issues detected in evaluated checks.'
              : 'No evaluated checks are available for this run.'}</span>
          </div>
        ) : (
          <ul
            data-testid="scan-issues-list"
            className="m-0 flex list-none flex-col gap-2 p-0"
          >
            {report.issues.map((issue) => (
              <ScanCheckResult key={issue.id} outcome={issue} issue />
            ))}
          </ul>
        )}
      </section>

      {/* Working Summary */}
      <section
        aria-labelledby="working-summary-heading"
        data-testid="scan-working-summary"
        className="theme-surface flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="working-summary-heading"
            className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted"
          >
            Run summary
          </h2>
          <span
            data-testid="scan-completeness-badge"
            className="rounded-full border border-line bg-bg px-2 py-0.5 text-[11px] font-medium capitalize text-text"
          >
            {report.summary.completeness}
          </span>
        </div>

        <p data-testid="scan-page-attempt-summary" className="m-0 text-[12px] font-semibold text-text">{summary}</p>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5">
            <div className="text-[11px] text-muted">Inspected pages</div>
            <div
              data-testid="summary-inspected-pages"
              className="mt-0.5 font-mono text-[16px] font-bold text-text"
            >
              {counts.Inspected}
            </div>
            <div className="text-[11px] text-muted">
              Page limit {report.summary.maxPages}
            </div>
          </div>

          <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5">
            <div className="text-[11px] text-muted">Reachable links</div>
            <div
              data-testid="summary-reachable-links"
              className="mt-0.5 font-mono text-[16px] font-bold text-text"
            >
              {report.summary.reachableLinks}
            </div>
            <div className="text-[11px] text-muted">
              {report.run.mode === 'quick'
                ? `${report.summary.probedLinks} HTTP probes attempted`
                : 'Discovered pages reached'}
            </div>
          </div>

          <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5">
            <div className="text-[11px] text-muted">Checks passed</div>
            <div
              data-testid="summary-passed-checks"
              className="mt-0.5 font-mono text-[16px] font-bold text-success"
            >
              {report.summary.passedChecks}
            </div>
            <div className="text-[11px] text-muted">
              {report.summary.failedChecks} failed · {report.summary.skippedChecks} skipped · {report.summary.restrictedChecks} restricted
            </div>
          </div>

          <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5">
            <div className="text-[11px] text-muted">Pass rate</div>
            <div
              data-testid="summary-pass-rate"
              className="mt-0.5 font-mono text-[16px] font-bold text-text"
            >
              {passRateText}
            </div>
            <div className="text-[11px] text-muted">
              {report.summary.passedChecks + report.summary.failedChecks} evaluated checks
            </div>
          </div>
        </div>
        {report.summary.unrecordedPages > 0 && (
          <p className="m-0 text-[11px] text-muted">
            {report.summary.unrecordedPages} {report.summary.unrecordedPages === 1 ? 'attempt has' : 'attempts have'} no saved page details.
          </p>
        )}
      </section>

      <section
        aria-labelledby="scan-pages-attempted-heading"
        data-testid="scan-pages-attempted"
        className="theme-surface flex min-w-0 flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
      >
        <h2 id="scan-pages-attempted-heading" className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted">
          Pages Attempted
        </h2>
        {attempts.length === 0 ? (
          <p className="m-0 text-[12px] text-muted">No page attempts recorded.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {attempts.map((attempt) => (
              <li
                key={attempt.pageId}
                data-testid="scan-attempted-page"
                className="min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg p-2.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <a
                    href={`#scan-page-${attempt.pageId}`}
                    className="min-w-0 font-mono text-[12px] font-medium text-accent-text underline"
                  >
                    {attempt.displayUrl}
                  </a>
                  <span className="text-[11px] font-semibold text-text">{attempt.status}</span>
                </div>
                <dl className="mb-0 mt-2 grid grid-cols-2 gap-1.5 text-[11px]">
                  <div><dt className="text-muted">Crawl depth</dt><dd className="m-0">{attempt.depth}</dd></div>
                  <div><dt className="text-muted">Response status</dt><dd className="m-0">{attempt.responseStatus ?? 'Unavailable'}</dd></div>
                  <div><dt className="text-muted">Duration</dt><dd className="m-0">{attempt.status === 'In progress' ? 'In progress' : `${attempt.durationMs} ms`}</dd></div>
                  <div><dt className="text-muted">Detected issues</dt><dd className="m-0">{attempt.issueCount}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ScanPageResults key={report.run.runId} pages={report.pages} />

      {/* Coverage & Restrictions */}
      <section
        aria-labelledby="scan-coverage-heading"
        data-testid="scan-coverage-section"
        className="theme-surface flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
      >
        <h2
          id="scan-coverage-heading"
          className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted"
        >
          Coverage &amp; Restrictions
        </h2>

        {report.coverageDetails.length === 0 ? (
          <p className="m-0 text-[12px] text-muted">No coverage limits or restricted checks recorded.</p>
        ) : (
          <ul data-testid="scan-coverage-list" className="m-0 flex list-none flex-col gap-1.5 p-0">
            {report.coverageDetails.map((entry) => (
              <li
                key={JSON.stringify(entry)}
                className="min-w-0 rounded-[var(--radius-btn)] border border-line bg-bg p-2.5 text-[12px]"
              >
                <div className="mb-2 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                  <div className="min-w-0">
                    <p className="m-0 text-[13px] font-semibold text-text">
                      {entry.reasonCode ? scanCoverageLabel(entry.reasonCode) : scanCheckLabel(entry.checkRuleId ?? 'Check outcome')}
                    </p>
                    <p className="mb-0 mt-1 w-fit rounded-full bg-card px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                      {entry.status === 'LIMIT' ? 'Coverage limit' : entry.status}{entry.count > 1 && ` ×${entry.count}`}
                    </p>
                  </div>
                  <CopyTextButton
                    text={formatScanCoverageForCopy(entry)}
                    label="Copy coverage details"
                    testId="copy-scan-coverage"
                  />
                </div>
                <p className="m-0 leading-relaxed text-text">{describeScanCoverage(entry)}</p>
                <div className="mt-2 space-y-1 border-t border-line pt-2 text-[11px]">
                  {entry.pageUrl && entry.pageId ? (
                    <p className="m-0 text-muted">
                      <span className="mr-2">Page</span>
                      <a className="text-accent-text underline" href={`#scan-page-${entry.pageId}`}>{entry.pageUrl}</a>
                    </p>
                  ) : (
                    <p className="m-0 text-[11px] text-muted">Run-level event</p>
                  )}
                  {entry.checkRuleId && entry.reasonCode && (
                    <p className="m-0 text-muted"><strong>Check</strong> {scanCheckLabel(entry.checkRuleId)}</p>
                  )}
                  {entry.target && entry.target !== entry.pageUrl && (
                    <p className="m-0 text-muted"><strong>Target</strong> <code>{entry.target}</code></p>
                  )}
                  {entry.expected && <p className="m-0 break-words text-muted"><strong>Expected</strong> {entry.expected}</p>}
                  {entry.reasonCode && (
                    <p className="m-0 text-[10px] text-muted">Code <code>{entry.reasonCode}</code></p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

    </div>
  );
}
