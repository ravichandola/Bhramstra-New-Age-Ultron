import { Activity } from 'lucide-react';
import type { DiagnosticsReport } from '../../agent/diagnostics';
import { ReportDownload } from '../export/ReportDownload';

const SHOW = 8;

function List({ title, testId, items }: { title: string; testId: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div data-testid={testId} className="mt-2">
      <p className="m-0 text-[12px] font-semibold text-text">{title} ({items.length})</p>
      <ul className="m-0 mt-1 list-none p-0">
        {items.slice(0, SHOW).map((line, i) => (
          <li key={i} className="border-t border-line py-1 text-[12px] text-muted [overflow-wrap:anywhere] first:border-t-0">{line}</li>
        ))}
        {items.length > SHOW && <li className="py-1 text-[12px] text-muted">…and {items.length - SHOW} more in the download.</li>}
      </ul>
    </div>
  );
}

const times = (n: number) => (n > 1 ? ` ×${n}` : '');

/** What Chrome itself reported while the AI tester worked, read through the debugger on the test window. */
export function DiagnosticsSection({ report }: { report: DiagnosticsReport }) {
  if (!report.available) {
    return (
      <section data-testid="agent-diagnostics" className="rounded-[var(--radius-card)] border border-line bg-surface p-4 text-[12.5px]">
        <p className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-text"><Activity size={14} aria-hidden="true" /> Browser diagnostics</p>
        <p data-testid="agent-diagnostics-unavailable" className="mt-1.5 text-warning [overflow-wrap:anywhere]">Not collected: {report.unavailableReason}</p>
      </section>
    );
  }
  const consoleLines = report.console.map((c) => `${c.level}: ${c.text}${times(c.count)}`);
  const exceptionLines = report.exceptions.map((e) => `${e.errorClass || 'Error'}${e.where ? ` at ${e.where}` : ''}${times(e.count)}`);
  const requestLines = report.requestProblems.map((r) => `${r.method} ${r.url} → ${r.reason}${times(r.count)}`);
  const findingLines = report.findings.map((f) => `${f.severity ?? 'info'}: ${f.evidence.expected ?? f.ruleId} (${f.evidence.observed ?? f.target})${times(f.occurrenceCount)}`);
  const clean = consoleLines.length + exceptionLines.length + requestLines.length + findingLines.length === 0;
  const kb = Math.round(report.totals.transferBytes / 1024).toLocaleString();

  return (
    <section data-testid="agent-diagnostics" className="rounded-[var(--radius-card)] border border-line bg-surface p-4 text-[12.5px]">
      <p className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-text"><Activity size={14} aria-hidden="true" /> Browser diagnostics</p>
      <p className="mt-1.5 text-muted">
        {report.totals.requests.toLocaleString()} requests · {kb} KB · {report.totals.failedRequests} failed · {report.console.length} console messages · {report.exceptions.length} exceptions
      </p>
      {clean && <p data-testid="agent-diagnostics-clean" className="mt-1.5 text-text">Chrome reported no errors, failed requests or issues.</p>}
      <List title="Uncaught exceptions" testId="agent-diag-exceptions" items={exceptionLines} />
      <List title="Console errors and warnings" testId="agent-diag-console" items={consoleLines} />
      <List title="Failed requests" testId="agent-diag-requests" items={requestLines} />
      <List title="Chrome issues and header checks" testId="agent-diag-findings" items={findingLines} />
      <div className="mt-3 border-t border-line pt-3">
        <ReportDownload
          filenameBase="browser-diagnostics"
          formats={[{ extension: 'json', label: 'Diagnostics (.json)', mimeType: 'application/json;charset=utf-8', serialize: () => JSON.stringify(report, null, 2) }]}
        />
      </div>
    </section>
  );
}
