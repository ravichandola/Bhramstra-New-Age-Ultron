import { confirmAndDelete } from '../../shared/confirm';
import { Trash2 } from 'lucide-react';
import { useEffect } from 'react';
import { useAgentStore } from '../../store/useAgentStore';
import { AgentTesterPanel } from '../agent/AgentTesterPanel';
import { isTerminalScanStatus } from '../../scan/contracts';
import { useScanStore } from '../../store/useScanStore';
import { ScanConfigForm } from './ScanConfigForm';
import { ScanProgressCard } from './ScanProgressCard';
import { ScanReportView } from './ScanReportView';

export function ScanTab() {
  const view = useAgentStore((s) => s.view);
  const setView = useAgentStore((s) => s.setView);
  const mode = useScanStore((s) => s.mode);
  const domainProfileId = useScanStore((s) => s.domainProfileId);
  const targetProfileId = useScanStore((s) => s.targetProfileId);
  const quickPreset = useScanStore((s) => s.quickPreset);
  const checkFixtureControl = useScanStore((s) => s.checkFixtureControl);
  const deepTargetUrl = useScanStore((s) => s.deepTargetUrl);
  const deepMaxPages = useScanStore((s) => s.deepMaxPages);
  const diagnostics = useScanStore((s) => s.diagnostics);
  const setDiagnostic = useScanStore((s) => s.setDiagnostic);
  const resilienceEnabled = useScanStore((s) => s.resilienceEnabled);
  const setResilienceEnabled = useScanStore((s) => s.setResilienceEnabled);
  const throttlingEnabled = useScanStore((s) => s.throttlingEnabled);
  const setThrottlingEnabled = useScanStore((s) => s.setThrottlingEnabled);
  const offlineEnabled = useScanStore((s) => s.offlineEnabled);
  const setOfflineEnabled = useScanStore((s) => s.setOfflineEnabled);
  const activeTabInfo = useScanStore((s) => s.activeTabInfo);
  const companionHealth = useScanStore((s) => s.companionHealth);
  const companionSettings = useScanStore((s) => s.companionSettings);
  const activeRun = useScanStore((s) => s.activeRun);
  const report = useScanStore((s) => s.report);
  const isStarting = useScanStore((s) => s.isStarting);
  const isCancelling = useScanStore((s) => s.isCancelling);
  const error = useScanStore((s) => s.error);
  const liveAnnouncement = useScanStore((s) => s.liveAnnouncement);

  const hydrate = useScanStore((s) => s.hydrate);
  const refreshActiveTab = useScanStore((s) => s.refreshActiveTab);
  const syncDeepUrlToActiveTab = useScanStore((s) => s.syncDeepUrlToActiveTab);
  const saveCompanionSettings = useScanStore((s) => s.saveCompanionSettings);
  const setMode = useScanStore((s) => s.setMode);
  const setDomainProfileId = useScanStore((s) => s.setDomainProfileId);
  const setTargetProfileId = useScanStore((s) => s.setTargetProfileId);
  const setQuickPreset = useScanStore((s) => s.setQuickPreset);
  const setCheckFixtureControl = useScanStore((s) => s.setCheckFixtureControl);
  const setDeepTargetUrl = useScanStore((s) => s.setDeepTargetUrl);
  const setDeepMaxPages = useScanStore((s) => s.setDeepMaxPages);
  const startScan = useScanStore((s) => s.startScan);
  const cancelScan = useScanStore((s) => s.cancelScan);
  const clearAllScans = useScanStore((s) => s.clearAllScans);
  const cleanupPolling = useScanStore((s) => s.cleanupPolling);

  useEffect(() => {
    void hydrate();
    return () => cleanupPolling();
  }, [hydrate, cleanupPolling]);

  const isRunning = Boolean(
    activeRun && !isTerminalScanStatus(activeRun.status)
  );

  return (
    <div className="flex flex-col gap-4" data-testid="scan-tab-view">
      <div role="group" aria-label="Scan mode" className="grid grid-cols-2 gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
        {([['audit', 'Audit', 'scan-view-audit'], ['ai', 'AI Tester', 'scan-view-ai']] as const).map(([id, text, testId]) => (
          <button key={id} type="button" data-testid={testId} aria-pressed={view === id} onClick={() => setView(id)}
            className={`min-h-[34px] rounded-[calc(var(--radius-btn)-2px)] text-[12.5px] font-semibold ${view === id ? 'bg-accent/15 text-text' : 'text-muted hover:text-text'}`}>
            {text}
          </button>
        ))}
      </div>

      {view === 'ai' ? <AgentTesterPanel /> : (<>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
            Scan your app
          </h1>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Pick a page or a whole site, press scan, and get a clear list of problems.
          </p>
        </div>
        <button
          type="button"
          data-testid="scan-clear-all-btn"
          disabled={isStarting || isRunning}
          onClick={() => void confirmAndDelete({
            title: 'Delete all scans?',
            description: 'Every saved scan, report and Deep Scan measurement is removed.',
            details: ['Scan reports shown here', 'Deep Scan history used in Metrics'],
            confirmLabel: 'Delete scans',
          }, clearAllScans, 'All scans deleted')}
          title="Clear all saved scans and Deep Scan metrics history"
          className="theme-surface inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-[var(--radius-btn)] border border-line bg-bg px-2.5 text-[11.5px] font-semibold text-muted hover:border-danger/50 hover:text-danger disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Trash2 size={13} aria-hidden="true" />
          Clear all
        </button>
      </div>

      {/* Centralized polite live region for meaningful scan progress announcements */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="scan-live-region"
        className="sr-only"
      >
        {liveAnnouncement}
      </div>

      {error && (
        <div
          role="alert"
          data-testid="scan-error-banner"
          className="rounded-[var(--radius-btn)] border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-[12.5px] text-danger"
        >
          {error}
        </div>
      )}

      <ScanConfigForm
        mode={mode}
        domainProfileId={domainProfileId}
        targetProfileId={targetProfileId}
        quickPreset={quickPreset}
        checkFixtureControl={checkFixtureControl}
        deepTargetUrl={deepTargetUrl}
        deepMaxPages={deepMaxPages}
        diagnostics={diagnostics}
        resilienceEnabled={resilienceEnabled}
        throttlingEnabled={throttlingEnabled}
        offlineEnabled={offlineEnabled}
        activeTabInfo={activeTabInfo}
        companionHealth={companionHealth}
        companionSettings={companionSettings}
        disabled={isStarting || isRunning}
        onModeChange={setMode}
        onDomainChange={setDomainProfileId}
        onTargetChange={setTargetProfileId}
        onQuickPresetChange={setQuickPreset}
        onCheckFixtureControlChange={setCheckFixtureControl}
        onDeepTargetUrlChange={setDeepTargetUrl}
        onDeepMaxPagesChange={setDeepMaxPages}
        onDiagnosticChange={setDiagnostic}
        onResilienceChange={setResilienceEnabled}
        onThrottlingChange={setThrottlingEnabled}
        onOfflineChange={setOfflineEnabled}
        onRefreshActiveTab={refreshActiveTab}
        onSyncDeepUrlToActiveTab={syncDeepUrlToActiveTab}
        onSaveCompanionSettings={saveCompanionSettings}
        onStartScan={() => void startScan()}
      />

      {activeRun && (
        <ScanProgressCard
          run={activeRun}
          isCancelling={isCancelling}
          onCancel={() => void cancelScan()}
        />
      )}

      {report && <ScanReportView report={report} />}
      </>)}
    </div>
  );
}
