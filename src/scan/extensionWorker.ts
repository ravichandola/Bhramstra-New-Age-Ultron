import {
  clampScanBudgets,
  DEFAULT_COMPANION_URL,
  isTerminalScanStatus,
  SCAN_SCHEMA_VERSION,
  type CompanionHealth,
  type CompanionSettings,
  type ScanRequest,
  type ScanRun,
} from './contracts';
import {
  isExtensionPageSender,
  isScanMessageType,
  REPLAY_CANCELLED_MESSAGE,
  validateScanPanelMessage,
  type ScanPanelToWorkerMessage,
  type ReplayPayload,
  type ReplayResult,
  type ScanWorkerResponse,
  type AllowedOriginEntry,
} from './messages';
import {
  getDomainProfile,
  getTargetProfile,
  isApprovedOrigin,
  matchApprovedRoute,
  matchTargetProfileForUrl,
} from './profiles';
import {
  cancelBrowserDeepCrawl,
  createInitialBrowserDeepRun,
  runBrowserDeepCrawl,
} from './browserDeepCrawl';
import {
  createInitialQuickRun,
  cancelActiveQuickRun,
  resolveActiveTabForScan,
  runQuickScan,
} from './quick';
import {
  isSupportedHttpUrl,
  sanitizeCoverageEvent,
  sanitizeScanDisplayUrl,
} from './redact';
import type { RunPlanEntry, RunSnapshot } from '../regression/protocol';
import { clearScanDatabase } from '../storage/db';
import {
  claimScanRun,
  getScanRun,
  hydrateScanRunWithStaleCheck,
  listScanRuns,
  putScanRunMonotonic,
  ScanClaimConflictError,
  updateScanRunMonotonic,
} from '../storage/scanStore';
import { companionInstallCommand } from '../companion/installCommand';
import { GESTURE_CAPABILITY, GESTURE_OUTDATED_MESSAGE, hasGesture } from '../gestures/capability';
import { LONG_RECORDINGS_CAPABILITY, LONG_RECORDINGS_OUTDATED_MESSAGE, needsLongRecordings } from '../regression/longRecordings';
import { CLOSED_SHADOW_CAPABILITY, CLOSED_SHADOW_OUTDATED_MESSAGE, hasClosedShadowStep } from '../locators/closedShadowCapability';
import { hasPdfCheck, PDF_CHECKS_CAPABILITY, PDF_CHECKS_OUTDATED_MESSAGE } from '../pdf/capability';
import { hasTableCheck, TABLE_CHECKS_CAPABILITY, TABLE_CHECKS_OUTDATED_MESSAGE } from '../tables/capability';

const COMPANION_SETTINGS_KEY = 'bhramastra:scanCompanionSettings';
const NATIVE_HOST_NAME = 'com.bhramastra.companion';

interface NativeEnsureResponse {
  ok?: boolean;
  baseUrl?: string;
  pairingToken?: string;
  port?: number;
  reused?: boolean;
  /** An older companion was replaced (refresh_if_stale and ensure_running). */
  restarted?: boolean;
  previousBaseUrl?: string;
  error?: string;
}

async function ensureCompanionViaNativeHost(): Promise<{
  ok: boolean;
  baseUrl?: string;
  installCommand?: string;
  error?: string;
}> {
  if (
    typeof chrome === 'undefined' ||
    !chrome.runtime?.id ||
    typeof chrome.runtime.sendNativeMessage !== 'function'
  ) {
    return { ok: false, error: 'Native messaging is unavailable in this runtime.' };
  }

  const installCommand = companionInstallCommand(navigator.userAgent, chrome.runtime.id);
  try {
    const response = (await chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, {
      action: 'ensure_running',
      allowPublicReadonly: true,
      extensionOrigin: `chrome-extension://${chrome.runtime.id}`,
    })) as NativeEnsureResponse | undefined;

    if (
      response?.ok &&
      typeof response.baseUrl === 'string' &&
      typeof response.pairingToken === 'string' &&
      response.pairingToken.trim().length > 0
    ) {
      await saveCompanionSettings({
        baseUrl: response.baseUrl,
        pairingToken: response.pairingToken,
      });
      return { ok: true, baseUrl: response.baseUrl };
    }

    return {
      ok: false,
      installCommand,
      error: response?.error ?? 'Companion native launcher did not return connection details.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    const notInstalled = /not found|forbidden|specified native messaging host/i.test(msg);
    return {
      ok: false,
      installCommand: notInstalled ? installCommand : undefined,
      error: notInstalled
        ? 'Companion auto-launcher not registered yet. Run the one-time setup command or start manually.'
        : msg || 'Unable to launch local companion via native messaging.',
    };
  }
}

const STALE_CHECK_EVERY_MS = 30_000;
let lastStaleCheckAt = 0;

/**
 * A rebuilt companion file does not replace the companion that is already running, so after a rebuild the
 * panel would keep talking to the old code. Ask the native host to replace a running companion that is older
 * than the file on disk (it leaves a busy one alone and starts nothing when none runs). The saved address is
 * updated only when it pointed at the companion that was replaced, so a companion started by hand is untouched.
 */
