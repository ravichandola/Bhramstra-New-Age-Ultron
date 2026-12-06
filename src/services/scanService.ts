import {
  clampScanBudgets,
  DEFAULT_COMPANION_URL,
  isTerminalScanStatus,
  SCAN_SCHEMA_VERSION,
  type ActiveTabInfo,
  type CompanionHealth,
  type CompanionSettings,
  type ScanRequest,
  type ScanRun,
} from '../scan/contracts';
import type { ScanWorkerResponse } from '../scan/messages';
import { getDomainProfile, getTargetProfile, matchTargetProfileForUrl } from '../scan/profiles';
import { isSupportedHttpUrl, sanitizeScanDisplayUrl, sanitizeScanPath } from '../scan/redact';
import { clearScanDatabase } from '../storage/db';
import {
  claimScanRun,
  hydrateScanRunWithStaleCheck,
  updateScanRunMonotonic,
} from '../storage/scanStore';
import { isLiveChromeExtensionRuntime } from './liveSessionService';

export interface ScanDeltaResult {
  unchanged: boolean;
  run: ScanRun | null;
}

export interface ScanService {
  getActiveTabInfo(): Promise<ActiveTabInfo>;
  startScan(request: ScanRequest): Promise<{ runId: string; run: ScanRun | null }>;
  getScan(runId?: string): Promise<ScanRun | null>;
  getScanIfUpdated?(runId: string, sinceSequence?: number): Promise<ScanDeltaResult>;
  cancelScan(runId: string): Promise<ScanRun | null>;
  clearAllScans(): Promise<void>;
  checkCompanionHealth(): Promise<CompanionHealth>;
  saveCompanionSettings(settings: CompanionSettings): Promise<CompanionHealth>;
}

async function resolvePanelTargetWindowId(): Promise<number | undefined> {
  if (typeof chrome === 'undefined' || !chrome.windows?.getCurrent) {
    return undefined;
  }
  try {
    const currentTab = chrome.tabs?.getCurrent
      ? await chrome.tabs.getCurrent().catch(() => undefined)
      : undefined;
    const currentWin = await chrome.windows.getCurrent();

    // Real Chrome side panel (not a tab) -> bind to current browser window
    if (!currentTab) {
      return currentWin?.id;
    }

    // Extension popup window -> inspect the last focused normal browser window
    if (currentWin?.type === 'popup' && chrome.windows.getAll) {
      const normalWindows = await chrome.windows.getAll({
        windowTypes: ['normal'],
      });
      const focused =
        normalWindows.find((w) => w.focused) ?? normalWindows[normalWindows.length - 1];
      if (focused?.id !== undefined) {
        return focused.id;
      }
    }

    return currentWin?.id;
  } catch {
    return undefined;
  }
}

