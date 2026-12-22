import { Button, PAGE_SUBTITLE, PAGE_TITLE } from '@bhramastra/ui';
import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown, FileCode2, ScanSearch, ShieldAlert, Trash2, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { applyAiSummary } from '../../ai/sessionSummarizer';
import { applyAiLabels } from '../../ai/stepLabeler';
import type { ScanReport } from '../../scan/contracts';
import { buildScanReportHtml, buildScanReportJson, buildScanReportMarkdown } from '../../scan/report';
import {
  buildPlaywrightSpec,
  buildSessionCsv,
  buildSessionJson,
  buildTestCaseHtml,
  buildTestStepsMarkdown,
} from '../../services/exportService';
import { requestDeleteEverything } from '../feedback/deleteEverythingFlow';
import { useAiStore } from '../../store/useAiStore';
import { applyTestData, applyTestVariables } from '../../testdata/plan';
import { loadLatestScanReport } from '../../store/useScanStore';
import { useSessionStore } from '../../store/useSessionStore';
import { readyBlocks, useBlockStore } from '../../store/useBlockStore';
import { useElementStore } from '../../store/useElementStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { buildTestCasePlaywright, caseRecording, replayPlan, reviewedChecksOnly } from '../../testcase/export';
import { createPreparer } from '../regression/preparer';
import { AiAssistSection } from './AiAssistSection';
import { CleanupSection } from './CleanupSection';
import { BugReportSection } from './BugReportSection';
import { ExportSummary } from './ExportSummary';
import { ReplayButton } from './ReplayButton';
import { ReportDownload } from './ReportDownload';
import { TestDataSection } from './TestDataSection';
import { useCleanup } from './useCleanup';
import { useTestData } from './useTestData';

type ReportKind = 'scan' | 'functional';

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

/** Says how many checks shown in Review a draft's replay leaves out, so a Green replay is not read as checking them. */
function skippedChecksNote(count: number): string {
  if (count === 0) return '';
  return ` ${count} ${count === 1 ? 'check' : 'checks'} guessed from the recording ${count === 1 ? 'is' : 'are'} not run until reviewed.`;
}

function FunctionalReportExport() {
  const recordedSession = useSessionStore((state) => state.session);
  const recordedActions = useSessionStore((state) => state.actions);
  const checkpoints = useSessionStore((state) => state.checkpoints);
  const activeDurationMs = useSessionStore((state) => state.activeDurationMs);
  const aiLabels = useAiStore((state) => state.labels);
  const aiSummary = useAiStore((state) => state.summary);
  // Steps the user accepted for removal are dropped first, so every export, replay and report agrees.
  const cleanup = useCleanup(recordedActions, recordedSession?.entryRoute);
  const workingActions = cleanup.actions;
  const actions = useMemo(() => applyAiLabels(workingActions, aiLabels), [workingActions, aiLabels]);
  const session = useMemo(() => (recordedSession ? applyAiSummary(recordedSession, aiSummary) : null), [recordedSession, aiSummary]);
  const testData = useTestData(workingActions);
  // Replay runs locally with the recorded values; downloads get the TEST_DATA-parameterized copy.
  const exportActions = useMemo(() => applyTestData(actions, testData.active), [actions, testData.active]);
  const exportSession = useMemo(() => (session ? applyTestVariables(session, testData.active) : null), [session, testData.active]);

  // The session's test case, as Review shows it, after blocks and shared elements. One replay runs recorded values,
  // so data rows are not split out.
  const storedCase = useTestCaseStore((state) => (recordedSession ? state.testCases.find((t) => t.id === recordedSession.id) : undefined));
  const elements = useElementStore((state) => state.elements);
  const blocks = useBlockStore((state) => state.blocks);
  const preparedCase = useMemo(
    () => (storedCase ? createPreparer({ elements, blocks: readyBlocks(blocks) })([{ ...storedCase, dataSets: undefined }])[0] ?? null : null),
    [storedCase, elements, blocks]
  );
  // Replay and the Playwright file run what Review shows, as a suite run does; without a test case, the recording.
  const replay = useMemo(() => {
    if (!session) return null;
    const base = { session, actions, checkpoints };
    return replayPlan(preparedCase, (storedCase && preparedCase && caseRecording(storedCase, preparedCase, base)) || base);
  }, [session, actions, checkpoints, storedCase, preparedCase]);

  if (!session || !exportSession || !replay || (actions.length === 0 && checkpoints.length === 0)) {
    return (
      <p data-testid="export-empty-notice" className="m-0 text-[12px] text-muted">
        Nothing to export yet. Record at least one step on the Record tab, then come back here.
      </p>
    );
  }

  const playwrightSpec = () => {
    const base = { session: exportSession, actions: exportActions, checkpoints };
    const source = replay.source === 'test-case' && storedCase && preparedCase ? caseRecording(storedCase, preparedCase, base) : null;
    return source && preparedCase
      ? buildTestCasePlaywright(reviewedChecksOnly(preparedCase), source.session, source.actions, source.checkpoints, { dataDriven: {} })
      : buildPlaywrightSpec(base.session, base.actions, base.checkpoints, { dataDriven: {} });
  };

  return (
    <>
      <ExportSummary
        session={session}
        actionsCount={actions.length}
        checkpointsCount={checkpoints.length}
        activeDurationMs={activeDurationMs}
      />
      <CleanupSection suggestions={cleanup.suggestions} recordedActions={recordedActions} />
      <p data-testid="replay-source" className="m-0 text-[12px] text-muted">
        {replay.source === 'test-case'
          ? `Replay and the Playwright file run the test case from Review (${replay.steps} ${replay.steps === 1 ? 'step' : 'steps'}).${skippedChecksNote(replay.skippedChecks)} The other formats describe the recording.`
          : 'Replay runs the recording as captured. Review the steps to change what runs.'}
      </p>
      <ReplayButton session={session} actions={replay.actions} checkpoints={replay.checkpoints} />
      <TestDataSection testData={testData} />
      {/* The replay's own steps, so a failure names the step that ran. */}
      <BugReportSection session={session} actions={replay.actions} checkpoints={replay.checkpoints} variables={testData.detected} />
      <AiAssistSection session={session} actions={workingActions} checkpoints={checkpoints} />
      <ReportDownload
        filenameBase={`bhramastra-session-${session.id.slice(0, 8)}`}
        formats={[
          { extension: 'spec.ts', label: 'Playwright (.spec.ts)', mimeType: 'text/typescript;charset=utf-8', serialize: playwrightSpec },
          { extension: 'html', label: 'Report (.html)', mimeType: 'text/html;charset=utf-8', serialize: () => buildTestCaseHtml(exportSession, exportActions, checkpoints) },
          { extension: 'md', label: 'Test Steps (.md)', mimeType: 'text/markdown;charset=utf-8', serialize: () => buildTestStepsMarkdown(exportSession, exportActions, checkpoints) },
          { extension: 'json', label: 'JSON (.json)', mimeType: 'application/json', serialize: () => buildSessionJson(exportSession, exportActions, checkpoints) },
          { extension: 'csv', label: 'CSV (.csv)', mimeType: 'text/csv;charset=utf-8', serialize: () => buildSessionCsv(exportSession, exportActions, checkpoints) },
        ]}
      />
    </>
  );
}