async function refreshStaleCompanion(): Promise<void> {
  lastStaleCheckAt = Date.now();
  if (typeof chrome === 'undefined' || !chrome.runtime?.id || typeof chrome.runtime.sendNativeMessage !== 'function') return;
  try {
    const response = (await chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, {
      action: 'refresh_if_stale',
      allowPublicReadonly: true,
      extensionOrigin: `chrome-extension://${chrome.runtime.id}`,
    })) as NativeEnsureResponse | undefined;
    if (response?.ok && response.restarted && typeof response.baseUrl === 'string' && typeof response.pairingToken === 'string' && response.pairingToken.trim()) {
      const current = await loadCompanionSettings();
      if (!response.previousBaseUrl || current.baseUrl === response.previousBaseUrl) {
        await saveCompanionSettings({ baseUrl: response.baseUrl, pairingToken: response.pairingToken });
      }
    }
  } catch {
    // No native host installed, or an older one that does not know this request: nothing to refresh.
  }
}

function createRunId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isLoopbackCompanionUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return (
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost') &&
      !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash
    );
  } catch {
    return false;
  }
}

export async function loadCompanionSettings(): Promise<CompanionSettings> {
  try {
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    const res = await chrome.storage.local.get(COMPANION_SETTINGS_KEY);
    const raw = res[COMPANION_SETTINGS_KEY] as Partial<CompanionSettings> | undefined;
    if (
      raw &&
      typeof raw.baseUrl === 'string' &&
      isLoopbackCompanionUrl(raw.baseUrl) &&
      typeof raw.pairingToken === 'string' &&
      raw.pairingToken.trim().length > 0
    ) {
      return {
        baseUrl: new URL(raw.baseUrl).origin,
        pairingToken: raw.pairingToken.trim(),
      };
    }
  } catch {
    // Fallback to defaults
  }
  return {
    baseUrl: DEFAULT_COMPANION_URL,
    pairingToken: '',
  };
}

export async function saveCompanionSettings(
  settings: CompanionSettings
): Promise<CompanionSettings> {
  if (!isLoopbackCompanionUrl(settings.baseUrl)) {
    throw new Error('Companion URL must use http://127.0.0.1 or http://localhost.');
  }
  const pairingToken = settings.pairingToken.trim();
  if (!pairingToken) throw new Error('Enter the pairing token printed by the companion.');
  const normalized: CompanionSettings = {
    baseUrl: new URL(settings.baseUrl).origin,
    pairingToken,
  };
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await chrome.storage.local.set({ [COMPANION_SETTINGS_KEY]: normalized });
  return normalized;
}

/**
 * One call to the companion. `cancelSignal` stops the request only until the answer's headers arrive: an answer
 * already on its way (a replay's job id) is still read, so the caller can cancel what it names.
 */
async function fetchCompanionJson<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 2000,
  cancelSignal?: AbortSignal
): Promise<{ ok: boolean; status: number; data?: T; error?: string; networkError?: boolean; cancelled?: boolean }> {
  const settings = await loadCompanionSettings();
  if (!settings.pairingToken) {
    return {
      ok: false,
      status: 0,
      error: 'Start the companion and enter its pairing token in Scan settings.',
    };
  }
  if (!isLoopbackCompanionUrl(settings.baseUrl)) {
    return {
      ok: false,
      status: 0,
      networkError: true,
      error: 'Configured companion URL is not a valid loopback address.',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const cancel = () => controller.abort();
  if (cancelSignal?.aborted) controller.abort();
  cancelSignal?.addEventListener('abort', cancel, { once: true });
  try {
    const res = await fetch(`${settings.baseUrl}${path}`, {
      ...init,
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.pairingToken}`,
        'X-Bhramastra-Extension-Origin': `chrome-extension://${chrome.runtime.id}`,
        ...(init.headers ?? {}),
      },
    });
    cancelSignal?.removeEventListener('abort', cancel);
    const text = await res.text();
    let parsed: unknown = undefined;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    if (!res.ok) {
      const errMsg =
        parsed &&
        typeof parsed === 'object' &&
        'error' in parsed &&
        typeof (parsed as { error?: unknown }).error === 'string'
          ? (parsed as { error: string }).error
          : `Companion responded with HTTP ${res.status}`;
      return { ok: false, status: res.status, data: parsed as T, error: errMsg };
    }
    return { ok: true, status: res.status, data: parsed as T };
  } catch (err) {
    // Cancelled on purpose: not a missing companion, so nothing may retry or start one.
    if (cancelSignal?.aborted) return { ok: false, status: 0, cancelled: true, error: REPLAY_CANCELLED_MESSAGE };
    return {
      ok: false,
      status: 0,
      networkError: true,
      error:
        err instanceof Error && err.name === 'AbortError'
          ? 'Local Playwright companion timed out.'
          : 'Local Playwright companion is unavailable.',
    };
  } finally {
    clearTimeout(timer);
    cancelSignal?.removeEventListener('abort', cancel);
  }
}

