import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileJson,
  FileText,
  ShieldOff,
} from 'lucide-react';
import { useState } from 'react';
import type { IssueSeverity, ScanReport } from '../../scan/contracts';
import {
  buildScanReportHtml,
  buildScanReportJson,
  buildScanReportMarkdown,
} from '../../scan/report';
import { downloadFile } from '../../services/exportService';
import { ExportPreview } from '../export/ExportPreview';

interface ScanReportViewProps {
  report: ScanReport;
}

const SEVERITY_BADGE: Record<IssueSeverity, string> = {
  high: 'border-danger/40 bg-danger/15 text-danger',
  medium: 'border-warning/40 bg-warning/15 text-warning',
  low: 'border-line bg-bg text-muted',
};

export function ScanReportView({ report }: ScanReportViewProps) {
  const [preview, setPreview] = useState<{ title: string; content: string } | null>(
    null
  );
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const passRateText =
    report.summary.passRatePct === null ? '—' : `${report.summary.passRatePct}%`;

  const triggerExport = async (
    ext: 'json' | 'md' | 'html',
    content: string,
    mimeType: string
  ) => {
    const filename = `bhramastra-scan-${report.run.runId.slice(0, 8)}.${ext}`;
    await downloadFile(filename, content, mimeType);
    setPreview({ title: filename, content });
    setExportStatus(`Exported ${filename}`);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="scan-report-view">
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
            Working Summary
          </h2>
          <span
            data-testid="scan-completeness-badge"
            className="rounded-full border border-line bg-bg px-2 py-0.5 text-[11px] font-medium capitalize text-text"
          >
            {report.summary.completeness}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[var(--radius-btn)] border border-line bg-bg p-2.5">
            <div className="text-[11px] text-muted">Inspected pages</div>
            <div
              data-testid="summary-inspected-pages"
              className="mt-0.5 font-mono text-[16px] font-bold text-text"
            >
              {report.summary.inspectedPages}
            </div>
            <div className="text-[11px] text-muted">
              Attempted: {report.summary.attemptedPages}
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
              Probed: {report.summary.probedLinks}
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
              Failed: {report.summary.failedChecks}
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
              Skipped {report.summary.skippedChecks} · Restricted{' '}
              {report.summary.restrictedChecks}
            </div>
          </div>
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
            <span>No issues detected in evaluated checks.</span>
          </div>
        ) : (
          <ul
            data-testid="scan-issues-list"
            className="m-0 flex list-none flex-col gap-2 p-0"
          >
            {report.issues.map((issue) => {
              const sev = issue.severity ?? 'low';
              return (
                <li
                  key={issue.id}
                  data-testid="scan-issue-item"
                  className="flex flex-col gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg p-2.5 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle
                        size={13}
                        className={
                          sev === 'high'
                            ? 'text-danger'
                            : sev === 'medium'
                              ? 'text-warning'
                              : 'text-muted'
                        }
                        aria-hidden="true"
                      />
                      <span className="font-mono text-[11.5px] font-semibold text-text">
                        {issue.category ?? 'DOMAIN_RULE_VIOLATION'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {issue.occurrenceCount > 1 && (
                        <span className="rounded-full border border-line bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-muted">
                          ×{issue.occurrenceCount}
                        </span>
                      )}
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase ${SEVERITY_BADGE[sev]}`}
                      >
                        {sev}
                      </span>
                    </div>
                  </div>

                  <div className="font-mono text-[11px] break-all text-muted">
                    {issue.pageUrl} · {issue.target}
                  </div>

                  {issue.evidence.expected && (
                    <div className="text-[11.5px] text-muted">
                      <strong className="font-medium text-text">Expected:</strong>{' '}
                      {issue.evidence.expected}
                    </div>
                  )}
                  {issue.evidence.observed && (
                    <div className="text-[11.5px] text-text">
                      <strong className="font-medium">Observed:</strong>{' '}
                      {issue.evidence.observed}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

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

        {report.coverageReasons.length === 0 ? (
          <p className="m-0 text-[12px] text-muted">
            No skipped or restricted checks recorded.
          </p>
        ) : (
          <ul
            data-testid="scan-coverage-list"
            className="m-0 flex list-none flex-col gap-1.5 p-0"
          >
            {report.coverageReasons.map((ev) => (
              <li
                key={`${ev.code}:${ev.message}`}
                className="flex items-start justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[12px]"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <ShieldOff
                    size={13}
                    className="mt-0.5 shrink-0 text-muted"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] font-semibold text-text">
                      {ev.code}
                    </div>
                    <div className="text-[11.5px] text-muted">{ev.message}</div>
                  </div>
                </div>
                <span className="shrink-0 rounded-full border border-line bg-card px-2 py-0.5 font-mono text-[11px] font-semibold text-text">
                  {ev.count}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Scan Exports */}
      <section
        aria-label="Export scan report"
        className="theme-surface flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-card p-3.5"
      >
        <h2 className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted">
          Export Report
        </h2>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            data-testid="scan-export-json-btn"
            onClick={() =>
              void triggerExport(
                'json',
                buildScanReportJson(report),
                'application/json'
              )
            }
            className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-[12px] font-semibold text-text hover:border-accent"
          >
            <FileJson size={14} aria-hidden="true" />
            <span>JSON</span>
          </button>

          <button
            type="button"
            data-testid="scan-export-md-btn"
            onClick={() =>
              void triggerExport(
                'md',
                buildScanReportMarkdown(report),
                'text/markdown;charset=utf-8'
              )
            }
            className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-[12px] font-semibold text-text hover:border-accent"
          >
            <FileText size={14} aria-hidden="true" />
            <span>Markdown</span>
          </button>

          <button
            type="button"
            data-testid="scan-export-html-btn"
            onClick={() =>
              void triggerExport(
                'html',
                buildScanReportHtml(report),
                'text/html;charset=utf-8'
              )
            }
            className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[var(--radius-btn)] border border-line bg-bg px-2 text-[12px] font-semibold text-text hover:border-accent"
          >
            <FileCode2 size={14} aria-hidden="true" />
            <span>HTML</span>
          </button>
        </div>

        {exportStatus && (
          <div
            role="status"
            aria-live="polite"
            data-testid="scan-export-status"
            className="flex items-center gap-2 rounded-[var(--radius-btn)] border border-success/30 bg-success/10 px-3 py-2 text-[12px] text-success"
          >
            <Download size={13} aria-hidden="true" />
            <span>{exportStatus}</span>
          </div>
        )}

        {preview && <ExportPreview title={preview.title} content={preview.content} />}
      </section>
    </div>
  );
}
