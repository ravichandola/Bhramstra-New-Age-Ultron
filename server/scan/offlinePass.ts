import type { BrowserContext, Page } from 'playwright';
import type { OfflineRun } from '../../src/scan/checks/offlineEvaluator.ts';
import type { FaultException } from '../../src/scan/checks/faultEvaluator.ts';
import { OFFLINE_OBSERVE_MS } from '../../src/scan/contracts.ts';
import type { DomainProfile as Profile } from '../../src/scan/profiles/index.ts';
import { collectResilienceProbe } from '../../src/scan/resilienceProbe.ts';
import { runOfflineLoop, type OfflineCandidate, type OfflinePassResult } from '../../src/scan/offlineLoop.ts';
import type { installCrawlNetwork } from './crawlNetwork.ts';
import { describeException } from './faultInjection.ts';

type Navigate = Awaited<ReturnType<typeof installCrawlNetwork>>['navigate'];

const NAVIGATE_MS = 5000;
const SETTLE_MS = 2500;
/** Time to leave for inspecting the page after the watch period. */
const INSPECT_RESERVE_MS = 500;

export type { OfflineCandidate, OfflinePassResult };

export interface OfflinePassOptions {
  context: BrowserContext;
  navigate: Navigate;
  /** Makes the scan's own network handler refuse every request (see crawlNetwork.ts). */
  setOffline: (on: boolean) => void;
  candidates: OfflineCandidate[];
  domainProfile: Profile;
  deadlineAt: number;
  isCancelled: () => boolean;
  /** Lets the crawler attribute blocked requests on this page to the page's record. */
  onPageOpened: (page: Page, pageId: string) => void;
  onProgress: (message: string) => void;
}

/**
 * Loads the page normally, then cuts the connection and watches it for a few seconds. Two things
 * go offline: the scan's network handler refuses every request, and Chromium is told it is offline
 * so `navigator.onLine` and the page's `offline` event behave as they would for a real user.
 * Exceptions already seen before the cut are ignored, so only what the lost connection caused counts.
 */
async function checkOnce(opts: OfflinePassOptions, candidate: OfflineCandidate): Promise<OfflineRun | null> {
  const page = await opts.context.newPage();
  opts.onPageOpened(page, candidate.pageId);
  const seen: Array<FaultException & { key: string; at: number }> = [];
  let pageOrigin: string | undefined;
  try {
    pageOrigin = new URL(candidate.navigateUrl).origin;
  } catch {
    pageOrigin = undefined;
  }
  page.on('pageerror', (err) => seen.push({ ...describeException(err, pageOrigin), at: Date.now() }));

  const restore = async () => {
    opts.setOffline(false);
    await opts.context.setOffline(false).catch(() => {});
  };

  try {
    const remaining = () => opts.deadlineAt - Date.now();
    const nav = await opts.navigate(page, candidate.navigateUrl, Math.min(NAVIGATE_MS, remaining()));
    if (nav.kind !== 'loaded') return null;
    await page.waitForLoadState('networkidle', { timeout: Math.max(200, Math.min(SETTLE_MS, remaining())) }).catch(() => {});

    const before = await page.evaluate(collectResilienceProbe).catch(() => null);
    if (!before) return null;

    const cutAt = Date.now();
    opts.setOffline(true);
    await opts.context.setOffline(true);
    await page.waitForTimeout(Math.max(0, Math.min(OFFLINE_OBSERVE_MS, remaining() - INSPECT_RESERVE_MS)));
    const after = await page.evaluate(collectResilienceProbe).catch(() => null);

    const knownBefore = new Set(seen.filter((e) => e.at < cutAt).map((e) => e.key));
    const fresh = new Map<string, FaultException>();
    for (const e of seen) {
      if (e.at >= cutAt && !knownBefore.has(e.key) && !fresh.has(e.key)) {
        fresh.set(e.key, { errorClass: e.errorClass, where: e.where });
      }
    }
    return { before, after, newExceptions: [...fresh.values()] };
  } catch {
    return null;
  } finally {
    await restore();
    await page.close().catch(() => {});
  }
}

/** Runs the connection-loss pass in the companion's Chromium; see `runOfflineLoop` for the rules. */
export function runOfflinePass(opts: OfflinePassOptions): Promise<OfflinePassResult> {
  return runOfflineLoop({
    candidates: opts.candidates,
    domainProfile: opts.domainProfile,
    deadlineAt: opts.deadlineAt,
    isCancelled: opts.isCancelled,
    onProgress: opts.onProgress,
    checkOnce: (candidate) => checkOnce(opts, candidate),
  });
}