async function handleCheckCompanionHealth(pair = false): Promise<ScanWorkerResponse> {
  const settings = await loadCompanionSettings();
  let activeBaseUrl = settings.baseUrl;
  let autoStarted = false;
  let installCommand: string | undefined;

  let res = settings.pairingToken
    ? await fetchCompanionJson<CompanionHealth>(
        pair ? '/v1/pair' : '/v1/health',
        { method: pair ? 'POST' : 'GET' },
        1500
      )
    : { ok: false, status: 0, networkError: true as const, error: undefined };

  if (!res.ok && !pair) {
    const launched = await ensureCompanionViaNativeHost();
    if (launched.ok) {
      autoStarted = true;
      activeBaseUrl = launched.baseUrl ?? activeBaseUrl;
      res = await fetchCompanionJson<CompanionHealth>(
        '/v1/pair',
        { method: 'POST' },
        2000
      );
    } else {
      installCommand = launched.installCommand;
      if (launched.error && !res.error) {
        res = { ok: false, status: 0, error: launched.error };
      }
    }
  }

  if (!res.ok || !res.data) {
    if (!pair) {
      return {
        ok: true,
        health: {
          ok: true,
          protocolVersion: 1,
          status: 'ready',
          baseUrl: 'browser-native',
          installCommand,
        },
      };
    }

    const error = res.status === 401
      ? 'Enter the current companion pairing token in Scan settings.'
      : res.error ?? 'Local Playwright companion is unavailable.';
    return {
      ok: true,
      health: {
        ok: false,
        protocolVersion: 1,
        status: 'unavailable',
        baseUrl: activeBaseUrl,
        installCommand,
        error,
      },
    };
  }
  return {
    ok: true,
    health: {
      ok: true,
      protocolVersion: res.data.protocolVersion ?? 1,
      status: 'ready',
      baseUrl: activeBaseUrl,
      autoStarted,
      allowedOrigins: res.data.allowedOrigins,
      allowPublicReadonly: res.data.allowPublicReadonly,
      ...(Array.isArray(res.data.capabilities) ? { capabilities: res.data.capabilities } : {}),
    },
  };
}

async function handleStartScan(request: ScanRequest): Promise<ScanWorkerResponse> {
  if (request.mode === 'quick') {
    const tabInfo = await resolveActiveTabForScan(request.windowId);
    if (!tabInfo.supported || typeof tabInfo.tabId !== 'number') {
      return {
        ok: false,
        code: 'unsupported_tab',
        error:
          tabInfo.reason ??
          'Active tab is not supported. Switch to an http or https page.',
      };
    }

    const runId = createRunId();
    const initialRun = createInitialQuickRun(runId, request, tabInfo);
    try {
      const claimed = await claimScanRun(initialRun);
      if (!claimed.deduplicated) {
        void runQuickScan(claimed.run.runId, request, tabInfo);
      }
      return {
        ok: true,
        runId: claimed.run.runId,
        run: claimed.run,
      };
    } catch (err) {
      if (err instanceof ScanClaimConflictError) {
        return {
          ok: false,
          code: 'scan_already_running',
          error: err.message,
          runId: err.activeRunId,
        };
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to start Quick scan.',
      };
    }
  }

  // Deep scan mode -> validate target URL & profile before dispatching to local companion
  if (!isSupportedHttpUrl(request.targetUrl)) {
    return {
      ok: false,
      code: 'invalid_target',
      error: 'Enter a valid http or https seed URL for Deep scan.',
    };
  }

  const parsedTarget = new URL(request.targetUrl);
  const explicitTarget = getTargetProfile(request.targetProfileId);
  if (request.targetProfileId && !explicitTarget) {
    return {
      ok: false,
      code: 'missing_target_rule',
      error: `Unknown target profile "${request.targetProfileId}".`,
    };
  }

  const targetProfile =
    explicitTarget ??
    matchTargetProfileForUrl(request.targetUrl, request.domainProfileId);

  if (explicitTarget && !isApprovedOrigin(parsedTarget.origin, explicitTarget)) {
    return {
      ok: false,
      code: 'invalid_target',
      error: `Origin ${parsedTarget.origin} is not in "${explicitTarget.label}" (allows ${explicitTarget.allowedOrigins.join(', ')}). Switch Configured target to "Seed origin (read-only)" or use Quick audit for ${parsedTarget.origin}.`,
    };
  }

  if (targetProfile && !isApprovedOrigin(parsedTarget.origin, targetProfile)) {
    return {
      ok: false,
      code: 'invalid_target',
      error: `Origin ${parsedTarget.origin} is not in the selected target profile allowlist.`,
    };
  }

  if (targetProfile && !matchApprovedRoute(parsedTarget.pathname || '/', targetProfile)) {
    return {
      ok: false,
      code: 'invalid_target',
      error: `Route ${parsedTarget.pathname || '/'} is not approved in target profile "${targetProfile.label}".`,
    };
  }

  const budgets = clampScanBudgets(request);
  const domainProfile = getDomainProfile(request.domainProfileId);
  const now = Date.now();
  const placeholderId = createRunId();

  // Check active window claim before calling companion
  try {
    const existing = await hydrateScanRunWithStaleCheck(undefined, request.windowId, now);
    if (existing && !isTerminalScanStatus(existing.status) && existing.requestId !== request.requestId) {
      return {
        ok: false,
        code: 'scan_already_running',
        error: 'A scan is already running in this window.',
        runId: existing.runId,
      };
    }
  } catch {
    // Proceed to transactional claim below
  }

  const scanPostBody = JSON.stringify({
    ...request,
    targetProfileId: targetProfile?.id,
    maxPages: budgets.maxPages,
    maxDepth: budgets.maxDepth,
  });

  // A rebuilt companion must not keep answering with its old scan rules.
  await refreshStaleCompanion();
  const initialSettings = await loadCompanionSettings();
  let companionRes = initialSettings.pairingToken
    ? await fetchCompanionJson<{ runId: string; snapshot: ScanRun }>(
        '/v1/scans',
        { method: 'POST', body: scanPostBody },
        1800
      )
    : { ok: false, status: 0, networkError: true as const, error: undefined };

  if (
    !companionRes.ok &&
    (companionRes.networkError || companionRes.status === 0 || companionRes.status === 401)
  ) {
    const launched = await ensureCompanionViaNativeHost();
    if (launched.ok) {
      companionRes = await fetchCompanionJson<{ runId: string; snapshot: ScanRun }>(
        '/v1/scans',
        { method: 'POST', body: scanPostBody },
        2500
      );
    }
  }

  // Automatic zero-setup fallback: run Deep Scan directly inside Chrome when
  // no local Playwright companion / native host is running.
  if (
    !companionRes.ok &&
    (companionRes.networkError || companionRes.status === 0 || companionRes.status === 401)
  ) {
    const runId = createRunId();
    const browserRun = createInitialBrowserDeepRun(runId, request, now);
    try {
      const claimed = await claimScanRun(browserRun, now);
      if (!claimed.deduplicated) {
        void runBrowserDeepCrawl(claimed.run.runId, request);
      }
      return {
        ok: true,
        runId: claimed.run.runId,
        run: claimed.run,
      };
    } catch (err) {
      if (err instanceof ScanClaimConflictError) {
        return {
          ok: false,
          code: 'scan_already_running',
          error: err.message,
          runId: err.activeRunId,
        };
      }
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to start browser Deep scan.',
      };
    }
  }

  if (!companionRes.ok || !companionRes.data?.runId) {
    return {
      ok: false,
      code: companionRes.networkError ? 'runner_unavailable' : 'companion_rejected',
      error:
        companionRes.error ??
        'Local Playwright companion rejected the Deep scan request.',
    };
  }

  const companionSnapshot = companionRes.data.snapshot;
  const runToPersist: ScanRun = companionSnapshot
    ? { ...companionSnapshot, windowId: request.windowId }
    : {
        schemaVersion: SCAN_SCHEMA_VERSION,
        runId: companionRes.data.runId || placeholderId,
        requestId: request.requestId,
        windowId: request.windowId,
        mode: 'deep',
        sanitizedTarget: sanitizeScanDisplayUrl(request.targetUrl),
        origin: parsedTarget.origin,
        domainProfileId: domainProfile.id,
        domainProfileVersion: domainProfile.version,
        targetProfileId: targetProfile?.id,
        targetProfileVersion: targetProfile?.version,
        status: 'queued',
        sequence: 1,
        startedAt: now,
        updatedAt: now,
        deadlineAt: now + budgets.deadlineMs,
        finishedAt: null,
        progress: {
          attemptedPages: 0,
          maxPages: budgets.maxPages,
          probedLinks: 0,
          maxLinkProbes: 0,
          currentCheck: 'Starting Playwright runner',
        },
        pages: [],
        coverageEvents: [],
      };

  try {
    const claimed = await claimScanRun(runToPersist);
    return {
      ok: true,
      runId: claimed.run.runId,
      run: claimed.run,
    };
  } catch (err) {
    if (err instanceof ScanClaimConflictError) {
      return {
        ok: false,
        code: 'scan_already_running',
        error: err.message,
        runId: err.activeRunId,
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to persist Deep scan.',
    };
  }
}

