import { confirmAndDelete } from '../../shared/confirm';
import { ThemedSelect } from '../ui/ThemedSelect';
import { Activity, BarChart3, Download, GitCompareArrows, ListFilter, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScanRun } from '../../scan/contracts';
import { downloadFile } from '../../services/exportService';
import { db } from '../../storage/db';
import { listScanRunsPage, MAX_SCAN_RUNS_PER_MODE } from '../../storage/scanStore';
import { formatDurationMmSs } from '../../store/timer';
import { useScanStore } from '../../store/useScanStore';
import { useSessionStore } from '../../store/useSessionStore';
import { ActivityChart } from './ActivityChart';
import { BreakdownTable } from './BreakdownTable';
import { ClientPerfPanel } from './ClientPerfPanel';
import {
  computeSessionMetrics,
  summarizePageVitals,
  summarizeStepVitals,
} from './metricsUtils';
import {
  buildDeepScanVitalsJson,
  buildRecordingVitalsJson,
  buildVitalsCsv,
} from './metricsExport';
import { StatTile } from './StatTile';
import { StepVitalsDrawer, type VitalsDetailRecord } from './StepVitalsDrawer';
import {
  VitalsCompareSection,
  type ComparableRunOption,
} from './VitalsCompareSection';
import { getVitalsRecordKey, VitalsTable } from './VitalsTable';
import { DEFAULT_VITALS_CONFIG } from './webVitalsThresholds';
import type { PageVitalsRecord } from './webVitalsTypes';
import { WebVitalsCards } from './WebVitalsCards';

type MetricsSource = 'recording' | 'deep-scan';

const INITIAL_DEEP_HISTORY_LIMIT = 3;

function extractScanPageVitals(run: ScanRun): PageVitalsRecord[] {
  return run.pages
    .map((p) => p.vitals)
    .filter((v): v is PageVitalsRecord => Boolean(v));
}

