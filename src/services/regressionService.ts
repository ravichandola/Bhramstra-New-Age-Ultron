import type { RunPlanEntry, RunSnapshot, SuiteRunRequest } from '../regression/protocol';
import type { AllowedOriginEntry, ScanWorkerResponse } from '../scan/messages';

export class RegressionError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

/** The panel's view of the companion. Replaced in tests; the real one talks to the extension worker. */
export interface RegressionClient {
  start(request: SuiteRunRequest): Promise<{ runId: string; tests: RunPlanEntry[] }>;
  get(runId: string): Promise<RunSnapshot>;
  stop(runId: string): Promise<RunSnapshot>;
  authStatus(profile: string): Promise<{ exists: boolean; savedAt?: number }>;
  /** Opens a window where a person signs in. Resolves with the id to pass to `loginFinish`. */
  loginStart(input: { baseUrl: string; loginPath?: string; profile: string }): Promise<{ loginId: string; profile: string }>;
  loginFinish(loginId: string): Promise<void>;
  forget(profile: string): Promise<void>;
  /** Addresses the companion may test besides local ones. */
  allowedOrigins(): Promise<AllowedOriginEntry[]>;
  allowOrigin(origin: string): Promise<AllowedOriginEntry[]>;
  removeOrigin(origin: string): Promise<AllowedOriginEntry[]>;
  /** A report, the bundle or one artifact (path as in the run results), as base64. */
  runFile(runId: string, file: 'report.html' | 'report.json' | 'report.xml' | 'bundle.zip' | 'artifact', path?: string): Promise<{ base64: string; contentType: string }>;
}

async function send(message: Record<string, unknown>): Promise<ScanWorkerResponse> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    throw new RegressionError('Regression runs are only available inside the extension.', 'unavailable');
  }
  const res = (await chrome.runtime.sendMessage(message)) as ScanWorkerResponse | undefined;
  if (!res?.ok) throw new RegressionError(res?.error ?? 'The local companion did not answer.', res?.code);
  return res;
}

export const chromeRegressionClient: RegressionClient = {
  async start(request) {
    const res = await send({ type: 'BHRAMASTRA_SCAN_SUITE_START', payload: request });
    if (!res.suiteRun) throw new RegressionError('The companion did not start the run.');
    return res.suiteRun;
  },
  async get(runId) {
    const res = await send({ type: 'BHRAMASTRA_SCAN_RUN_GET', runId });
    if (!res.runSnapshot) throw new RegressionError('The companion did not return the run.');
    return res.runSnapshot;
  },
  async authStatus(profile) {
    const res = await send({ type: 'BHRAMASTRA_SCAN_AUTH', action: 'status', profile });
    return { exists: res.auth?.exists === true, ...(res.auth?.savedAt ? { savedAt: res.auth.savedAt } : {}) };
  },
  async loginStart(input) {
    const res = await send({ type: 'BHRAMASTRA_SCAN_AUTH', action: 'login-start', ...input });
    if (!res.auth?.loginId) throw new RegressionError('The companion did not open a login window.');
    return { loginId: res.auth.loginId, profile: res.auth.profile ?? input.profile };
  },
  async loginFinish(loginId) {
    await send({ type: 'BHRAMASTRA_SCAN_AUTH', action: 'login-finish', loginId });
  },
  async forget(profile) {
    await send({ type: 'BHRAMASTRA_SCAN_AUTH', action: 'forget', profile });
  },
  async allowedOrigins() {
    return (await send({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'list' })).allowedOrigins ?? [];
  },
  async allowOrigin(origin) {
    return (await send({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'add', origin })).allowedOrigins ?? [];
  },
  async removeOrigin(origin) {
    return (await send({ type: 'BHRAMASTRA_SCAN_ALLOWED_ORIGINS', action: 'remove', origin })).allowedOrigins ?? [];
  },
  async runFile(runId, file, path) {
    const res = await send({ type: 'BHRAMASTRA_SCAN_RUN_FILE', runId, file, ...(path ? { path } : {}) });
    if (!res.file) throw new RegressionError('The companion did not return the file.');
    return res.file;
  },
  async stop(runId) {
    const res = await send({ type: 'BHRAMASTRA_SCAN_RUN_STOP', runId });
    if (!res.runSnapshot) throw new RegressionError('The companion did not return the run.');
    return res.runSnapshot;
  },
};

/**
 * "Delete everything": ask the companion to remove all run folders (reports, screenshots, traces) and the
 * saved login of the suite. Best effort: when the companion is not running there is nothing to delete.
 */
export async function purgeCompanionData(authProfile?: string): Promise<void> {
  try {
    await send({ type: 'BHRAMASTRA_SCAN_RUNS_PURGE' });
  } catch {
    // Companion not running or a run is in progress: the folders age out by retention.
  }
  if (!authProfile) return;
  try {
    await chromeRegressionClient.forget(authProfile);
  } catch {
    // Same: nothing running, nothing to forget.
  }
}