async function handleGetScan(
  runId?: string,
  windowId?: number,
  sinceSequence?: number
): Promise<ScanWorkerResponse> {
  const localRun = await hydrateScanRunWithStaleCheck(runId, windowId);
  if (!localRun) {
    return { ok: true, run: null };
  }

  let effectiveRun = localRun;
  if (
    localRun.mode === 'deep' &&
    localRun.deepRunner !== 'browser' &&
    !isTerminalScanStatus(localRun.status)
  ) {
    const remote = await fetchCompanionJson<{ snapshot: ScanRun }>(
      `/v1/scans/${encodeURIComponent(localRun.runId)}`,
      { method: 'GET' },
      1800
    );

    if (remote.ok && remote.data?.snapshot) {
      effectiveRun = await putScanRunMonotonic({
        ...remote.data.snapshot,
        windowId: localRun.windowId,
      });
    } else if (remote.status === 404 || remote.networkError) {
      const now = Date.now();
      const interrupted = await updateScanRunMonotonic(localRun.runId, (cur) => ({
        ...cur,
        status: 'interrupted',
        updatedAt: now,
        finishedAt: now,
        terminalReason: remote.status === 404 ? 'runner_restarted' : 'runner_unavailable',
        errorMessage:
          remote.status === 404
            ? 'Playwright companion restarted and lost this job; partial results retained.'
            : 'Lost connection to Playwright companion; partial results retained.',
        coverageEvents: [
          ...cur.coverageEvents,
          sanitizeCoverageEvent({
            code: remote.status === 404 ? 'runner_restarted' : 'runner_unavailable',
            message:
              remote.status === 404
                ? 'Companion job not found after restart'
                : 'Companion unreachable during polling',
            count: 1,
          }),
        ],
      }));
      effectiveRun = interrupted ?? localRun;
    }
  }

  if (
    sinceSequence !== undefined &&
    effectiveRun.sequence <= sinceSequence &&
    !isTerminalScanStatus(effectiveRun.status)
  ) {
    return {
      ok: true,
      runId: effectiveRun.runId,
      sequence: effectiveRun.sequence,
      unchanged: true,
      run: null,
    };
  }

  return {
    ok: true,
    runId: effectiveRun.runId,
    sequence: effectiveRun.sequence,
    unchanged: false,
    run: effectiveRun,
  };
}