export function MetricsTab() {
  const session = useSessionStore((state) => state.session);
  const actions = useSessionStore((state) => state.actions);
  const checkpoints = useSessionStore((state) => state.checkpoints);
  const stepVitals = useSessionStore((state) => state.stepVitals);
  const runHistory = useSessionStore((state) => state.runHistory);
  const activeDurationMs = useSessionStore((state) => state.activeDurationMs);
  const setVitalsSettleWindowMs = useSessionStore(
    (state) => state.setVitalsSettleWindowMs
  );
  const activeScanRun = useScanStore((state) => state.activeRun);
  const metricsFocusPageId = useScanStore((state) => state.metricsFocusPageId);

  const [view, setView] = useState<'performance' | 'explore' | 'compare' | 'activity'>('performance');
  const userPickedSourceRef = useRef(false);
  const [source, setSource] = useState<MetricsSource>('recording');
  const [selectedRecord, setSelectedRecord] = useState<VitalsDetailRecord | null>(
    null
  );
  const [deepHistoryLimit, setDeepHistoryLimit] = useState(INITIAL_DEEP_HISTORY_LIMIT);
  const [deepScanRuns, setDeepScanRuns] = useState<ScanRun[]>([]);
  const [totalDeepRuns, setTotalDeepRuns] = useState(0);
  const [exportStatus, setExportStatus] = useState<string>('');

  useEffect(() => {
    let active = true;
    void listScanRunsPage('deep', deepHistoryLimit)
      .then(({ runs, total }) => {
        if (!active) return;
        setDeepScanRuns(runs);
        setTotalDeepRuns(total);
        const hasDeepRuns =
          runs.length > 0 || activeScanRun?.mode === 'deep';
        if (!hasDeepRuns) {
          userPickedSourceRef.current = false;
          setSource('recording');
          setSelectedRecord(null);
        } else if (!session && !userPickedSourceRef.current) {
          setSource('deep-scan');
          setView((current) => (current === 'activity' ? 'performance' : current));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeScanRun?.runId, activeScanRun?.status, activeScanRun?.mode, session, deepHistoryLimit]);

  const handleClearDeepScans = async () => {
    await confirmAndDelete(
      {
        title: 'Delete all Deep Scan history?',
        description: 'Saved scans, reports and Deep Scan measurements are removed.',
        details: [`${totalDeepRuns} saved Deep Scan ${totalDeepRuns === 1 ? 'run' : 'runs'}`],
        confirmLabel: 'Delete scans',
      },
      async () => {
        userPickedSourceRef.current = false;
        await useScanStore.getState().clearAllScans();
        setDeepScanRuns([]);
        setTotalDeepRuns(0);
        setDeepHistoryLimit(INITIAL_DEEP_HISTORY_LIMIT);
        setSelectedRecord(null);
        setSource('recording');
        setExportStatus('');
      },
      'Deep Scan history deleted'
    );
  };

  const effectiveDeepRuns = useMemo(() => {
    if (
      activeScanRun?.mode === 'deep' &&
      !deepScanRuns.some((r) => r.runId === activeScanRun.runId)
    ) {
      return [activeScanRun, ...deepScanRuns];
    }
    return deepScanRuns;
  }, [activeScanRun, deepScanRuns]);

  const currentStepVitals =
    stepVitals.length > 0 ? stepVitals : (session?.stepVitals ?? []);
  const recordingSummary = useMemo(
    () => summarizeStepVitals(currentStepVitals),
    [currentStepVitals]
  );

  const activeDeepRun = effectiveDeepRuns[0] ?? null;
  const currentPageVitals = useMemo(
    () => (activeDeepRun ? extractScanPageVitals(activeDeepRun) : []),
    [activeDeepRun]
  );

  useEffect(() => {
    if (!metricsFocusPageId || effectiveDeepRuns.length === 0) return;
    userPickedSourceRef.current = true;
    setSource('deep-scan');
          setView((current) => (current === 'activity' ? 'performance' : current));
    const targetRec =
      currentPageVitals.find((rec) => rec.pageId === metricsFocusPageId) ??
      currentPageVitals[0] ??
      null;
    if (targetRec) {
      setView('explore');
      setSelectedRecord(targetRec);
    }
    useScanStore.getState().setMetricsFocusPageId(null);
  }, [metricsFocusPageId, effectiveDeepRuns.length, currentPageVitals]);
  const deepSummary = useMemo(
    () => summarizePageVitals(currentPageVitals),
    [currentPageVitals]
  );

  const recordingCompareRuns: ComparableRunOption[] = useMemo(() => {
    const items: ComparableRunOption[] = [];
    if (session) {
      items.push({
        id: session.id,
        label: `Current · ${session.targetLabel} (${new Date(session.startedAt).toLocaleTimeString()})`,
        timestamp: session.startedAt,
        kind: 'recording',
        steps: currentStepVitals,
      });
    }
    for (const hist of runHistory) {
      if (hist.id === session?.id) continue;
      items.push({
        id: hist.id,
        label: `${hist.targetLabel} · ${new Date(hist.startedAt).toLocaleTimeString()}`,
        timestamp: hist.startedAt,
        kind: 'recording',
        steps: hist.stepVitals,
      });
    }
    return items;
  }, [session, currentStepVitals, runHistory]);

  const deepCompareRuns: ComparableRunOption[] = useMemo(
    () =>
      effectiveDeepRuns.map((run) => ({
        id: run.runId,
        label: `${run.sanitizedTarget} · ${new Date(run.startedAt).toLocaleTimeString()}`,
        timestamp: run.startedAt,
        kind: 'deep-scan',
        pages: extractScanPageVitals(run),
      })),
    [effectiveDeepRuns]
  );

  const handleExportVitals = async (format: 'json' | 'csv') => {
    setExportStatus('');
    if (source === 'recording' && session) {
      const filename = `bhramastra-vitals-${session.id.slice(0, 8)}.${format}`;
      let rawEvents: import('./webVitalsTypes').VitalsEvent[] = [];
      if (format === 'json') {
        const rows = await db.vitalsEvents
          .where('sessionId')
          .equals(session.id)
          .sortBy('timestamp');
        rawEvents = rows.map((r) => r.event);
      }
      const content =
        format === 'json'
          ? buildRecordingVitalsJson({
              runId: session.id,
              label: `${session.targetLabel} (${session.origin})`,
              steps: currentStepVitals,
              rawEvents,
            })
          : buildVitalsCsv(currentStepVitals);
      await downloadFile(
        filename,
        content,
        format === 'json' ? 'application/json' : 'text/csv;charset=utf-8'
      );
      setExportStatus(`Exported ${filename}`);
      return;
    }

    if (source === 'deep-scan' && activeDeepRun) {
      const filename = `bhramastra-scan-vitals-${activeDeepRun.runId.slice(0, 8)}.${format}`;
      const content =
        format === 'json'
          ? buildDeepScanVitalsJson({
              runId: activeDeepRun.runId,
              label: activeDeepRun.sanitizedTarget,
              pages: currentPageVitals,
            })
          : buildVitalsCsv(currentPageVitals);
      await downloadFile(
        filename,
        content,
        format === 'json' ? 'application/json' : 'text/csv;charset=utf-8'
      );
      setExportStatus(`Exported ${filename}`);
    }
  };

  if (source === 'recording' && !session) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
              Metrics
            </h1>
            <p className="mt-0.5 text-[12.5px] text-muted">
              Coverage, pass rate, and Core Web Vitals telemetry.
            </p>
          </div>
          {effectiveDeepRuns.length > 0 && (
            <div className="flex rounded-[var(--radius-btn)] border border-line bg-bg p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  userPickedSourceRef.current = true;
                  setSource('recording');
                }}
                className="rounded-[calc(var(--radius-btn)-2px)] bg-accent px-2 py-1 font-semibold text-accent-ink"
              >
                Recording
              </button>
              <button
                type="button"
                data-testid="metrics-source-deepscan"
                onClick={() => {
                  userPickedSourceRef.current = true;
                  setSource('deep-scan');
          setView((current) => (current === 'activity' ? 'performance' : current));
                }}
                className="px-2 py-1 font-medium text-muted hover:text-text"
              >
                Deep Scan
              </button>
            </div>
          )}
        </div>

        <div
          data-testid="metrics-empty"
          className="theme-surface flex flex-col items-center gap-2 rounded-[var(--radius-card)] border border-line bg-card px-4 py-8 text-center"
        >
          <BarChart3 size={22} className="text-muted" aria-hidden="true" />
          <p className="m-0 text-[14px] font-semibold text-text">
            No session metrics yet
          </p>
          <p className="m-0 text-[12.5px] text-muted">
            Record a session to see coverage, pass rate, and Core Web Vitals here.
          </p>
          <button
            type="button"
            onClick={() => useSessionStore.getState().setActiveTab('overview')}
            className="btn-primary mt-2 inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-btn)] px-4 text-[13px] font-semibold"
          >
            Go to Record
          </button>
        </div>

      </div>
    );
  }

  const settleMs =
    session?.vitalsConfig?.settleWindowMs ?? DEFAULT_VITALS_CONFIG.settleWindowMs;
  const metrics = session
    ? computeSessionMetrics(session, actions, checkpoints, activeDurationMs)
    : null;
  const gapSublabel =
    !session || session.gaps.length === 0
      ? 'No gaps recorded'
      : `${session.gaps.length} ${session.gaps.length === 1 ? 'gap' : 'gaps'} recorded`;

  const activeRecords =
    source === 'recording' ? currentStepVitals : currentPageVitals;
  const activeSummary =
    source === 'recording' ? recordingSummary : deepSummary;
  const activeCompareRuns =
    source === 'recording' ? recordingCompareRuns : deepCompareRuns;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
            Metrics
          </h1>
          <p className="mt-0.5 text-[12.5px] text-muted">
            {source === 'recording' && session
              ? `${session.targetLabel} · ${session.origin}`
              : activeDeepRun
                ? `Deep Scan · ${activeDeepRun.sanitizedTarget}`
                : 'Performance telemetry'}
          </p>
        </div>

        {effectiveDeepRuns.length > 0 && (
          <div className="flex rounded-[var(--radius-btn)] border border-line bg-bg p-0.5 text-[11px]">
            <button
              type="button"
              data-testid="metrics-source-recording"
              aria-pressed={source === 'recording'}
              onClick={() => {
                userPickedSourceRef.current = true;
                setSource('recording');
                setSelectedRecord(null);
              }}
              className={`rounded-[calc(var(--radius-btn)-2px)] px-2 py-1 font-semibold ${
                source === 'recording'
                  ? 'bg-accent text-accent-ink'
                  : 'text-muted hover:text-text'
              }`}
            >
              Recording
            </button>
            <button
              type="button"
              data-testid="metrics-source-deepscan"
              aria-pressed={source === 'deep-scan'}
              onClick={() => {
                userPickedSourceRef.current = true;
                setSource('deep-scan');
          setView((current) => (current === 'activity' ? 'performance' : current));
                setSelectedRecord(null);
              }}
              className={`rounded-[calc(var(--radius-btn)-2px)] px-2 py-1 font-semibold ${
                source === 'deep-scan'
                  ? 'bg-accent text-accent-ink'
                  : 'text-muted hover:text-text'
              }`}
            >
              Deep Scan
            </button>
          </div>
        )}
      </div>

      {source === 'deep-scan' && activeDeepRun && currentPageVitals.length === 0 && (
        <div
          data-testid="deepscan-vitals-notice"
          className="rounded-[var(--radius-btn)] border border-warning/40 bg-warning/10 px-3 py-2 text-[11.5px] text-text"
        >
          No Web Vitals were attached to this Deep Scan run ({activeDeepRun.pages.length} pages recorded). Restart the companion server (<code>pnpm run scan:companion</code>) and run a fresh Deep Scan—pages blocked/restricted before render will not emit vitals.
        </div>
      )}

      <div
        role="group"
        aria-label="Metrics view"
        className="surface flex gap-1 p-1"
      >
        {([
          { id: 'performance', label: 'Health', icon: Activity },
          { id: 'explore', label: 'Details', icon: ListFilter },
          { id: 'compare', label: 'Compare', icon: GitCompareArrows },
          ...(source === 'recording' ? [{ id: 'activity', label: 'Activity', icon: BarChart3 }] : []),
        ] as const).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            onClick={() => setView(id as typeof view)}
            data-testid={`metrics-view-${id}`}
            className={`btn-ghost flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-btn)] px-1 text-[11.5px] font-semibold leading-tight ${
              view === id ? 'bg-accent text-accent-ink shadow-glow' : 'text-muted hover:bg-bg hover:text-text'
            }`}
          >
            <Icon size={15} aria-hidden="true" className="shrink-0" />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        ))}
      </div>

      {view === 'performance' && (
        <div
          data-testid="metrics-verdict"
          className={`animate-fade-up flex items-start gap-3 rounded-[var(--radius-card)] border p-3.5 ${
            activeSummary.overallRating === 'good'
              ? 'border-success/40 bg-success/10'
              : activeSummary.overallRating
                ? 'border-warning/40 bg-warning/10'
                : 'border-line bg-card'
          }`}
        >
          <Activity size={20} className="mt-0.5 shrink-0 text-accent-text" aria-hidden="true" />
          <div className="min-w-0">
            <p className="m-0 text-[14px] font-bold text-text">
              {activeSummary.overallRating === 'good'
                ? 'Looking good'
                : activeSummary.overallRating
                  ? 'Room to improve'
                  : 'Waiting for measurements'}
            </p>
            <p className="m-0 mt-0.5 text-[12px] text-muted">
              Based on {activeRecords.length} {source === 'recording' ? 'steps' : 'pages'} across {activeCompareRuns.length} {activeCompareRuns.length === 1 ? 'run' : 'runs'}. Green is good, amber needs attention.
            </p>
          </div>
        </div>
      )}

      {view === 'performance' && <>
      <WebVitalsCards summary={activeSummary} />

      <ClientPerfPanel
        records={activeRecords}
        selectedPerf={selectedRecord?.clientPerf}
      />

      </>}

      {view === 'explore' && <>
      <VitalsTable
        records={activeRecords}
        selectedKey={selectedRecord ? getVitalsRecordKey(selectedRecord) : null}
        onSelect={(rec) =>
          setSelectedRecord((prev) =>
            prev && getVitalsRecordKey(prev) === getVitalsRecordKey(rec) ? null : rec
          )
        }
      />

      <StepVitalsDrawer
        record={selectedRecord}
        onClose={() => setSelectedRecord(null)}
      />

      </>}

      {view === 'compare' && <>
      <VitalsCompareSection
        key={source}
        runs={activeCompareRuns}
        defaultCurrentId={activeCompareRuns[0]?.id}
      />

      {source === 'deep-scan' && totalDeepRuns > deepScanRuns.length && (
        <div className="flex items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-3 py-2 text-[11px]">
          <span className="text-muted">
            Showing latest {deepScanRuns.length} of {totalDeepRuns} Deep Scan runs
          </span>
          <button
            type="button"
            data-testid="metrics-load-older-runs"
            onClick={() => setDeepHistoryLimit(totalDeepRuns)}
            className="font-semibold text-accent-text hover:underline"
          >
            Load older runs ({totalDeepRuns - deepScanRuns.length} more)
          </button>
        </div>
      )}

      </>}

      {source === 'deep-scan' && totalDeepRuns >= MAX_SCAN_RUNS_PER_MODE && (
        <p
          data-testid="metrics-retention-notice"
          className="m-0 rounded-[var(--radius-btn)] border border-line bg-card px-3 py-2 text-[11px] text-muted"
        >
          History keeps the latest {MAX_SCAN_RUNS_PER_MODE} Deep Scan runs. Older runs rotate automatically—export JSON/CSV above or Scan Reports from the Export tab to archive.
        </p>
      )}

      {view === 'activity' && source === 'recording' && session && metrics && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <StatTile
              label="Coverage"
              value={`${metrics.coveragePct}%`}
              sublabel={gapSublabel}
              testId="metric-coverage"
            />
            <StatTile
              label="Pass rate"
              value={metrics.passRateLabel}
              sublabel={metrics.passRateSublabel}
              testId="metric-pass-rate"
            />
            <StatTile
              label="Actions / min"
              value={metrics.actionsPerMin}
              sublabel={session.status === 'recording' ? 'Live pace' : 'Session avg'}
              testId="metric-actions-per-min"
            />
            <StatTile
              label="Duration"
              value={formatDurationMmSs(activeDurationMs)}
              sublabel={session.collector}
              mono
              testId="metric-duration"
            />
          </div>

          <ActivityChart
            buckets={metrics.buckets}
            activeDurationMs={activeDurationMs}
          />

          <BreakdownTable
            clicks={metrics.clicks}
            inputs={metrics.inputs}
            navigations={metrics.navigations}
            checkpointsCount={metrics.checkpointsCount}
          />
        </>
      )}


      <section aria-labelledby="metrics-data-heading" className="flex flex-col gap-2">
        <h2 id="metrics-data-heading" className="m-0 text-[12px] font-semibold uppercase tracking-wider text-muted">
          Settings &amp; download
        </h2>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-3 py-2">
        {source === 'recording' ? (
          <div className="flex min-w-0 items-center gap-2">
            <label htmlFor="vitals-settle-select" className="text-[11.5px] text-muted">
              Wait after each action
            </label>
            <div className="w-[96px]">
              <ThemedSelect
                id="vitals-settle-select"
                testId="vitals-settle-select"
                compact
                value={String(settleMs)}
                onChange={(v) => void setVitalsSettleWindowMs(Number(v))}
                options={[300, 500, 800, 1000].map((ms) => ({ value: String(ms), label: `${ms} ms` }))}
              />
            </div>
          </div>
        ) : (
          <span className="text-[11.5px] text-muted">Per-page hard navigation vitals</span>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="export-vitals-json"
            disabled={activeRecords.length === 0}
            title={activeRecords.length === 0 ? 'Nothing to export yet' : undefined}
            onClick={() => void handleExportVitals('json')}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-1 text-[11.5px] font-medium text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download size={12} aria-hidden="true" />
            JSON
          </button>
          <button
            type="button"
            data-testid="export-vitals-csv"
            disabled={activeRecords.length === 0}
            title={activeRecords.length === 0 ? 'Nothing to export yet' : undefined}
            onClick={() => void handleExportVitals('csv')}
            className="inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-1 text-[11.5px] font-medium text-text hover:border-accent disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download size={12} aria-hidden="true" />
            CSV
          </button>
          {source === 'recording' && runHistory.length > 0 && (
            <button
              type="button"
              data-testid="metrics-clear-history-btn"
              onClick={() => void confirmAndDelete({
                title: 'Delete recording history?',
                description: 'Past recordings used for the Compare view are removed. Your current session stays.',
                details: [`${runHistory.length} saved ${runHistory.length === 1 ? 'recording' : 'recordings'}`],
                confirmLabel: 'Delete history',
              }, () => useSessionStore.getState().clearRunHistory(), 'Recording history deleted')}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-1 text-[11.5px] font-medium text-muted hover:border-danger/50 hover:text-danger"
            >
              <Trash2 size={12} aria-hidden="true" />
              Clear history
            </button>
          )}
          {source === 'deep-scan' && effectiveDeepRuns.length > 0 && (
            <button
              type="button"
              data-testid="metrics-clear-scans-btn"
              onClick={() => void handleClearDeepScans()}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 py-1 text-[11.5px] font-medium text-muted hover:border-danger/50 hover:text-danger"
            >
              <Trash2 size={12} aria-hidden="true" />
              Clear all
            </button>
          )}
        </div>
      </div>

      {exportStatus && (
        <p role="status" data-testid="vitals-export-status" className="m-0 text-[11px] text-success">
          {exportStatus}
        </p>
      )}

      </section>
    </div>
  );
}
