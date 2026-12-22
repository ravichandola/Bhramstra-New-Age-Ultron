import type {
  ActiveTabInfo,
  CompanionHealth,
  CompanionSettings,
  FixtureActionRule,
  ScanRequest,
  ScanRun,
  SnapshotCollectorOptions,
} from './contracts';
import type { RunPlanEntry, RunSnapshot, SuiteRunRequest } from '../regression/protocol';
import { validateScanRequest } from './validate';

/** What a cancelled replay says: the panel and the worker show the same words. */
export const REPLAY_CANCELLED_MESSAGE = 'Replay cancelled. Steps that already ran may have changed data.';

export interface ReplayPayload {
  session: unknown;
  actions: unknown[];
  checkpoints: unknown[];
}

export interface ReplayResult {
  passed: boolean;
  durationMs: number;
  steps: Array<{ title: string; status: 'passed' | 'failed' | 'skipped' }>;
  error?: string;
  /** Set when the replay ran as a background job on the companion. */
  jobId?: string;
}

export type ScanPanelToWorkerMessage =
  | { type: 'BHRAMASTRA_SCAN_START'; payload: ScanRequest }
  | { type: 'BHRAMASTRA_SCAN_GET'; runId?: string; windowId?: number; sinceSequence?: number }
  | { type: 'BHRAMASTRA_SCAN_CANCEL'; runId: string }
  | { type: 'BHRAMASTRA_SCAN_CLEAR_ALL' }
  | { type: 'BHRAMASTRA_SCAN_GET_ACTIVE_TAB'; windowId?: number }
  | { type: 'BHRAMASTRA_SCAN_COMPANION_HEALTH' }
  | { type: 'BHRAMASTRA_SCAN_SAVE_COMPANION_SETTINGS'; settings: CompanionSettings }
  /** `requestId` is made by the panel so Cancel can find this replay before the companion has given it a job id. */
  | { type: 'BHRAMASTRA_SCAN_REPLAY'; payload: ReplayPayload; requestId?: string }
  | { type: 'BHRAMASTRA_SCAN_REPLAY_GET'; jobId: string }
  /** Cancels by request id (a replay still being sent), by job id (a long replay on the companion), or both. */
  | { type: 'BHRAMASTRA_SCAN_REPLAY_CANCEL'; jobId?: string; requestId?: string }
  | { type: 'BHRAMASTRA_SCAN_SUITE_START'; payload: SuiteRunRequest }
  | { type: 'BHRAMASTRA_SCAN_RUN_GET'; runId: string }
  | { type: 'BHRAMASTRA_SCAN_RUN_STOP'; runId: string }
  | { type: 'BHRAMASTRA_SCAN_RUNS_PURGE' }
  | { type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS'; action: 'list' | 'add' | 'remove'; origin?: string }
  | { type: 'BHRAMASTRA_SCAN_RUN_FILE'; runId: string; file: 'report.html' | 'report.json' | 'report.xml' | 'bundle.zip' | 'artifact'; path?: string }
  | {
      type: 'BHRAMASTRA_SCAN_AUTH';
      action: 'status' | 'login-start' | 'login-finish' | 'forget';
      profile?: string;
      baseUrl?: string;
      loginPath?: string;
      loginId?: string;
    };

export type ScanWorkerToContentMessage =
  | {
      type: 'BHRAMASTRA_SCAN_SNAPSHOT';
      runId: string;
      requestId: string;
      options: SnapshotCollectorOptions;
    }
  | {
      type: 'BHRAMASTRA_SCAN_FIXTURE_ACTION';
      runId: string;
      rule: FixtureActionRule;
      expectedPathname: string;
      blockedConcepts: string[];
      denySelectors: string[];
      budgetMs: number;
    };

export interface ScanWorkerResponse {
  ok: boolean;
  error?: string;
  code?: string;
  runId?: string;
  sequence?: number;
  unchanged?: boolean;
  run?: ScanRun | null;
  activeTab?: ActiveTabInfo;
  health?: CompanionHealth;
  replay?: ReplayResult;
  /** A long replay is running on the companion as this job: ask again with BHRAMASTRA_SCAN_REPLAY_GET. */
  replayJobId?: string;
  /** Regression: a run was started. */
  suiteRun?: { runId: string; tests: RunPlanEntry[] };
  /** Regression: the live state of a run. */
  runSnapshot?: RunSnapshot;
  /** Regression: saved-login state or a login window. */
  /** Regression: a report or artifact fetched through the companion, as base64. */
  file?: { base64: string; contentType: string };
  /** Regression: the addresses the companion may test besides local ones. */
  allowedOrigins?: AllowedOriginEntry[];
  auth?: { exists?: boolean; savedAt?: number; loginId?: string; profile?: string; saved?: boolean };
}

/** An address the companion may test. `startup` ones come from the installer and cannot be removed in the panel. */
export interface AllowedOriginEntry {
  origin: string;
  source: 'startup' | 'saved';
}

export function isScanMessageType(type: unknown): boolean {
  return typeof type === 'string' && type.startsWith('BHRAMASTRA_SCAN_');
}

export function isExtensionPageSender(sender: chrome.runtime.MessageSender): boolean {
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    if (sender.id && sender.id !== chrome.runtime.id) return false;
    const expectedPrefix = chrome.runtime.getURL('');
    if (sender.url) {
      if (!sender.url.startsWith(expectedPrefix)) return false;
      if (sender.tab?.url && !sender.tab.url.startsWith(expectedPrefix)) return false;
      return true;
    }
  }
  // When sender.url is absent (e.g. unit test mocks), reject if sender.tab is present.
  return !sender.tab;
}