async function handleCancelScan(runId: string): Promise<ScanWorkerResponse> {
  const localRun = await getScanRun(runId);
  if (!localRun) {
    return { ok: false, error: 'Scan run not found.' };
  }

  if (isTerminalScanStatus(localRun.status)) {
    return { ok: true, runId: localRun.runId, run: localRun };
  }

  if (localRun.mode === 'quick' || localRun.deepRunner === 'browser') {
    const cancelledInMemory =
      localRun.mode === 'quick'
        ? cancelActiveQuickRun(runId)
        : cancelBrowserDeepCrawl(runId);
    if (!cancelledInMemory) {
      const now = Date.now();
      const updated = await updateScanRunMonotonic(runId, (cur) => ({
        ...cur,
        status: 'cancelled',
        updatedAt: now,
        finishedAt: now,
        terminalReason: 'user_cancelled',
        progress: {
          ...cur.progress,
          currentCheck: 'Cancelled',
        },
        coverageEvents: [
          ...cur.coverageEvents,
          sanitizeCoverageEvent({
            code: 'user_cancelled',
            message: `${localRun.mode === 'quick' ? 'Quick' : 'Deep'} scan cancelled by user`,
            count: 1,
          }),
        ],
      }));
      return { ok: true, runId, run: updated ?? localRun };
    }
    const latest = await getScanRun(runId);
    return { ok: true, runId, run: latest ?? localRun };
  }

  // Deep scan cancel
  const remote = await fetchCompanionJson<{ snapshot: ScanRun }>(
    `/v1/scans/${encodeURIComponent(runId)}/cancel`,
    { method: 'POST', body: '{}' },
    3500
  );
  if (remote.ok && remote.data?.snapshot) {
    const saved = await putScanRunMonotonic({
      ...remote.data.snapshot,
      windowId: localRun.windowId,
    });
    return { ok: true, runId, run: saved };
  }

  if (remote.status === 404) return handleGetScan(runId, localRun.windowId);
  return {
    ok: false,
    error: remote.error ?? 'The companion did not confirm cancellation.',
  };
}

async function handleClearAllScans(): Promise<ScanWorkerResponse> {
  const runs = await listScanRuns().catch(() => []);
  for (const run of runs) {
    if (!isTerminalScanStatus(run.status)) {
      if (run.mode === 'quick') {
        cancelActiveQuickRun(run.runId);
      } else if (run.deepRunner === 'browser') {
        cancelBrowserDeepCrawl(run.runId);
      }
    }
  }
  await clearScanDatabase();
  return { ok: true, run: null };
}

/**
 * A companion older than this extension cannot run table checks or steps inside closed components: it would skip
 * them or fail a suite late. Refuse before anything starts, when the payload needs one and the companion's health
 * does not list its capability.
 * A companion that is not running is started first; one that still does not answer is refused, because its
 * capabilities are unknown.
 */
async function refuseMissingCapabilities(payload: unknown): Promise<ScanWorkerResponse | null> {
  const needs = [
    ...(hasTableCheck(payload) ? [{ capability: TABLE_CHECKS_CAPABILITY, message: TABLE_CHECKS_OUTDATED_MESSAGE, what: 'table checks' }] : []),
    ...(hasClosedShadowStep(payload) ? [{ capability: CLOSED_SHADOW_CAPABILITY, message: CLOSED_SHADOW_OUTDATED_MESSAGE, what: 'steps inside closed components' }] : []),
    ...(hasPdfCheck(payload) ? [{ capability: PDF_CHECKS_CAPABILITY, message: PDF_CHECKS_OUTDATED_MESSAGE, what: 'PDF checks' }] : []),
    ...(needsLongRecordings(payload) ? [{ capability: LONG_RECORDINGS_CAPABILITY, message: LONG_RECORDINGS_OUTDATED_MESSAGE, what: 'a long test case' }] : []),
    ...(hasGesture(payload) ? [{ capability: GESTURE_CAPABILITY, message: GESTURE_OUTDATED_MESSAGE, what: 'canvas gestures' }] : []),
  ];
  if (needs.length === 0) return null;
  await refreshStaleCompanion();
  const health = () => fetchCompanionJson<CompanionHealth>('/v1/health', { method: 'GET' }, 2000);
  let res = await health();
  if (!res.ok) {
    // Not running (after a reboot, say): start it, then ask again. Whatever the launcher installs may be an old
    // build, so it is the second answer that counts.
    const launched = await ensureCompanionViaNativeHost();
    if (launched.ok) res = await health();
  }
  if (!res.ok || !res.data) {
    return { ok: false, code: 'companion_unavailable', error: `The local companion did not answer, so ${needs[0]!.what} cannot be confirmed to run. Start it and try again.` };
  }
  const lacking = needs.find((n) => !res.data!.capabilities?.includes(n.capability));
  return lacking ? { ok: false, code: 'companion_outdated', error: lacking.message } : null;
}

/**
 * The headers only this worker sends: the companion answers with a job id at once (an older one only for a long
 * replay), named after the panel's request id when there is one, so Cancel can name the job before the answer comes.
 */
function replayHeaders(requestId?: string): Record<string, string> {
  return { 'X-Bhramastra-Replay-Async': '1', ...(requestId ? { 'X-Bhramastra-Replay-Id': requestId } : {}) };
}

