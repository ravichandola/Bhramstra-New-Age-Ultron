import { parseApiOrigins, parseExtraPaths } from '../scan/deepAccess';
import { create } from 'zustand';
import {
  DEFAULT_COMPANION_URL,
  isTerminalScanStatus,
  type ActiveTabInfo,
  type CompanionHealth,
  type CompanionSettings,
  type DeepPageBudget,
  type ScanDiagnostics,
  DEFAULT_SCAN_DIAGNOSTICS,
  FAULT_KINDS,
  THROTTLE_PROFILE_IDS,
  type DomainProfileId,
  type QuickPreset,
  type ScanMode,
  type ScanReport,
  type ScanRequest,
  type ScanRun,
} from '../scan/contracts';
import {
  findQuickEligibleFixtureRule,
  getTargetProfile,
  isApprovedOrigin,
  matchTargetProfileForUrl,
} from '../scan/profiles';
import { buildScanReport } from '../scan/report';
import { getDefaultScanService, type ScanService } from '../services/scanService';

let activeScanService: ScanService = getDefaultScanService();
let pollTimer: ReturnType<typeof setInterval> | null = null;

export function setScanService(service: ScanService): void {
  activeScanService = service;
}

export function resetScanServiceToDefault(): void {
  activeScanService = getDefaultScanService();
}

