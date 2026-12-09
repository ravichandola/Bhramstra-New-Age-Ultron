import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown, Download } from 'lucide-react';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { applyAiSummary } from '../../ai/sessionSummarizer';
import { applyAiLabels } from '../../ai/stepLabeler';
import type { ScanReport } from '../../scan/contracts';
import { buildScanReportHtml, buildScanReportJson, buildScanReportMarkdown } from '../../scan/report';
import {
  buildPlaywrightSpec,
  buildSessionCsv,
  buildSessionJson,
  buildTestStepsMarkdown,
  downloadFile,
} from '../../services/exportService';
import { useAiStore } from '../../store/useAiStore';
import { applyTestData, applyTestVariables } from '../../testdata/plan';
import { loadLatestScanReport } from '../../store/useScanStore';
import { useSessionStore } from '../../store/useSessionStore';
import { AiAssistSection } from './AiAssistSection';
import { ExportPreview } from './ExportPreview';
import { ExportSummary } from './ExportSummary';
import { ReplayButton } from './ReplayButton';
import { TestDataSection } from './TestDataSection';
import { useTestData } from './useTestData';

type ReportKind = 'scan' | 'functional';

interface ExportFormat {
  extension: string;
  label: string;
  mimeType: string;
  serialize: () => string;
}