/** One short look at a replay job. The panel asks again every couple of seconds, so no single message is long. */
async function handleReplayGet(jobId: string): Promise<ScanWorkerResponse> {
  const res = await fetchCompanionJson<{ status: 'running' | 'done' | 'failed'; result?: ReplayResult; error?: string }>(`/v1/replays/${jobId}`, { method: 'GET' }, 10_000);
  if (res.status === 404) return { ok: false, code: 'replay_interrupted', error: 'Replay was interrupted' };
  if (!res.ok || !res.data) return { ok: false, code: 'companion_unavailable', error: res.error ?? 'Lost contact with the companion during the replay.' };
  if (res.data.status === 'done' && res.data.result) return { ok: true, replay: { ...res.data.result, jobId } };
  if (res.data.status === 'failed') return { ok: false, code: 'companion_unavailable', error: res.data.error ?? 'Replay failed.' };
  return { ok: true, replayJobId: jobId };
}

const REPLAY_CANCELLED: ScanWorkerResponse = { ok: false, code: 'replay_cancelled', error: REPLAY_CANCELLED_MESSAGE };

/**
 * Replays this worker is sending now, by the panel's request id, so Cancel can stop one before (or without) a job
 * id. In memory on purpose: the request lives only as long as this worker. The companion itself is told by DELETE.
 */
const replayRequests = new Map<string, AbortController>();

async function handleReplayCancel(jobId?: string, requestId?: string): Promise<ScanWorkerResponse> {
  if (requestId) replayRequests.get(requestId)?.abort();
  // Without a job id yet, the job is named after the request id: this stops it, or keeps it from starting if the
  // request has not reached the companion. An older companion answers 404, and only the abort above applies.
  const id = jobId ?? requestId;
  if (id) await fetchCompanionJson(`/v1/replays/${id}`, { method: 'DELETE' }, 10_000);
  return { ok: true };
}

async function handleReplay(payload: ReplayPayload, requestId?: string): Promise<ScanWorkerResponse> {
  // Registered before the first wait, so a Cancel pressed at once is not lost.
  const controller = new AbortController();
  if (requestId) replayRequests.set(requestId, controller);
  try {
    return await sendReplay(payload, controller.signal, requestId);
  } finally {
    if (requestId && replayRequests.get(requestId) === controller) replayRequests.delete(requestId);
  }
}

async function sendReplay(payload: ReplayPayload, signal: AbortSignal, requestId?: string): Promise<ScanWorkerResponse> {
  const refused = await refuseMissingCapabilities(payload);
  if (refused) return refused;
  const body = JSON.stringify(payload);
  const post = async () => {
    const res = await fetchCompanionJson<ReplayResult & { jobId?: string }>('/v1/replays', { method: 'POST', body, headers: replayHeaders(requestId) }, 100_000, signal);
    // A long replay that answered as Cancel was pressed: its job is running, so stop it by its id.
    if (signal.aborted && res.ok && res.data?.jobId) await fetchCompanionJson(`/v1/replays/${res.data.jobId}`, { method: 'DELETE' }, 10_000);
    return res;
  };
  if (signal.aborted) return REPLAY_CANCELLED;
  let res = await post();
  if (signal.aborted) return REPLAY_CANCELLED;
  if (!res.ok && (res.networkError || res.status === 0 || res.status === 401)) {
    const launched = await ensureCompanionViaNativeHost();
    // Starting the companion takes seconds: Cancel may have come meanwhile.
    if (signal.aborted) return REPLAY_CANCELLED;
    if (launched.ok) res = await post();
    else if (launched.installCommand) {
      return {
        ok: false,
        code: 'companion_unavailable',
        error: `Replay needs the local companion. Install it with: ${launched.installCommand}`,
      };
    }
  }
  if (signal.aborted) return REPLAY_CANCELLED;
  // A long replay runs on the companion as a job; the panel polls it with short messages.
  if (res.ok && res.data?.jobId) return { ok: true, replayJobId: res.data.jobId };
  if (res.ok && res.data) return { ok: true, replay: res.data };
  return {
    ok: false,
    code: res.status === 403 ? 'origin_not_allowed' : 'companion_unavailable',
    error: res.error ?? 'Replay failed.',
  };
}

/** Run a companion call; if the companion is not running, start it through the native host once and retry. */
async function companionWithLaunch<T>(
  call: () => ReturnType<typeof fetchCompanionJson<T>>,
  unavailableMessage: string
): Promise<{ res: Awaited<ReturnType<typeof fetchCompanionJson<T>>>; failure?: ScanWorkerResponse }> {
  if (Date.now() - lastStaleCheckAt > STALE_CHECK_EVERY_MS) await refreshStaleCompanion();
  let res = await call();
  // 404: the running companion does not know this route, so it is older than this extension.
  if (!res.ok && res.status === 404) {
    await refreshStaleCompanion();
    res = await call();
  }
  if (!res.ok && (res.networkError || res.status === 0 || res.status === 401)) {
    const launched = await ensureCompanionViaNativeHost();
    if (launched.ok) res = await call();
    else if (launched.installCommand) {
      return {
        res,
        failure: { ok: false, code: 'companion_unavailable', error: `${unavailableMessage} Install it with: ${launched.installCommand}` },
      };
    }
  }
  return { res };
}

export const OUTDATED_COMPANION_MESSAGE =
  'The local companion is older than this extension and could not be replaced automatically. Run the companion install command again (shown in Scan settings, or see the setup guide), then retry.';