export async function loadLatestScanReport(): Promise<ScanReport | null> {
  const run = await activeScanService.getScan();
  return run ? buildScanReport(run) : null;
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function stopPollTimer(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

export interface ScanStoreState {
  mode: ScanMode;
  domainProfileId: DomainProfileId;
  targetProfileId: string;
  quickPreset: QuickPreset;
  checkFixtureControl: boolean;
  deepTargetUrl: string;
  deepMaxPages: DeepPageBudget;
  diagnostics: ScanDiagnostics;
  /** Opt-in failure simulation; off until the tester turns it on. */
  resilienceEnabled: boolean;
  /** Opt-in slow-network test; off until the tester turns it on. */
  throttlingEnabled: boolean;
  /** Opt-in connection-loss test; off until the tester turns it on. */
  offlineEnabled: boolean;
  activeTabInfo: ActiveTabInfo | null;
  companionHealth: CompanionHealth | null;
  companionSettings: CompanionSettings;
  activeRun: ScanRun | null;
  report: ScanReport | null;
  hydrated: boolean;
  isStarting: boolean;
  isCancelling: boolean;
  error: string | null;
  liveAnnouncement: string;
  metricsFocusPageId: string | null;

  hydrate: () => Promise<void>;
  refreshActiveTab: () => Promise<void>;
  syncDeepUrlToActiveTab: () => Promise<void>;
  checkCompanionHealth: () => Promise<void>;
  saveCompanionSettings: (settings: CompanionSettings) => Promise<void>;
  setMode: (mode: ScanMode) => void;
  setDomainProfileId: (domainId: DomainProfileId) => void;
  setTargetProfileId: (targetId: string) => void;
  setQuickPreset: (preset: QuickPreset) => void;
  setCheckFixtureControl: (enabled: boolean) => void;
  setDeepTargetUrl: (url: string) => void;
  setDeepMaxPages: (pages: DeepPageBudget) => void;
  setDiagnostic: (key: keyof ScanDiagnostics, enabled: boolean) => void;
  setResilienceEnabled: (enabled: boolean) => void;
  setThrottlingEnabled: (enabled: boolean) => void;
  setOfflineEnabled: (enabled: boolean) => void;
  deepUseSavedLogin: boolean;
  deepApiAddresses: string;
  deepExtraPages: string;
  setDeepAccess: (patch: Partial<DeepAccess>) => void;
  startScan: () => Promise<void>;
  cancelScan: () => Promise<void>;
  clearAllScans: () => Promise<void>;
  refreshRun: (runId?: string) => Promise<void>;
  clearError: () => void;
  setMetricsFocusPageId: (pageId: string | null) => void;
  cleanupPolling: () => void;
}

type DeepAccess = Pick<ScanStoreState, 'deepUseSavedLogin' | 'deepApiAddresses' | 'deepExtraPages'>;
const DEEP_ACCESS_KEY = 'bh.deepScanAccess';

function loadDeepAccess(): DeepAccess {
  const empty = { deepUseSavedLogin: true, deepApiAddresses: '', deepExtraPages: '' };
  try {
    return { ...empty, ...(JSON.parse(localStorage.getItem(DEEP_ACCESS_KEY) ?? '{}') as Partial<DeepAccess>) };
  } catch {
    return empty;
  }
}

function startPollingRun(
  runId: string,
  refreshRun: (id?: string) => Promise<void>
): void {
  stopPollTimer();
  pollTimer = setInterval(() => {
    void refreshRun(runId);
  }, 600);
}

function hasReportMeaningfullyChanged(prev: ScanRun | null, next: ScanRun): boolean {
  if (!prev || prev.runId !== next.runId) return true;
  if (isTerminalScanStatus(next.status) || next.status !== prev.status) return true;
  if (
    next.pages.length !== prev.pages.length ||
    next.coverageEvents.length !== prev.coverageEvents.length
  ) {
    return true;
  }
  return next.pages.some((page, idx) => {
    const oldPage = prev.pages[idx];
    if (!oldPage) return true;
    return (
      oldPage.inspectionScope !== page.inspectionScope ||
      oldPage.outcomes.length !== page.outcomes.length ||
      oldPage.coverageEvents.length !== page.coverageEvents.length ||
      Boolean(oldPage.vitals) !== Boolean(page.vitals)
    );
  });
}

function buildAnnouncement(prev: ScanRun | null, next: ScanRun): string {
  if (!prev || prev.runId !== next.runId) {
    return `Started ${next.mode} scan for ${next.sanitizedTarget}`;
  }
  if (prev.status !== next.status && isTerminalScanStatus(next.status)) {
    return `Scan ${next.status}: ${next.progress.attemptedPages} of ${next.progress.maxPages} pages attempted.`;
  }
  if (prev.progress.attemptedPages !== next.progress.attemptedPages) {
    return `Attempted ${next.progress.attemptedPages} of ${next.progress.maxPages} pages. ${next.progress.currentCheck}`;
  }
  if (prev.progress.currentCheck !== next.progress.currentCheck) {
    return next.progress.currentCheck;
  }
  return '';
}

export const useScanStore = create<ScanStoreState>((set, get) => ({
  mode: 'quick',
  domainProfileId: 'generic',
  targetProfileId: '',
  quickPreset: 'current_page',
  checkFixtureControl: false,
  deepTargetUrl: '',
  deepMaxPages: 5,
  diagnostics: { ...DEFAULT_SCAN_DIAGNOSTICS },
  resilienceEnabled: false,
  throttlingEnabled: false,
  offlineEnabled: false,
  activeTabInfo: null,
  companionHealth: null,
  companionSettings: {
    baseUrl: DEFAULT_COMPANION_URL,
    pairingToken: '',
  },
  activeRun: null,
  report: null,
  hydrated: false,
  isStarting: false,
  isCancelling: false,
  error: null,
  liveAnnouncement: '',
  metricsFocusPageId: null,
  ...loadDeepAccess(),
  setDeepAccess: (patch) => {
    set(patch);
    const { deepUseSavedLogin, deepApiAddresses, deepExtraPages } = get();
    try {
      localStorage.setItem(DEEP_ACCESS_KEY, JSON.stringify({ deepUseSavedLogin, deepApiAddresses, deepExtraPages }));
    } catch {
      // Not remembered for next time; the scan still uses it.
    }
  },

  hydrate: async () => {
    try {
      const [tabInfo, latestRun] = await Promise.all([
        activeScanService.getActiveTabInfo(),
        activeScanService.getScan(),
      ]);

      const { domainProfileId, deepTargetUrl, targetProfileId } = get();
      const matchedTarget = tabInfo.url
        ? matchTargetProfileForUrl(tabInfo.url, domainProfileId)
        : null;

      const existingTarget = getTargetProfile(targetProfileId);
      const keepExistingTarget = Boolean(
        existingTarget &&
          tabInfo.origin &&
          isApprovedOrigin(tabInfo.origin, existingTarget)
      );
      const resolvedTargetId = keepExistingTarget
        ? targetProfileId
        : (matchedTarget?.id ?? '');
      const resolvedDeepUrl =
        deepTargetUrl || tabInfo.sanitizedUrl || tabInfo.url || '';

      set({
        activeTabInfo: tabInfo,
        targetProfileId: resolvedTargetId,
        deepTargetUrl: resolvedDeepUrl,
        activeRun: latestRun,
        report: latestRun ? buildScanReport(latestRun) : null,
        hydrated: true,
      });

      if (latestRun && !isTerminalScanStatus(latestRun.status)) {
        startPollingRun(latestRun.runId, get().refreshRun);
      } else {
        stopPollTimer();
      }
    } catch (err) {
      set({
        hydrated: true,
        error: err instanceof Error ? err.message : 'Unable to hydrate scan state.',
      });
    }
  },

  refreshActiveTab: async () => {
    try {
      const tabInfo = await activeScanService.getActiveTabInfo();
      const { domainProfileId, deepTargetUrl, targetProfileId, mode } = get();
      const matched = tabInfo.url
        ? matchTargetProfileForUrl(tabInfo.url, domainProfileId)
        : null;
      const existingTarget = getTargetProfile(targetProfileId);
      const keepExisting = Boolean(
        existingTarget &&
          tabInfo.origin &&
          isApprovedOrigin(tabInfo.origin, existingTarget)
      );
      set({
        activeTabInfo: tabInfo,
        targetProfileId: keepExisting ? targetProfileId : (matched?.id ?? ''),
        deepTargetUrl:
          mode === 'quick'
            ? (tabInfo.sanitizedUrl || tabInfo.url || deepTargetUrl)
            : (deepTargetUrl || tabInfo.sanitizedUrl || tabInfo.url || ''),
        error: null,
      });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Unable to read active tab.',
      });
    }
  },

  syncDeepUrlToActiveTab: async () => {
    try {
      const tabInfo = await activeScanService.getActiveTabInfo();
      const { domainProfileId } = get();
      const matched = tabInfo.url
        ? matchTargetProfileForUrl(tabInfo.url, domainProfileId)
        : null;
      set((s) => ({
        activeTabInfo: tabInfo,
        deepTargetUrl: tabInfo.sanitizedUrl || tabInfo.url || s.deepTargetUrl,
        targetProfileId: matched?.id ?? '',
        error: null,
      }));
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Unable to read active tab.',
      });
    }
  },

  checkCompanionHealth: async () => {
    const health = await activeScanService.checkCompanionHealth();
    set((s) => ({
      companionHealth: health,
      companionSettings:
        health.baseUrl && health.baseUrl.startsWith('http')
          ? { ...s.companionSettings, baseUrl: health.baseUrl }
          : s.companionSettings,
    }));
  },

  saveCompanionSettings: async (settings) => {
    set({ companionSettings: settings, error: null });
    try {
      const health = await activeScanService.saveCompanionSettings(settings);
      set({ companionHealth: health });
    } catch (err) {
      set({
        error:
          err instanceof Error ? err.message : 'Failed to update companion settings.',
      });
    }
  },

  setMode: (mode) => {
    set({ mode, error: null });
    if (mode === 'deep') {
      void get().checkCompanionHealth();
    }
  },

  setDomainProfileId: (domainProfileId) => {
    const { activeTabInfo, deepTargetUrl } = get();
    const refUrl = deepTargetUrl || activeTabInfo?.url || '';
    const matched = refUrl ? matchTargetProfileForUrl(refUrl, domainProfileId) : null;
    set({
      domainProfileId,
      targetProfileId: matched?.id ?? '',
      checkFixtureControl: false,
      error: null,
    });
  },

  setTargetProfileId: (targetProfileId) =>
    set({ targetProfileId, checkFixtureControl: false, error: null }),

  setQuickPreset: (quickPreset) => set({ quickPreset, error: null }),

  setCheckFixtureControl: (checkFixtureControl) =>
    set({ checkFixtureControl, error: null }),

  setDeepTargetUrl: (deepTargetUrl) => set({ deepTargetUrl, error: null }),

  setDeepMaxPages: (deepMaxPages) => set({ deepMaxPages, error: null }),
  setResilienceEnabled: (resilienceEnabled) => set({ resilienceEnabled, error: null }),
  setThrottlingEnabled: (throttlingEnabled) => set({ throttlingEnabled, error: null }),
  setOfflineEnabled: (offlineEnabled) => set({ offlineEnabled, error: null }),
  setDiagnostic: (key, enabled) =>
    set((state) => ({ diagnostics: { ...state.diagnostics, [key]: enabled }, error: null })),

  startScan: async () => {
    const state = get();
    if (state.isStarting) return;

    set({ isStarting: true, error: null });
    try {
      const tabInfo =
        state.mode === 'quick'
          ? await activeScanService.getActiveTabInfo()
          : state.activeTabInfo;

      if (state.mode === 'quick') {
        set({ activeTabInfo: tabInfo });
        if (!tabInfo?.supported || !tabInfo.url) {
          throw new Error(
            tabInfo?.reason ??
              'Active tab URL is not supported. Open an http or https webpage tab.'
          );
        }
      }

      const targetUrl =
        state.mode === 'quick'
          ? tabInfo!.url!
          : state.deepTargetUrl.trim();

      const explicitTarget = getTargetProfile(state.targetProfileId);
      const canFixtureCheck =
        state.mode === 'quick' &&
        state.checkFixtureControl &&
        Boolean(
          explicitTarget &&
            tabInfo?.pathname &&
            findQuickEligibleFixtureRule(tabInfo.pathname, explicitTarget)
        );

      const request: ScanRequest = {
        requestId: createRequestId(),
        mode: state.mode,
        targetUrl,
        domainProfileId: state.domainProfileId,
        targetProfileId: state.targetProfileId || undefined,
        quickPreset: state.mode === 'quick' ? state.quickPreset : undefined,
        maxLinkProbes:
          state.mode === 'quick' && state.quickPreset === 'page_plus_links'
            ? 4
            : 0,
        checkFixtureControl: canFixtureCheck,
        maxPages: state.mode === 'deep' ? state.deepMaxPages : 1,
        maxDepth: state.mode === 'deep' ? 3 : 0,
        checkInteractions: state.mode === 'deep' ? true : undefined,
        diagnostics: state.mode === 'deep' ? { ...state.diagnostics } : undefined,
        resilience:
          state.mode === 'deep' && state.resilienceEnabled ? { faults: [...FAULT_KINDS] } : undefined,
        throttling:
          state.mode === 'deep' && state.throttlingEnabled ? { profiles: [...THROTTLE_PROFILE_IDS] } : undefined,
        checkOffline: state.mode === 'deep' && state.offlineEnabled ? true : undefined,
        windowId: tabInfo?.windowId,
        ...(state.mode === 'deep'
          ? {
              useSavedLogin: state.deepUseSavedLogin,
              apiOrigins: parseApiOrigins(state.deepApiAddresses),
              extraPaths: parseExtraPaths(state.deepExtraPages, targetUrl),
            }
          : {}),
      };

      const { runId, run } = await activeScanService.startScan(request);
      const currentRun = run ?? (await activeScanService.getScan(runId));
      const announcement = currentRun
        ? buildAnnouncement(state.activeRun, currentRun)
        : `Started ${request.mode} scan.`;

      set({
        activeRun: currentRun,
        report: currentRun ? buildScanReport(currentRun) : null,
        isStarting: false,
        liveAnnouncement: announcement || state.liveAnnouncement,
        error: currentRun?.status === 'failed' ? currentRun.errorMessage ?? null : null,
      });

      if (currentRun && !isTerminalScanStatus(currentRun.status)) {
        startPollingRun(currentRun.runId, get().refreshRun);
      } else {
        stopPollTimer();
      }
    } catch (err) {
      stopPollTimer();
      set({
        isStarting: false,
        error: err instanceof Error ? err.message : 'Unable to start exploratory scan.',
      });
    }
  },

  cancelScan: async () => {
    const { activeRun, isCancelling } = get();
    if (!activeRun || isCancelling || isTerminalScanStatus(activeRun.status)) return;

    set({ isCancelling: true });
    try {
      const updated = await activeScanService.cancelScan(activeRun.runId);
      const current = get().activeRun;
      if (current?.runId !== activeRun.runId || isTerminalScanStatus(current.status)) return;
      const next = updated && updated.sequence > current.sequence ? updated : current;
      const terminal = isTerminalScanStatus(next.status);
      if (terminal) stopPollTimer();
      set({
        activeRun: next,
        report: buildScanReport(next),
        isCancelling: !terminal,
        liveAnnouncement: terminal ? buildAnnouncement(current, next) : 'Cancellation requested.',
      });
    } catch (err) {
      const current = get().activeRun;
      if (current?.runId !== activeRun.runId || isTerminalScanStatus(current.status)) return;
      set({
        isCancelling: false,
        error: err instanceof Error ? err.message : 'Failed to cancel scan.',
      });
    }
  },

  refreshRun: async (runId?: string) => {
    const prevBefore = get().activeRun;
    const targetId = runId ?? prevBefore?.runId;
    if (!targetId) return;
    if (prevBefore?.runId === targetId && isTerminalScanStatus(prevBefore.status)) {
      return;
    }

    try {
      let next: ScanRun | null = null;
      if (activeScanService.getScanIfUpdated) {
        const delta = await activeScanService.getScanIfUpdated(
          targetId,
          prevBefore?.runId === targetId ? prevBefore.sequence : undefined
        );
        if (delta.unchanged) return;
        next = delta.run;
      } else {
        next = await activeScanService.getScan(targetId);
      }

      const prev = get().activeRun;
      if (
        !next ||
        prev?.runId !== next.runId ||
        isTerminalScanStatus(prev.status) ||
        next.sequence <= prev.sequence
      ) {
        return;
      }

      const announcement = buildAnnouncement(prev, next);
      const terminal = isTerminalScanStatus(next.status);
      const shouldRebuildReport = hasReportMeaningfullyChanged(prev, next);
      set((s) => ({
        activeRun: next,
        report: shouldRebuildReport || !s.report ? buildScanReport(next) : s.report,
        isCancelling: !terminal && s.isCancelling,
        liveAnnouncement: announcement || s.liveAnnouncement,
        error:
          next.status === 'failed' || next.status === 'interrupted'
            ? next.errorMessage ?? s.error
            : s.error,
      }));

      if (terminal) {
        stopPollTimer();
      }
    } catch (err) {
      const current = get().activeRun;
      if (current?.runId !== targetId || isTerminalScanStatus(current.status)) return;
      set({
        error: err instanceof Error ? err.message : 'Lost connection while polling scan.',
      });
    }
  },

  clearAllScans: async () => {
    stopPollTimer();
    try {
      await activeScanService.clearAllScans();
      set({
        activeRun: null,
        report: null,
        isStarting: false,
        isCancelling: false,
        error: null,
        liveAnnouncement: 'Cleared all scans and scan metrics history.',
      });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : 'Failed to clear scans.',
      });
    }
  },

  clearError: () => set({ error: null }),
  setMetricsFocusPageId: (metricsFocusPageId) => set({ metricsFocusPageId }),

  cleanupPolling: () => {
    stopPollTimer();
    set({ isCancelling: false });
  },
}));