function ReportDownload({ filenameBase, formats }: {
  filenameBase: string;
  formats: [ExportFormat, ...ExportFormat[]];
}) {
  const formatId = useId();
  const [extension, setExtension] = useState(formats[0].extension);
  const [downloaded, setDownloaded] = useState('');
  const format = formats.find((option) => option.extension === extension) ?? formats[0];
  const title = `${filenameBase}.${format.extension}`;
  const content = format.serialize();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  const exportReport = async () => {
    if (exporting) return;
    setExporting(true);
    setError('');
    try {
      await downloadFile(title, content, format.mimeType);
      setDownloaded(title);
    } catch {
      setError('The report could not be downloaded. Try again.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <fieldset disabled={exporting} data-testid="export-format" className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
        <legend className="mb-1.5 text-[12px] font-semibold text-muted">File format</legend>
        {formats.map((format) => (
          <label key={format.extension} className="relative min-w-0">
            <input
              type="radio"
              name={formatId}
              value={format.extension}
              checked={extension === format.extension}
              onChange={() => {
                setExtension(format.extension);
                setDownloaded('');
                setError('');
              }}
              className="peer sr-only"
            />
            <span className="theme-surface flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-2 text-[12px] text-muted peer-checked:border-accent peer-checked:bg-accent/10 peer-checked:text-text peer-focus-visible:outline peer-focus-visible:outline-accent peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
              <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-current">
                {extension === format.extension && <span className="m-0.5 block size-1.5 rounded-full bg-accent-text" />}
              </span>
              {format.label}
            </span>
          </label>
        ))}
      </fieldset>
      <button
        type="button"
        data-testid="export-download-btn"
        disabled={exporting}
        onClick={() => void exportReport()}
        className="theme-surface inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-btn)] bg-accent px-3 text-[13px] font-semibold text-accent-ink hover:opacity-95 disabled:opacity-45"
      >
        <Download size={15} aria-hidden="true" />
        {exporting ? 'Exporting…' : 'Export'}
      </button>
      {error && <p role="alert" className="m-0 text-[12px] text-danger">{error}</p>}
      {downloaded && (
        <p role="status" data-testid="export-status" className="m-0 text-[12px] text-success [overflow-wrap:anywhere]">
          Exported {downloaded}
        </p>
      )}
      <ExportPreview key={title} title={title} content={content} />
    </div>
  );
}

function ScanReportExport() {
  const [report, setReport] = useState<ScanReport | null>(null);
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');

  useEffect(() => {
    let active = true;
    loadLatestScanReport().then((latestReport) => {
      if (!active) return;
      setReport(latestReport);
      setState('loaded');
    }, () => {
      if (active) setState('failed');
    });
    return () => { active = false; };
  }, []);

  if (state === 'loading') {
    return <p role="status" className="m-0 text-[12px] text-muted">Loading the latest scan report…</p>;
  }
  if (state === 'failed') {
    return <p role="alert" className="m-0 text-[12px] text-danger">The scan report could not be loaded.</p>;
  }
  if (!report) {
    return <p data-testid="scan-export-empty" className="m-0 text-[12px] text-muted">Run a scan to generate a Scan Report.</p>;
  }

  return (
    <>
      <div className="min-w-0 text-[12px] text-muted [overflow-wrap:anywhere]">
        <p className="m-0 font-medium text-text">{report.run.sanitizedTarget}</p>
        <p className="m-0">
          {report.run.mode === 'quick' ? 'Quick audit' : 'Deep scan'} · {report.run.status} · {report.summary.inspectedPages} pages inspected
        </p>
      </div>
      <ReportDownload
        filenameBase={`bhramastra-scan-${report.run.runId.slice(0, 8)}`}
        formats={[
          { extension: 'md', label: 'Markdown (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => buildScanReportMarkdown(report) },
          { extension: 'json', label: 'JSON (.json)', mimeType: 'application/json', serialize: () => buildScanReportJson(report) },
          { extension: 'html', label: 'HTML (.html)', mimeType: 'text/html;charset=utf-8', serialize: () => buildScanReportHtml(report) },
        ]}
      />
    </>
  );
}

function FunctionalReportExport() {
  const recordedSession = useSessionStore((state) => state.session);
  const recordedActions = useSessionStore((state) => state.actions);
  const checkpoints = useSessionStore((state) => state.checkpoints);
  const activeDurationMs = useSessionStore((state) => state.activeDurationMs);
  const aiLabels = useAiStore((state) => state.labels);
  const aiSummary = useAiStore((state) => state.summary);
  const actions = useMemo(() => applyAiLabels(recordedActions, aiLabels), [recordedActions, aiLabels]);
  const session = useMemo(() => (recordedSession ? applyAiSummary(recordedSession, aiSummary) : null), [recordedSession, aiSummary]);
  const testData = useTestData(recordedActions);
  // Replay runs locally with the recorded values; downloads get the TEST_DATA-parameterized copy.
  const exportActions = useMemo(() => applyTestData(actions, testData.active), [actions, testData.active]);
  const exportSession = useMemo(() => (session ? applyTestVariables(session, testData.active) : null), [session, testData.active]);

  if (!session || !exportSession || (actions.length === 0 && checkpoints.length === 0)) {
    return (
      <p data-testid="export-empty-notice" className="m-0 text-[12px] text-muted">
        Record at least one action or checkpoint to generate a Functional Report.
      </p>
    );
  }

  return (
    <>
      <ExportSummary
        session={session}
        actionsCount={actions.length}
        checkpointsCount={checkpoints.length}
        activeDurationMs={activeDurationMs}
      />
      <ReplayButton session={session} actions={actions} checkpoints={checkpoints} />
      <TestDataSection testData={testData} />
      <AiAssistSection session={session} actions={recordedActions} checkpoints={checkpoints} />
      <ReportDownload
        filenameBase={`bhramastra-session-${session.id.slice(0, 8)}`}
        formats={[
          { extension: 'spec.ts', label: 'Playwright (.spec.ts)', mimeType: 'text/typescript;charset=utf-8', serialize: () => buildPlaywrightSpec(exportSession, exportActions, checkpoints) },
          { extension: 'md', label: 'Test Steps (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => buildTestStepsMarkdown(exportSession, exportActions, checkpoints) },
          { extension: 'json', label: 'JSON (.json)', mimeType: 'application/json', serialize: () => buildSessionJson(exportSession, exportActions, checkpoints) },
          { extension: 'csv', label: 'CSV (.csv)', mimeType: 'text/csv;charset=utf-8', serialize: () => buildSessionCsv(exportSession, exportActions, checkpoints) },
        ]}
      />
    </>
  );
}

function ReportSection({ kind, title, open, onOpen, children }: {
  kind: ReportKind;
  title: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={onOpen}
      className="theme-surface min-w-0 rounded-[var(--radius-card)] border border-line bg-card"
    >
      <h2 className="m-0">
        <Collapsible.Trigger
          data-testid={`export-${kind}-toggle`}
          className="group flex min-h-[48px] w-full items-center justify-between gap-2 rounded-[var(--radius-card)] px-3.5 py-2.5 text-left text-[14px] font-semibold text-text hover:text-accent-text focus-visible:outline focus-visible:outline-accent"
        >
          {title}
          <ChevronDown size={16} className="shrink-0 -rotate-90 text-muted transition-transform group-data-[state=open]:rotate-0" aria-hidden="true" />
        </Collapsible.Trigger>
      </h2>
      <Collapsible.Content data-testid={`export-${kind}-report`} className="flex min-w-0 flex-col gap-3 border-t border-line p-3.5">
        {open && children}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

export function ReportsExportSection({ showHeading = true }: { showHeading?: boolean }) {
  const [openReport, setOpenReport] = useState<ReportKind | null>(null);
  return (
    <section
      aria-labelledby="reports-export-heading"
      data-testid="reports-export-section"
      className="flex min-w-0 flex-col gap-3"
    >
      {showHeading && (
        <h2
          id="reports-export-heading"
          className="m-0 text-[13px] font-semibold uppercase tracking-wider text-muted"
        >
          Exports &amp; Reports
        </h2>
      )}
      <ReportSection kind="scan" title="Scan Report" open={openReport === 'scan'} onOpen={(open) => setOpenReport(open ? 'scan' : null)}>
        <ScanReportExport />
      </ReportSection>
      <ReportSection kind="functional" title="Functional Report" open={openReport === 'functional'} onOpen={(open) => setOpenReport(open ? 'functional' : null)}>
        <FunctionalReportExport />
      </ReportSection>
    </section>
  );
}

export function ExportTab() {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">Export</h1>
      <ReportsExportSection showHeading={false} />
    </div>
  );
}
