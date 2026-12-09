import type { RunPlanEntry, RunSnapshot, SuiteRunRequest } from '../regression/protocol';
import type { ScanWorkerResponse } from '../scan/messages';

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
  async stop(runId) {
    const res = await send({ type: 'BHRAMASTRA_SCAN_RUN_STOP', runId });
    if (!res.runSnapshot) throw new RegressionError('The companion did not return the run.');
    return res.runSnapshot;
  },
};