export class LiveScanService implements ScanService {
  async getActiveTabInfo(): Promise<ActiveTabInfo> {
    const windowId = await resolvePanelTargetWindowId();
    const res = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_SCAN_GET_ACTIVE_TAB',
      windowId,
    })) as ScanWorkerResponse | undefined;
    if (!res?.ok || !res.activeTab) {
      return {
        supported: false,
        reason: res?.error ?? 'Unable to inspect the active browser tab.',
      };
    }
    return res.activeTab;
  }

  async startScan(
    request: ScanRequest
  ): Promise<{ runId: string; run: ScanRun | null }> {
    const windowId = request.windowId ?? (await resolvePanelTargetWindowId());
    const res = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_SCAN_START',
      payload: {
        ...request,
        windowId,
      },
    })) as ScanWorkerResponse | undefined;

    if (!res?.ok || !res.runId) {
      throw new Error(res?.error ?? 'Unable to start exploratory scan.');
    }
    return {
      runId: res.runId,
      run: res.run ?? null,
    };
  }

  async getScan(runId?: string): Promise<ScanRun | null> {
    const windowId = await resolvePanelTargetWindowId();
    const res = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_SCAN_GET',
      runId,
      windowId,
    })) as ScanWorkerResponse | undefined;
    if (!res?.ok) {
      throw new Error(res?.error ?? 'Failed to retrieve scan status.');
    }
    return res.run ?? null;
  }

  async getScanIfUpdated(
    runId: string,
    sinceSequence?: number
  ): Promise<ScanDeltaResult> {
    const windowId = await resolvePanelTargetWindowId();
    const res = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_SCAN_GET',
      runId,
      windowId,
      sinceSequence,
    })) as ScanWorkerResponse | undefined;
    if (!res?.ok) {
      throw new Error(res?.error ?? 'Failed to retrieve scan status.');
    }
    if (res.unchanged) {
      return { unchanged: true, run: null };
    }
    return { unchanged: false, run: res.run ?? null };
  }

  async cancelScan(runId: string): Promise<ScanRun | null> {
    const res = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_SCAN_CANCEL',
      runId,
    })) as ScanWorkerResponse | undefined;
    if (!res?.ok) {
      throw new Error(res?.error ?? 'Failed to cancel scan.');
    }
    return res.run ?? null;
  }

  async clearAllScans(): Promise<void> {
    const res = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_SCAN_CLEAR_ALL',
    })) as ScanWorkerResponse | undefined;
    if (!res?.ok) {
      throw new Error(res?.error ?? 'Failed to clear scans.');
    }
  }

  async checkCompanionHealth(): Promise<CompanionHealth> {
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'BHRAMASTRA_SCAN_COMPANION_HEALTH',
      })) as ScanWorkerResponse | undefined;
      if (res?.ok && res.health) {
        return res.health;
      }
      return {
        ok: false,
        protocolVersion: 1,
        status: 'unavailable',
        error: res?.error ?? 'Companion unavailable.',
      };
    } catch {
      return {
        ok: false,
        protocolVersion: 1,
        status: 'unavailable',
        error: 'Companion check failed.',
      };
    }
  }

  async saveCompanionSettings(
    settings: CompanionSettings
  ): Promise<CompanionHealth> {
    const res = (await chrome.runtime.sendMessage({
      type: 'BHRAMASTRA_SCAN_SAVE_COMPANION_SETTINGS',
      settings,
    })) as ScanWorkerResponse | undefined;
    if (!res?.ok) {
      throw new Error(res?.error ?? 'Invalid companion settings.');
    }
    return (
      res.health ?? {
        ok: false,
        protocolVersion: 1,
        status: 'unavailable',
      }
    );
  }
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export class MockScanService implements ScanService {
  private companionSettings: CompanionSettings = {
    baseUrl: DEFAULT_COMPANION_URL,
    pairingToken: '',
  };

  async getActiveTabInfo(): Promise<ActiveTabInfo> {
    return {
      supported: true,
      tabId: 1,
      windowId: 1,
      url: 'http://127.0.0.1:4174/',
      sanitizedUrl: 'http://127.0.0.1:4174/',
      origin: 'http://127.0.0.1:4174',
      pathname: '/',
    };
  }

  async startScan(
    request: ScanRequest
  ): Promise<{ runId: string; run: ScanRun | null }> {
    const targetUrl = request.targetUrl || 'http://127.0.0.1:4174/';
    if (!isSupportedHttpUrl(targetUrl)) {
      throw new Error('Target URL must use http or https.');
    }
    const parsed = new URL(targetUrl);
    const budgets = clampScanBudgets(request);
    const domain = getDomainProfile(request.domainProfileId);
    const target =
      getTargetProfile(request.targetProfileId) ??
      matchTargetProfileForUrl(targetUrl, request.domainProfileId);
    const now = Date.now();
    const runId = createId();

    const initialRun: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId,
      requestId: request.requestId,
      windowId: request.windowId ?? 1,
      mode: request.mode,
      quickPreset: request.quickPreset,
      sanitizedTarget: sanitizeScanDisplayUrl(targetUrl),
      origin: parsed.origin,
      domainProfileId: domain.id,
      domainProfileVersion: domain.version,
      targetProfileId: target?.id,
      targetProfileVersion: target?.version,
      status: 'completed',
      sequence: 2,
      startedAt: now,
      updatedAt: now,
      deadlineAt: now + budgets.deadlineMs,
      finishedAt: now,
      progress: {
        attemptedPages: 1,
        maxPages: budgets.maxPages,
        probedLinks: 0,
        maxLinkProbes: budgets.maxLinkProbes,
        currentCheck: 'Scan complete',
      },
      pages: [
        {
          pageId: 'page-1',
          displayUrl: sanitizeScanDisplayUrl(targetUrl),
          depth: 0,
          responseStatus: null,
          inspectionScope: request.mode === 'quick' ? 'dom_snapshot' : 'rendered_page',
          durationMs: 12,
          startedAt: now,
          outcomes: [
            {
              id: 'page-1:image-loaded:0',
              ruleId: 'image-loaded',
              checkType: 'ImageLoaded',
              status: 'PASS',
              pageId: 'page-1',
              pageUrl: sanitizeScanDisplayUrl(targetUrl),
              target: sanitizeScanPath(parsed.pathname),
              evidence: { observed: 'Mock scan check passed' },
              occurrenceCount: 1,
            },
          ],
          coverageEvents: [],
        },
      ],
      coverageEvents: [],
    };

    const claimed = await claimScanRun(initialRun, now);
    return { runId: claimed.run.runId, run: claimed.run };
  }

  async getScan(runId?: string): Promise<ScanRun | null> {
    return hydrateScanRunWithStaleCheck(runId);
  }

  async getScanIfUpdated(
    runId: string,
    sinceSequence?: number
  ): Promise<ScanDeltaResult> {
    const run = await hydrateScanRunWithStaleCheck(runId);
    if (
      run &&
      sinceSequence !== undefined &&
      run.sequence <= sinceSequence &&
      !isTerminalScanStatus(run.status)
    ) {
      return { unchanged: true, run: null };
    }
    return { unchanged: false, run };
  }

  async cancelScan(runId: string): Promise<ScanRun | null> {
    const now = Date.now();
    return updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: 'cancelled',
      updatedAt: now,
      finishedAt: now,
      terminalReason: 'user_cancelled',
    }));
  }

  async clearAllScans(): Promise<void> {
    await clearScanDatabase();
  }

  async checkCompanionHealth(): Promise<CompanionHealth> {
    return {
      ok: false,
      protocolVersion: 1,
      status: 'unavailable',
      error: `Companion not running at ${this.companionSettings.baseUrl}`,
    };
  }

  async saveCompanionSettings(
    settings: CompanionSettings
  ): Promise<CompanionHealth> {
    this.companionSettings = settings;
    return this.checkCompanionHealth();
  }
}

export const liveScanService = new LiveScanService();
export const mockScanService = new MockScanService();

export function getDefaultScanService(): ScanService {
  return isLiveChromeExtensionRuntime() ? liveScanService : mockScanService;
}
