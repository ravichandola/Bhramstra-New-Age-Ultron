import { evaluateOfflineRun, type OfflineRun } from './checks/offlineEvaluator';
import { OFFLINE_MAX_PAGES, type CheckOutcome, type CoverageEvent } from './contracts';
import type { DomainProfile } from './profiles';

/** Time one load-and-watch needs at minimum; below this the pass stops instead of starting one. */
export const MIN_OFFLINE_BUDGET_MS = 6000;

/** What the crawler remembers about a page so the pass can reload it later. */
export interface OfflineCandidate {
  pageId: string;
  navigateUrl: string;
}

export interface OfflinePassResult {
  outcomesByPage: Map<string, CheckOutcome[]>;
  coverageByPage: Map<string, CoverageEvent[]>;
  runCoverage: CoverageEvent[];
  pages: number;
}

export interface OfflineLoopOptions {
  candidates: OfflineCandidate[];
  domainProfile: DomainProfile;
  deadlineAt: number;
  isCancelled: () => boolean;
  onProgress: (message: string) => void;
  /**
   * Loads the page, cuts its connection, watches it, and restores the connection. Returns null when
   * the page could not be loaded or inspected. Runtime specific: the companion makes its own network
   * handler refuse requests, the in-browser scan uses CDP network emulation.
   */
  checkOnce: (candidate: OfflineCandidate) => Promise<OfflineRun | null>;
}

/** Serial, bounded by page count and time. One page load per page: the page is its own baseline. */
export async function runOfflineLoop(opts: OfflineLoopOptions): Promise<OfflinePassResult> {
  const result: OfflinePassResult = {
    outcomesByPage: new Map(),
    coverageByPage: new Map(),
    runCoverage: [],
    pages: 0,
  };
  let stoppedForBudget = false;

  for (const candidate of opts.candidates.slice(0, OFFLINE_MAX_PAGES)) {
    if (opts.isCancelled()) break;
    if (Date.now() + MIN_OFFLINE_BUDGET_MS >= opts.deadlineAt) {
      stoppedForBudget = true;
      break;
    }
    opts.onProgress('Cutting the connection on a loaded page');
    result.pages += 1;
    const run = await opts.checkOnce(candidate);
    const evaluated = run
      ? evaluateOfflineRun({
          pageId: candidate.pageId,
          pageUrl: candidate.navigateUrl,
          failSeverity: opts.domainProfile.severityDefaults.OFFLINE_HANDLING,
          run,
        })
      : {
          outcomes: [] as CheckOutcome[],
          coverageEvents: [
            {
              code: 'offline_skipped' as const,
              message: 'The page could not be loaded for the connection-loss test',
              pageId: candidate.pageId,
              count: 1,
            },
          ],
        };
    result.outcomesByPage.set(candidate.pageId, evaluated.outcomes);
    if (evaluated.coverageEvents.length > 0) result.coverageByPage.set(candidate.pageId, evaluated.coverageEvents);
  }

  if (stoppedForBudget) {
    result.runCoverage.push({
      code: 'offline_skipped',
      message: `Connection-loss test stopped after ${result.pages} pages because the time budget ran out`,
      count: 1,
    });
  }
  return result;
}