/** A replay job id or request id: what the companion's route and the panel's UUIDs both fit. */
function isReplayId(val: unknown): val is string {
  return typeof val === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(val);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

export { validateScanRequest };

export function validateScanPanelMessage(
  raw: unknown
): ScanPanelToWorkerMessage | null {
  if (!isPlainObject(raw) || typeof raw.type !== 'string') return null;

  switch (raw.type) {
    case 'BHRAMASTRA_SCAN_START': {
      const payload = validateScanRequest(raw.payload);
      return payload ? { type: 'BHRAMASTRA_SCAN_START', payload } : null;
    }
    case 'BHRAMASTRA_SCAN_GET': {
      const runId = typeof raw.runId === 'string' ? raw.runId.trim() : undefined;
      const windowId =
        typeof raw.windowId === 'number' && Number.isInteger(raw.windowId)
          ? raw.windowId
          : undefined;
      const sinceSequence =
        typeof raw.sinceSequence === 'number' &&
        Number.isInteger(raw.sinceSequence) &&
        raw.sinceSequence >= 0
          ? raw.sinceSequence
          : undefined;
      return { type: 'BHRAMASTRA_SCAN_GET', runId, windowId, sinceSequence };
    }
    case 'BHRAMASTRA_SCAN_CANCEL': {
      const runId = typeof raw.runId === 'string' ? raw.runId.trim() : '';
      return runId ? { type: 'BHRAMASTRA_SCAN_CANCEL', runId } : null;
    }
    case 'BHRAMASTRA_SCAN_CLEAR_ALL':
      return { type: 'BHRAMASTRA_SCAN_CLEAR_ALL' };
    case 'BHRAMASTRA_SCAN_GET_ACTIVE_TAB': {
      const windowId =
        typeof raw.windowId === 'number' && Number.isInteger(raw.windowId)
          ? raw.windowId
          : undefined;
      return { type: 'BHRAMASTRA_SCAN_GET_ACTIVE_TAB', windowId };
    }
    case 'BHRAMASTRA_SCAN_COMPANION_HEALTH':
      return { type: 'BHRAMASTRA_SCAN_COMPANION_HEALTH' };
    case 'BHRAMASTRA_SCAN_SAVE_COMPANION_SETTINGS': {
      if (!isPlainObject(raw.settings)) return null;
      const baseUrl =
        typeof raw.settings.baseUrl === 'string' ? raw.settings.baseUrl.trim() : '';
      const pairingToken =
        typeof raw.settings.pairingToken === 'string'
          ? raw.settings.pairingToken.trim()
          : '';
      if (!baseUrl || !pairingToken) return null;
      return {
        type: 'BHRAMASTRA_SCAN_SAVE_COMPANION_SETTINGS',
        settings: { baseUrl, pairingToken },
      };
    }
    case 'BHRAMASTRA_SCAN_REPLAY': {
      const p = raw.payload;
      if (!isPlainObject(p) || !isPlainObject(p.session)) return null;
      if (!Array.isArray(p.actions) || !Array.isArray(p.checkpoints)) return null;
      if (raw.requestId !== undefined && !isReplayId(raw.requestId)) return null;
      return {
        type: 'BHRAMASTRA_SCAN_REPLAY',
        payload: { session: p.session, actions: p.actions, checkpoints: p.checkpoints },
        ...(isReplayId(raw.requestId) ? { requestId: raw.requestId } : {}),
      };
    }
    case 'BHRAMASTRA_SCAN_REPLAY_GET':
      return isReplayId(raw.jobId) ? { type: raw.type, jobId: raw.jobId } : null;
    case 'BHRAMASTRA_SCAN_REPLAY_CANCEL': {
      if ((raw.jobId !== undefined && !isReplayId(raw.jobId)) || (raw.requestId !== undefined && !isReplayId(raw.requestId))) return null;
      if (!isReplayId(raw.jobId) && !isReplayId(raw.requestId)) return null;
      return {
        type: raw.type,
        ...(isReplayId(raw.jobId) ? { jobId: raw.jobId } : {}),
        ...(isReplayId(raw.requestId) ? { requestId: raw.requestId } : {}),
      };
    }
    case 'BHRAMASTRA_SCAN_SUITE_START': {
      const p = raw.payload;
      // Shallow check only: the companion validates every test case before building anything.
      if (!isPlainObject(p) || typeof p.suiteId !== 'string' || !Array.isArray(p.items)) return null;
      return { type: 'BHRAMASTRA_SCAN_SUITE_START', payload: p as unknown as SuiteRunRequest };
    }
    case 'BHRAMASTRA_SCAN_AUTH': {
      const action = raw.action;
      if (action !== 'status' && action !== 'login-start' && action !== 'login-finish' && action !== 'forget') return null;
      const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : undefined);
      return {
        type: 'BHRAMASTRA_SCAN_AUTH',
        action,
        profile: str(raw.profile, 64),
        baseUrl: str(raw.baseUrl, 2000),
        loginPath: str(raw.loginPath, 300),
        loginId: str(raw.loginId, 64),
      };
    }
    case 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS': {
      const action = raw.action;
      if (action !== 'list' && action !== 'add' && action !== 'remove') return null;
      if (action === 'list') return { type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action };
      if (typeof raw.origin !== 'string' || raw.origin.length === 0 || raw.origin.length > 300) return null;
      return { type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action, origin: raw.origin };
    }
    case 'BHRAMASTRA_SCAN_RUNS_PURGE':
      return { type: 'BHRAMASTRA_SCAN_RUNS_PURGE' };
    case 'BHRAMASTRA_SCAN_RUN_FILE': {
      if (typeof raw.runId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(raw.runId)) return null;
      const file = raw.file;
      if (file !== 'report.html' && file !== 'report.json' && file !== 'report.xml' && file !== 'bundle.zip' && file !== 'artifact') return null;
      const path = typeof raw.path === 'string' && raw.path.length <= 400 && !raw.path.includes('..') ? raw.path : undefined;
      if (file === 'artifact' && !path) return null;
      return { type: 'BHRAMASTRA_SCAN_RUN_FILE', runId: raw.runId, file, path };
    }
    case 'BHRAMASTRA_SCAN_RUN_GET':
    case 'BHRAMASTRA_SCAN_RUN_STOP':
      if (typeof raw.runId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(raw.runId)) return null;
      return { type: raw.type, runId: raw.runId };
    default:
      return null;
  }
}
