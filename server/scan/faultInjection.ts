import type { BrowserContext, Page } from 'playwright';
import { evaluateFaultRun, type FaultException } from '../../src/scan/checks/faultEvaluator.ts';
import type { CheckOutcome, CoverageEvent, FaultKind } from '../../src/scan/contracts.ts';
import type { DomainProfile } from '../../src/scan/profiles/index.ts';
import {
  parseFirstStackFrame,
  sanitizeRuntimeErrorClass,
  sanitizeScanPath,
  sanitizeSourceLocation,
} from '../../src/scan/redact.ts';
import { collectResilienceProbe, type ResilienceProbe } from '../../src/scan/resilienceProbe.ts';
import type { installCrawlNetwork } from './crawlNetwork.ts';

type Navigate = Awaited<ReturnType<typeof installCrawlNetwork>>['navigate'];

export const MAX_FAULT_ENDPOINTS_PER_PAGE = 3;
export const MAX_FAULT_LOADS = 18;
/** Time a faulted load needs at minimum; below this the pass stops instead of starting a load. */
const MIN_LOAD_BUDGET_MS = 2500;

/** `origin + pathname`: the identity of an API call for matching, ignoring its query string. */
export function endpointKey(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    return `${u.origin}${u.pathname}`;
  } catch {
    return null;
  }
}

/** Same exception identity the runtime findings use, so baseline and faulted visits compare. */
export function describeException(
  err: { name?: string; stack?: string },
  pageOrigin: string | undefined
): FaultException & { key: string } {
  const errorClass = sanitizeRuntimeErrorClass(err.name ?? '');
  const frame = parseFirstStackFrame(err.stack);
  const where = frame ? sanitizeSourceLocation(frame, pageOrigin) : undefined;
  return { errorClass, where, key: `${errorClass}|${where ?? ''}` };
}

/** What the crawler remembers about a page so the fault pass can reload it later. */
export interface FaultCandidate {
  pageId: string;
  navigateUrl: string;
  /** Full URLs of first-party GET API calls the page made successfully. */
  endpointUrls: string[];
  baseline: ResilienceProbe;
  baselineExceptionKeys: ReadonlySet<string>;
}

export interface FaultPassOptions {
  context: BrowserContext;
  navigate: Navigate;
  candidates: FaultCandidate[];
  faults: FaultKind[];
  domainProfile: DomainProfile;
  deadlineAt: number;
  isCancelled: () => boolean;
  /** Lets the crawler attribute blocked requests on this page to the page's record. */
  onPageOpened: (page: Page, pageId: string) => void;
  onProgress: (message: string) => void;
}

export interface FaultPassResult {
  outcomesByPage: Map<string, CheckOutcome[]>;
  coverageByPage: Map<string, CoverageEvent[]>;
  runCoverage: CoverageEvent[];
  loads: number;
}

function pickEndpoints(urls: string[]): string[] {
  const seen = new Set<string>();
  const picked: string[] = [];
  for (const url of urls) {
    const key = endpointKey(url);
    if (!key) continue;
    // Dedupe on the redacted path so /api/items/1 and /api/items/2 count as one endpoint.
    const identity = sanitizeScanPath(new URL(url).pathname);
    if (seen.has(identity)) continue;
    seen.add(identity);
    picked.push(key);
    if (picked.length >= MAX_FAULT_ENDPOINTS_PER_PAGE) break;
  }
  return picked;
}

async function loadWithFault(
  opts: FaultPassOptions,
  candidate: FaultCandidate,
  key: string,
  kind: FaultKind
): Promise<{ faulted: ResilienceProbe | null; newExceptions: FaultException[] }> {
  const page = await opts.context.newPage();
  opts.onPageOpened(page, candidate.pageId);
  const seen: Array<FaultException & { key: string }> = [];
  let pageOrigin: string | undefined;
  try {
    pageOrigin = new URL(candidate.navigateUrl).origin;
  } catch {
    pageOrigin = undefined;
  }
  page.on('pageerror', (err) => seen.push(describeException(err, pageOrigin)));

  try {
    // Faulted requests are answered here and never reach the network. Everything else falls
    // through to the scan's own policy handler, which stays the only code that talks to the site.
    await page.route('**/*', async (route) => {
      const req = route.request();
      const method = req.method();
      const type = req.resourceType();
      if ((method === 'GET' || method === 'HEAD') && (type === 'xhr' || type === 'fetch') && endpointKey(req.url()) === key) {
        if (kind === 'network_error') {
          await route.abort('failed');
        } else if (kind === 'empty_body') {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '' });
        } else {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: '{"error":"injected fault"}',
          });
        }
        return;
      }
      await route.fallback();
    });

    const remaining = opts.deadlineAt - Date.now();
    const nav = await opts.navigate(page, candidate.navigateUrl, Math.min(4000, remaining));
    if (nav.kind !== 'loaded') return { faulted: null, newExceptions: [] };

    await page
      .waitForLoadState('networkidle', { timeout: Math.min(1500, Math.max(200, opts.deadlineAt - Date.now())) })
      .catch(() => {});
    await page.waitForTimeout(Math.min(300, Math.max(0, opts.deadlineAt - Date.now())));

    const faulted = await page.evaluate(collectResilienceProbe).catch(() => null);
    const fresh = new Map<string, FaultException>();
    for (const e of seen) {
      if (!candidate.baselineExceptionKeys.has(e.key) && !fresh.has(e.key)) {
        fresh.set(e.key, { errorClass: e.errorClass, where: e.where });
      }
    }
    return { faulted, newExceptions: [...fresh.values()] };
  } catch {
    return { faulted: null, newExceptions: [] };
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * Reloads each candidate page once per (endpoint, fault) with that one API failing, and judges the
 * result against the page's baseline visit. Serial, bounded by endpoint, load and time caps.
 */
export async function runFaultPass(opts: FaultPassOptions): Promise<FaultPassResult> {
  const result: FaultPassResult = {
    outcomesByPage: new Map(),
    coverageByPage: new Map(),
    runCoverage: [],
    loads: 0,
  };
  let stoppedForBudget = false;

  outer: for (const candidate of opts.candidates) {
    for (const key of pickEndpoints(candidate.endpointUrls)) {
      for (const kind of opts.faults) {
        if (opts.isCancelled()) break outer;
        if (result.loads >= MAX_FAULT_LOADS || Date.now() + MIN_LOAD_BUDGET_MS >= opts.deadlineAt) {
          stoppedForBudget = true;
          break outer;
        }
        const endpoint = `GET ${sanitizeScanPath(new URL(key).pathname)}`;
        opts.onProgress(`Simulating failure of ${endpoint}`);
        result.loads += 1;
        const { faulted, newExceptions } = await loadWithFault(opts, candidate, key, kind);
        const evaluated = evaluateFaultRun({
          pageId: candidate.pageId,
          pageUrl: candidate.navigateUrl,
          failSeverity: opts.domainProfile.severityDefaults.FAULT_HANDLING,
          run: { kind, endpoint, baseline: candidate.baseline, faulted, newExceptions },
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
