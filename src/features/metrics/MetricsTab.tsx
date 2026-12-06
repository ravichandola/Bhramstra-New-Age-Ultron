import { BarChart3, Download, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ScanRun } from '../../scan/contracts';
import { downloadFile } from '../../services/exportService';
import { db } from '../../storage/db';
import { listScanRuns } from '../../storage/scanStore';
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

  const userPickedSourceRef = useRef(false);
  const [source, setSource] = useState<MetricsSource>('recording');
  const [selectedRecord, setSelectedRecord] = useState<VitalsDetailRecord | null>(
    null
  );
  const [deepScanRuns, setDeepScanRuns] = useState<ScanRun[]>([]);
  const [exportStatus, setExportStatus] = useState<string>('');

  useEffect(() => {
    let active = true;
    void listScanRuns('deep')
      .then((runs) => {
        if (!active) return;
        setDeepScanRuns(runs);
        const hasDeepRuns =
          runs.length > 0 || activeScanRun?.mode === 'deep';
        if (!hasDeepRuns) {
          userPickedSourceRef.current = false;
          setSource('recording');
          setSelectedRecord(null);
        } else if (!session && !userPickedSourceRef.current) {
          setSource('deep-scan');
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeScanRun?.runId, activeScanRun?.status, activeScanRun?.mode, session]);

  const handleClearDeepScans = async () => {
    userPickedSourceRef.current = false;
    await useScanStore.getState().clearAllScans();
    setDeepScanRuns([]);
    setSelectedRecord(null);
    setSource('recording');
    setExportStatus('');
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
            Start a recording session to view coverage, pass rate, and Core Web Vitals.
          </p>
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
    session && session.gaps.length === 0
      ? 'No gaps recorded'
      : `${session?.gaps.length ?? 0} gap recorded`;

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
              onClick={() => {
                userPickedSourceRef.current = true;
                setSource('deep-scan');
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

      {/* Vitals toolbar: settle window & JSON/CSV export */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-btn)] border border-line bg-card px-3 py-2">
        {source === 'recording' ? (
          <label className="flex items-center gap-1.5 text-[11px] text-muted">
            Settle window
            <select
              data-testid="vitals-settle-select"
              value={settleMs}
              onChange={(e) => void setVitalsSettleWindowMs(Number(e.target.value))}
              className="rounded-[var(--radius-btn)] border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-text"
            >
              <option value={300}>300 ms</option>
              <option value={500}>500 ms</option>
              <option value={800}>800 ms</option>
              <option value={1000}>1000 ms</option>
            </select>
          </label>
        ) : (
          <span className="text-[11px] text-muted">Per-page hard navigation vitals</span>
        )}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="export-vitals-json"
            onClick={() => void handleExportVitals('json')}
            className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1 text-[11px] font-medium text-text hover:border-accent"
          >
            <Download size={12} aria-hidden="true" />
            JSON
          </button>
          <button
            type="button"
            data-testid="export-vitals-csv"
            onClick={() => void handleExportVitals('csv')}
            className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1 text-[11px] font-medium text-text hover:border-accent"
          >
            <Download size={12} aria-hidden="true" />
            CSV
          </button>
          {source === 'deep-scan' && effectiveDeepRuns.length > 0 && (
            <button
              type="button"
              data-testid="metrics-clear-scans-btn"
              onClick={() => void handleClearDeepScans()}
              className="inline-flex items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2 py-1 text-[11px] font-medium text-muted hover:border-danger/50 hover:text-danger"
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

      {source === 'deep-scan' && activeDeepRun && currentPageVitals.length === 0 && (
        <div
          data-testid="deepscan-vitals-notice"
          className="rounded-[var(--radius-btn)] border border-warning/40 bg-warning/10 px-3 py-2 text-[11.5px] text-text"
        >
          No Web Vitals were attached to this Deep Scan run ({activeDeepRun.pages.length} pages recorded). Restart the companion server (<code>pnpm run scan:companion</code>) and run a fresh Deep Scan—pages blocked/restricted before render will not emit vitals.
        </div>
      )}

      <WebVitalsCards summary={activeSummary} />

      <ClientPerfPanel
        records={activeRecords}
        selectedPerf={selectedRecord?.clientPerf}
      />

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

      <VitalsCompareSection
        key={source}
        runs={activeCompareRuns}
        defaultCurrentId={activeCompareRuns[0]?.id}
      />

      {source === 'recording' && session && metrics && (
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
    </div>
  );
}
