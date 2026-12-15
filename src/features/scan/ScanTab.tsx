import { confirmAndDelete } from '../../shared/confirm';
import { Trash2 } from 'lucide-react';
import { useEffect, useCallback } from 'react';
import { useFeature } from '../../store/useFeatureStore';
import { useAgentStore } from '../../store/useAgentStore';
import { AgentTesterPanel } from '../agent/AgentTesterPanel';
import { isTerminalScanStatus } from '../../scan/contracts';
import { useScanStore } from '../../store/useScanStore';
import { ScanConfigForm } from './ScanConfigForm';
import { ScanProgressCard } from './ScanProgressCard';
import { ScanReportView } from './ScanReportView';

export function ScanTab() {
  const picked = useAgentStore((s) => s.view);
  const canAi = useFeature('aiTester');
  const view = canAi ? picked : 'audit';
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
  const liveAnnouncement = useScanStore((s) => s.liveAnnouncement);

  const hydrate = useScanStore((s) => s.hydrate);
  const refreshActiveTab = useScanStore((s) => s.refreshActiveTab);
  const syncDeepUrlToActiveTab = useScanStore((s) => s.syncDeepUrlToActiveTab);
  const saveCompanionSettings = useScanStore((s) => s.saveCompanionSettings);
  const checkCompanionHealth = useScanStore((s) => s.checkCompanionHealth);
  const checkCompanion = useCallback(() => void checkCompanionHealth().catch(() => {}), [checkCompanionHealth]);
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
      {canAi && <div role="group" aria-label="Scan mode" className="grid grid-cols-2 gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
        {([['audit', 'Audit', 'scan-view-audit'], ['ai', 'AI Tester', 'scan-view-ai']] as const).map(([id, text, testId]) => (
          <button key={id} type="button" data-testid={testId} aria-pressed={view === id} onClick={() => setView(id)}
            className={`min-h-[44px] rounded-[calc(var(--radius-btn)-2px)] text-[12.5px] font-semibold ${view === id ? 'bg-accent/15 text-text' : 'text-muted hover:text-text'}`}>
            {text}
          </button>
        ))}
      </div>}

      {view === 'ai' ? <AgentTesterPanel /> : (<>
      <div>
        <h1 className="m-0 text-[18px] font-bold tracking-tight text-text">
          Scan your app
        </h1>
        <p className="mt-0.5 text-[12.5px] text-muted">
          Pick a page or a whole site, press scan, and get a clear list of problems.
        </p>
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
        onCheckCompanion={checkCompanion}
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
        className="theme-surface inline-flex min-h-[44px] self-start items-center gap-2 rounded-[var(--radius-btn)] px-3 text-[12px] font-medium text-muted hover:bg-danger/10 hover:text-danger disabled:cursor-not-allowed disabled:opacity-45"
      >
        <Trash2 size={15} aria-hidden="true" /> Delete scan history
      </button>
      </>)}
    </div>
  );
}