const failureOf = (res: { status: number; error?: string }, fallback: string): ScanWorkerResponse =>
  res.status === 404
    ? { ok: false, code: 'companion_outdated', error: OUTDATED_COMPANION_MESSAGE }
    : {
        ok: false,
        code: res.status === 403 ? 'origin_not_allowed' : res.status === 409 ? 'run_in_progress' : 'companion_unavailable',
        error: res.error ?? fallback,
      };

async function handleSuiteStart(payload: unknown): Promise<ScanWorkerResponse> {
  const refused = await refuseMissingCapabilities(payload);
  if (refused) return refused;
  const body = JSON.stringify(payload);
  const { res, failure } = await companionWithLaunch(
    () => fetchCompanionJson<{ runId: string; tests: RunPlanEntry[] }>('/v1/suites', { method: 'POST', body }, 60_000),
    'Running a suite needs the local companion.'
  );
  if (failure) return failure;
  if (res.ok && res.data?.runId) return { ok: true, suiteRun: res.data };
  return failureOf(res, 'Could not start the suite.');
}

async function handleAuth(msg: Extract<ScanPanelToWorkerMessage, { type: 'BHRAMASTRA_SCAN_AUTH' }>): Promise<ScanWorkerResponse> {
  if (msg.action === 'status') {
    if (!msg.profile) return { ok: false, code: 'invalid_payload', error: 'Missing profile.' };
    const res = await fetchCompanionJson<{ exists: boolean; savedAt?: number }>(`/v1/auth/status?profile=${encodeURIComponent(msg.profile)}`, {}, 4000);
    return res.ok && res.data ? { ok: true, auth: res.data } : failureOf(res, 'Could not read the saved login.');
  }
  if (msg.action === 'login-start') {
    const body = JSON.stringify({ baseUrl: msg.baseUrl, loginPath: msg.loginPath, profile: msg.profile });
    const { res, failure } = await companionWithLaunch(
      () => fetchCompanionJson<{ loginId: string; profile: string }>('/v1/auth/login-once', { method: 'POST', body }, 30_000),
      'Logging in needs the local companion.'
    );
    if (failure) return failure;
    return res.ok && res.data ? { ok: true, auth: res.data } : failureOf(res, 'Could not open the login window.');
  }
  if (msg.action === 'login-finish') {
    if (!msg.loginId) return { ok: false, code: 'invalid_payload', error: 'Missing login id.' };
    const res = await fetchCompanionJson<{ saved: boolean }>(`/v1/auth/login-once/${encodeURIComponent(msg.loginId)}/finish`, { method: 'POST', body: '{}' }, 15_000);
    return res.ok && res.data ? { ok: true, auth: res.data } : failureOf(res, 'Nothing was saved. Sign in first, then press Done.');
  }
  if (!msg.profile) return { ok: false, code: 'invalid_payload', error: 'Missing profile.' };
  const res = await fetchCompanionJson<{ removed: boolean }>('/v1/auth/forget', { method: 'POST', body: JSON.stringify({ profile: msg.profile }) }, 4000);
  return res.ok ? { ok: true, auth: { exists: false } } : failureOf(res, 'Could not remove the saved login.');
}