function ReportSection({ kind, title, subtitle, icon: Icon, open, onOpen, children }: {
  kind: ReportKind;
  title: string;
  subtitle: string;
  icon: LucideIcon;
  open: boolean;
  onOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={onOpen}
      className="surface surface-interactive min-w-0"
    >
      <h2 className="m-0">
        <Collapsible.Trigger
          data-testid={`export-${kind}-toggle`}
          className="group flex min-h-[64px] w-full items-center justify-between gap-2 rounded-[var(--radius-card)] px-3.5 py-3 text-left text-[14px] font-semibold text-text hover:text-accent-text focus-visible:outline focus-visible:outline-accent"
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-btn)] bg-accent/15 text-accent-text">
              <Icon size={18} aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span>{title}</span>
              <span className="text-[11.5px] font-normal text-muted">{subtitle}</span>
            </span>
          </span>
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
      <ReportSection kind="scan" title="Scan report" subtitle="Issues found by your latest audit" icon={ScanSearch} open={openReport === 'scan'} onOpen={(open) => setOpenReport(open ? 'scan' : null)}>
        <ScanReportExport />
      </ReportSection>
      <ReportSection kind="functional" title="Test script &amp; steps" subtitle="Playwright, HTML report, Markdown, JSON or CSV from your recording" icon={FileCode2} open={openReport === 'functional'} onOpen={(open) => setOpenReport(open ? 'functional' : null)}>
        <FunctionalReportExport />
      </ReportSection>
    </section>
  );
}

function DangerZone() {
  return (
    <section
      aria-labelledby="danger-zone-heading"
      data-testid="danger-zone"
      className="surface mt-2 flex flex-col gap-3 border-danger/30 p-4"
    >
      <div className="flex items-start gap-3">
        <ShieldAlert size={18} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="danger-zone-heading" className="m-0 text-[13.5px] font-bold text-text">Delete all data</h2>
          <p className="m-0 mt-0.5 text-[12px] text-muted">
            Removes recordings, steps, checkpoints, scans, reports, metrics history and saved environments or page labels from every tab. Download what you need first.
          </p>
        </div>
      </div>
      <Button
        variant="danger"
        block
        data-testid="delete-all-btn"
        onClick={() => void requestDeleteEverything()}
      >
        <Trash2 size={15} aria-hidden="true" />
        Delete all data…
      </Button>
    </section>
  );
}

export function ExportTab() {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div>
        <h1 className={PAGE_TITLE}>Export</h1>
        <p className={PAGE_SUBTITLE}>
          Choose what you want to take with you. Tap a card to see formats and download.
        </p>
      </div>
      <ReportsExportSection showHeading={false} />
      <DangerZone />
    </div>
  );
}
