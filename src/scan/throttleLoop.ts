import { evaluateThrottleRun, type LoadSample, type SlowestRequest } from './checks/throttleEvaluator';
import {
  THROTTLE_MAX_PAGES,
  type CheckOutcome,
  type CoverageEvent,
  type ThrottleProfileId,
} from './contracts';
import type { DomainProfile } from './profiles';

/** Time one normal-plus-throttled pair needs at minimum; below this the pass stops instead of starting one. */
export const MIN_PAIR_BUDGET_MS = 5000;

/** What the crawler remembers about a page so the pass can reload it later. */
export interface ThrottleCandidate {
  pageId: string;
  navigateUrl: string;
}

/** One finished load of a page: its sample and, when known, the request that held it up. */
export interface ThrottleSampled {
  sample: LoadSample;
  slowest?: SlowestRequest;
}

/** A slow load that had still not finished when the full time limit ran out. */
export interface ThrottleTimedOut {
  timedOutAfterMs: number;
  slowest?: SlowestRequest;
}

export interface ThrottlePassResult {
  outcomesByPage: Map<string, CheckOutcome[]>;
  coverageByPage: Map<string, CoverageEvent[]>;
  runCoverage: CoverageEvent[];
  pages: number;
}

export interface ThrottleLoopOptions {
  candidates: ThrottleCandidate[];
  profiles: ThrottleProfileId[];
  domainProfile: DomainProfile;
  deadlineAt: number;
  isCancelled: () => boolean;
  onProgress: (message: string) => void;
  /**
   * Loads the page once, on a fresh page or tab, normally (null) or on the given profile, and
   * returns null when it could not be inspected. Runtime specific: the companion holds responses
   * back in its own network handler, the in-browser scan uses CDP network emulation.
   */
  loadOnce: (
    candidate: ThrottleCandidate,
    profile: ThrottleProfileId | null
  ) => Promise<ThrottleSampled | ThrottleTimedOut | null>;
}

/**
 * Loads each candidate page once normally and once on each slow profile, then judges the slow load
 * against the normal one. Serial and bounded by page count and time. Both loads are measured the
 * same way, so the comparison does not depend on how the crawl itself happened to be timed.
 */
export async function runThrottleLoop(opts: ThrottleLoopOptions): Promise<ThrottlePassResult> {
  const result: ThrottlePassResult = {
    outcomesByPage: new Map(),
    coverageByPage: new Map(),
    runCoverage: [],
    pages: 0,
  };
  let stoppedForBudget = false;

  outer: for (const candidate of opts.candidates.slice(0, THROTTLE_MAX_PAGES)) {
    for (const profileId of opts.profiles) {
      if (opts.isCancelled()) break outer;
      if (Date.now() + MIN_PAIR_BUDGET_MS >= opts.deadlineAt) {
        stoppedForBudget = true;
        break outer;
      }
      opts.onProgress('Loading a page on a slow connection');
      result.pages += 1;
      const normal = await opts.loadOnce(candidate, null);
      const baseline = normal && 'sample' in normal ? normal : null;
      const slow = baseline ? await opts.loadOnce(candidate, profileId) : null;
      const throttled = slow && 'sample' in slow ? slow : null;
      const timedOut = slow && 'timedOutAfterMs' in slow ? slow : null;
      const evaluated = baseline
        ? evaluateThrottleRun({
            pageId: candidate.pageId,
            pageUrl: candidate.navigateUrl,
            failSeverity: opts.domainProfile.severityDefaults.SLOW_NETWORK,
            run: {
              profile: profileId,
              baseline: baseline.sample,
              throttled: throttled?.sample ?? null,
              slowest: throttled?.slowest,
              ...(timedOut ? { throttledTimeout: { afterMs: timedOut.timedOutAfterMs, slowest: timedOut.slowest } } : {}),
            },
          })
        : {
            outcomes: [] as CheckOutcome[],
            coverageEvents: [
              {
                code: 'throttling_skipped' as const,
                message: 'The page could not be loaded normally, so it was not compared on a slow connection',
                pageId: candidate.pageId,
                count: 1,
              },
            ],
          };
      const outcomes = result.outcomesByPage.get(candidate.pageId) ?? [];
      outcomes.push(...evaluated.outcomes);
      result.outcomesByPage.set(candidate.pageId, outcomes);
      if (evaluated.coverageEvents.length > 0) {
        const events = result.coverageByPage.get(candidate.pageId) ?? [];
        events.push(...evaluated.coverageEvents);
        result.coverageByPage.set(candidate.pageId, events);
      }
    }
  }

  if (stoppedForBudget) {
    result.runCoverage.push({
      code: 'throttling_skipped',
      message: `Slow-network test stopped after ${result.pages} pages because the time budget ran out`,
      count: 1,
    });
  }
  return result;
}
