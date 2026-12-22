import { evaluateFaultRun, type FaultException } from './checks/faultEvaluator';
import type { CheckOutcome, CoverageEvent, FaultKind } from './contracts';
import type { DomainProfile } from './profiles';
import { sanitizeScanPath } from './redact';
import type { ResilienceProbe } from './resilienceProbe';

export const MAX_FAULT_ENDPOINTS_PER_PAGE = 3;
export const MAX_FAULT_LOADS = 18;
/** Time a faulted load needs at minimum; below this the pass stops instead of starting a load. */
export const MIN_FAULT_LOAD_BUDGET_MS = 2500;

/** `origin + pathname`: the identity of an API call for matching, ignoring its query string. */
export function endpointKey(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
}

/** At most 3 distinct endpoints, deduplicated on the redacted path so /api/items/1 and /2 count once. */
export function pickEndpoints(urls: string[]): string[] {
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const url of urls) {
    const key = endpointKey(url);
    if (!key) continue;
    const identity = sanitizeScanPath(new URL(url).pathname);
    if (seen.has(identity)) continue;
    seen.add(identity);
    picked.push(key);
    if (picked.length >= MAX_FAULT_ENDPOINTS_PER_PAGE) break;
  }
  return picked;
}

export interface FaultCandidate {
  pageId: string;
  navigateUrl: string;
}

/** What a normal visit to a page showed, to compare faulted visits with. */
export interface FaultBaseline {
  /** Full URLs of first-party GET API calls the page made successfully. */
  endpointUrls: string[];
  baseline: ResilienceProbe;
  baselineExceptionKeys: ReadonlySet<string>;
}

export interface FaultLoad {
  /** Null when the page could not be inspected while the fault was active. */
  faulted: ResilienceProbe | null;
  newExceptions: FaultException[];
  /** Requests to the endpoint that were answered with the fault during this load. */
  faultedRequests: number;
}

export interface FaultPassResult {
  outcomesByPage: Map<string, CheckOutcome[]>;
  coverageByPage: Map<string, CoverageEvent[]>;
  runCoverage: CoverageEvent[];
  loads: number;
}

export interface FaultLoopOptions<C extends FaultCandidate> {
  candidates: C[];
  faults: FaultKind[];
  domainProfile: DomainProfile;
  deadlineAt: number;
  isCancelled: () => boolean;
  onProgress: (message: string) => void;
  /** What a normal visit showed. The companion remembers it from the crawl; the in-browser scan loads the page. */
  baselineFor: (candidate: C) => Promise<FaultBaseline | null>;
  /** Loads the page once with one API failing in the given way, on a fresh page or tab. */
  loadFaulted: (candidate: C, baseline: FaultBaseline, endpointKey: string, kind: FaultKind) => Promise<FaultLoad>;
}

/**
 * Reloads each candidate page once per (endpoint, fault) with that one API failing, and judges the
 * result against the page's baseline visit. Serial, bounded by endpoint, load and time caps.
 */
export async function runFaultLoop<C extends FaultCandidate>(opts: FaultLoopOptions<C>): Promise<FaultPassResult> {
  const result: FaultPassResult = {
    outcomesByPage: new Map(),
    coverageByPage: new Map(),
    runCoverage: [],
    loads: 0,
  };
  let stoppedForBudget = false;

  outer: for (const candidate of opts.candidates) {
    if (opts.isCancelled()) break;
    if (Date.now() + MIN_FAULT_LOAD_BUDGET_MS >= opts.deadlineAt) {
      stoppedForBudget = true;
      break;
    }
    const baseline = await opts.baselineFor(candidate);
    if (!baseline) continue;
    for (const key of pickEndpoints(baseline.endpointUrls)) {
      for (const kind of opts.faults) {
        if (opts.isCancelled()) break outer;
        if (result.loads >= MAX_FAULT_LOADS || Date.now() + MIN_FAULT_LOAD_BUDGET_MS >= opts.deadlineAt) {
          stoppedForBudget = true;
          break outer;
        }
        const endpoint = `GET ${sanitizeScanPath(new URL(key).pathname)}`;
        opts.onProgress(`Simulating failure of ${endpoint}`);
        result.loads += 1;
        const { faulted, newExceptions, faultedRequests } = await opts.loadFaulted(candidate, baseline, key, kind);
        const evaluated = evaluateFaultRun({
          pageId: candidate.pageId,
          pageUrl: candidate.navigateUrl,
          failSeverity: opts.domainProfile.severityDefaults.FAULT_HANDLING,
          run: { kind, endpoint, baseline: baseline.baseline, faulted, newExceptions, faultedRequests },
        });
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
  }

  if (stoppedForBudget) {
    result.runCoverage.push({
      code: 'resilience_skipped',
      message: `Failure simulation stopped at ${result.loads} page loads because the time or load budget ran out`,
      count: 1,
    });
  }
  return result;
}
