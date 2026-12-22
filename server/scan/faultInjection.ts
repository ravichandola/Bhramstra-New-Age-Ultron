import type { BrowserContext, Page } from 'playwright';
import type { FaultException } from '../../src/scan/checks/faultEvaluator.ts';
import type { FaultKind } from '../../src/scan/contracts.ts';
import {
  endpointKey,
  runFaultLoop,
  type FaultBaseline,
  type FaultLoad,
  type FaultPassResult,
} from '../../src/scan/faultLoop.ts';
import type { DomainProfile } from '../../src/scan/profiles/index.ts';
import {
  parseFirstStackFrame,
  sanitizeRuntimeErrorClass,
  sanitizeSourceLocation,
} from '../../src/scan/redact.ts';
import { collectResilienceProbe, type ResilienceProbe } from '../../src/scan/resilienceProbe.ts';
import type { installCrawlNetwork } from './crawlNetwork.ts';

type Navigate = Awaited<ReturnType<typeof installCrawlNetwork>>['navigate'];

export { endpointKey };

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

export type { FaultPassResult };

/** How long a faulted load waits for an API the page calls late, the probe margin it leaves, and post-fault settle time. */
const LATE_CALL_WAIT_MS = 2500;
const FAULT_PROBE_RESERVE_MS = 1000;
const POST_FAULT_SETTLE_MS = 800;

async function loadWithFault(
  opts: FaultPassOptions,
  candidate: FaultCandidate,
  key: string,
  kind: FaultKind
): Promise<FaultLoad> {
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
  let faultedRequests = 0;
  let lastFaultAt: number | null = null;

  try {
    // Faulted requests are answered here and never reach the network. Everything else falls
    // through to the scan's own policy handler, which stays the only code that talks to the site.
    await page.route('**/*', async (route) => {
      const req = route.request();
      const method = req.method();
      const type = req.resourceType();
      if ((method === 'GET' || method === 'HEAD') && (type === 'xhr' || type === 'fetch') && endpointKey(req.url()) === key) {
        faultedRequests += 1;
        lastFaultAt = Date.now();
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
    if (nav.kind !== 'loaded') return { faulted: null, newExceptions: [], faultedRequests };

    await page
      .waitForLoadState('networkidle', { timeout: Math.min(1500, Math.max(200, opts.deadlineAt - Date.now())) })
      .catch(() => {});
    await page.waitForTimeout(Math.min(300, Math.max(0, opts.deadlineAt - Date.now())));
    if (faultedRequests === 0 && !opts.isCancelled()) {
      // An API called late in the crawl would otherwise be judged before its fault happens: a pass for nothing.
      const until = Date.now() + Math.min(LATE_CALL_WAIT_MS, Math.max(0, opts.deadlineAt - Date.now() - FAULT_PROBE_RESERVE_MS));
      while (faultedRequests === 0 && Date.now() < until && !opts.isCancelled()) await page.waitForTimeout(200);
    }
    if (lastFaultAt !== null && !opts.isCancelled()) {
      // Ensure a full settle window after the fault fired, even when it arrived near the end of the initial wait.
      const settleLeft = POST_FAULT_SETTLE_MS - (Date.now() - lastFaultAt);
      const budgetLeft = opts.deadlineAt - Date.now();
      if (settleLeft > 0 && budgetLeft > 0) await page.waitForTimeout(Math.min(settleLeft, budgetLeft));
    }

    const faulted = await page.evaluate(collectResilienceProbe).catch(() => null);
    const fresh = new Map<string, FaultException>();
    for (const e of seen) {
      if (!candidate.baselineExceptionKeys.has(e.key) && !fresh.has(e.key)) {
        fresh.set(e.key, { errorClass: e.errorClass, where: e.where });
      }
    }
    return { faulted, newExceptions: [...fresh.values()], faultedRequests };
  } catch {
    return { faulted: null, newExceptions: [], faultedRequests };
  } finally {
    await page.close().catch(() => {});
  }
}

/** Runs the failure pass in the companion's Chromium; see `runFaultLoop` for the rules. */
export function runFaultPass(opts: FaultPassOptions): Promise<FaultPassResult> {
  return runFaultLoop({
    candidates: opts.candidates,
    faults: opts.faults,
    domainProfile: opts.domainProfile,
    deadlineAt: opts.deadlineAt,
    isCancelled: opts.isCancelled,
    onProgress: opts.onProgress,
    baselineFor: async (candidate): Promise<FaultBaseline> => candidate,
    loadFaulted: (candidate, _baseline, key, kind) => loadWithFault(opts, candidate, key, kind),
  });
}