async function handleAllowedOrigins(
  msg: Extract<ScanPanelToWorkerMessage, { type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS' }>
): Promise<ScanWorkerResponse> {
  type Listed = { origins: AllowedOriginEntry[] };
  if (msg.action === 'list') {
    const res = await fetchCompanionJson<Listed>('/v1/allowed-origins', {}, 3000);
    return res.ok && res.data ? { ok: true, allowedOrigins: res.data.origins } : failureOf(res, 'Could not read the allowed addresses.');
  }
  const path = msg.action === 'add' ? '/v1/allowed-origins' : '/v1/allowed-origins/remove';
  const body = JSON.stringify({ origin: msg.origin });
  const { res, failure } = await companionWithLaunch(
    () => fetchCompanionJson<Listed>(path, { method: 'POST', body }, 8000),
    'Allowing an address needs the local companion.'
  );
  if (failure) return failure;
  if (res.ok && res.data) return { ok: true, allowedOrigins: res.data.origins };
  // A refusal here is about this request, not the address being tested.
  if (res.status === 404) return failureOf(res, 'Could not change the allowed addresses.');
  return { ok: false, code: res.status === 0 || res.networkError ? 'companion_unavailable' : 'allow_failed', error: res.error ?? 'Could not change the allowed addresses.' };
}

const MAX_FILE_BYTES = 60 * 1024 * 1024;

/** Fetch a binary file from the companion (reports, screenshots, the bundle) with the pairing token. */
async function fetchCompanionFile(path: string): Promise<{ ok: boolean; status: number; base64?: string; contentType?: string; error?: string }> {
  const settings = await loadCompanionSettings();
  if (!settings.pairingToken || !isLoopbackCompanionUrl(settings.baseUrl)) {
    return { ok: false, status: 0, error: 'Start the companion and enter its pairing token in Scan settings.' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const res = await fetch(`${settings.baseUrl}${path}`, {
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${settings.pairingToken}`,
        'X-Bhramastra-Extension-Origin': `chrome-extension://${chrome.runtime.id}`,
      },
    });
    if (!res.ok) return { ok: false, status: res.status, error: `Companion responded with HTTP ${res.status}` };
    const buffer = new Uint8Array(await res.arrayBuffer());
    if (buffer.length > MAX_FILE_BYTES) return { ok: false, status: 413, error: 'The file is too large to open here.' };
    let binary = '';
    for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
    return { ok: true, status: 200, base64: btoa(binary), contentType: res.headers.get('content-type') ?? 'application/octet-stream' };
  } catch {
    return { ok: false, status: 0, error: 'Local Playwright companion is unavailable.' };
  } finally {
    clearTimeout(timer);
  }
}

async function handleRunFile(msg: Extract<ScanPanelToWorkerMessage, { type: 'BHRAMASTRA_SCAN_RUN_FILE' }>): Promise<ScanWorkerResponse> {
  const path = msg.file === 'artifact'
    ? `/v1/runs/${msg.runId}/artifacts/${(msg.path ?? '').replace(/^artifacts\//, '').split('/').map(encodeURIComponent).join('/')}`
    : `/v1/runs/${msg.runId}/${msg.file}`;
  const res = await fetchCompanionFile(path);
  return res.ok && res.base64 ? { ok: true, file: { base64: res.base64, contentType: res.contentType ?? 'application/octet-stream' } } : failureOf(res, 'Could not fetch the file.');
}

async function handleRunsPurge(): Promise<ScanWorkerResponse> {
  const res = await fetchCompanionJson<{ purged: boolean }>('/v1/runs/purge', { method: 'POST', body: '{}' }, 15_000);
  return res.ok ? { ok: true } : failureOf(res, 'Could not delete the run files.');
}

async function handleRunGet(runId: string): Promise<ScanWorkerResponse> {
  const res = await fetchCompanionJson<{ snapshot: RunSnapshot }>(`/v1/runs/${runId}`, {}, 8000);
  if (res.ok && res.data?.snapshot) return { ok: true, runSnapshot: res.data.snapshot };
  return failureOf(res, 'Could not read the run.');
}

async function handleRunStop(runId: string): Promise<ScanWorkerResponse> {
  const res = await fetchCompanionJson<{ snapshot: RunSnapshot }>(`/v1/runs/${runId}/stop`, { method: 'POST', body: '{}' }, 20_000);
  if (res.ok && res.data?.snapshot) return { ok: true, runSnapshot: res.data.snapshot };
  return failureOf(res, 'Could not stop the run.');
}

export async function dispatchScanPanelMessage(
  msg: ScanPanelToWorkerMessage
): Promise<ScanWorkerResponse> {
  switch (msg.type) {
    case 'BHRAMASTRA_SCAN_GET_ACTIVE_TAB': {
      const activeTab = await resolveActiveTabForScan(msg.windowId);
      return { ok: true, activeTab };
    }
    case 'BHRAMASTRA_SCAN_COMPANION_HEALTH':
      return handleCheckCompanionHealth();
    case 'BHRAMASTRA_SCAN_SAVE_COMPANION_SETTINGS': {
      try {
        await saveCompanionSettings(msg.settings);
        return handleCheckCompanionHealth(true);
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error ? err.message : 'Invalid companion settings.',
        };
      }
    }
    case 'BHRAMASTRA_SCAN_REPLAY':
      return handleReplay(msg.payload, msg.requestId);
    case 'BHRAMASTRA_SCAN_REPLAY_GET':
      return handleReplayGet(msg.jobId);
    case 'BHRAMASTRA_SCAN_REPLAY_CANCEL':
      return handleReplayCancel(msg.jobId, msg.requestId);
    case 'BHRAMASTRA_SCAN_SUITE_START':
      return handleSuiteStart(msg.payload);
    case 'BHRAMASTRA_SCAN_AUTH':
      return handleAuth(msg);
    case 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS':
      return handleAllowedOrigins(msg);
    case 'BHRAMASTRA_SCAN_RUNS_PURGE':
      return handleRunsPurge();
    case 'BHRAMASTRA_SCAN_RUN_FILE':
      return handleRunFile(msg);
    case 'BHRAMASTRA_SCAN_RUN_GET':
      return handleRunGet(msg.runId);
    case 'BHRAMASTRA_SCAN_RUN_STOP':
      return handleRunStop(msg.runId);
    case 'BHRAMASTRA_SCAN_START':
      return handleStartScan(msg.payload);
    case 'BHRAMASTRA_SCAN_GET':
      return handleGetScan(msg.runId, msg.windowId, msg.sinceSequence);
    case 'BHRAMASTRA_SCAN_CANCEL':
      return handleCancelScan(msg.runId);
    case 'BHRAMASTRA_SCAN_CLEAR_ALL':
      return handleClearAllScans();
  }
}

export function handleScanRuntimeMessage(
  rawMessage: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: ScanWorkerResponse) => void
): boolean {
  if (!rawMessage || typeof rawMessage !== 'object') return false;
  const msgType = (rawMessage as { type?: unknown }).type;
  if (!isScanMessageType(msgType)) return false;

  if (!isExtensionPageSender(sender)) {
    sendResponse({
      ok: false,
      code: 'unauthorized_sender',
      error: 'Scan worker commands are accepted only from extension pages.',
    });
    return true;
  }

  const validated = validateScanPanelMessage(rawMessage);
  if (!validated) {
    sendResponse({
      ok: false,
      code: 'invalid_payload',
      error: 'Malformed scan request payload.',
    });
    return true;
  }

  void dispatchScanPanelMessage(validated)
    .then((res) => sendResponse(res))
    .catch((err) =>
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Unexpected scan worker error.',
      })
    );

  return true;
}
