import type { BrowserContext, Page, Request } from 'playwright';
import { buildPageVitalsFromSnapshot } from '../../src/collector/stepVitalsWindow.ts';
import { VITALS_COLLECTOR_SNAPSHOT_KEY, type VitalsPageSnapshot } from '../../src/collector/vitalsCollector.ts';
import {
  evaluateThrottleRun,
  type LoadSample,
  type SlowestRequest,
} from '../../src/scan/checks/throttleEvaluator.ts';
import {
  THROTTLE_MAX_PAGES,
  THROTTLE_PROFILES,
  type CheckOutcome,
  type CoverageEvent,
  type ThrottleProfile,
  type ThrottleProfileId,
} from '../../src/scan/contracts.ts';
import type { DomainProfile } from '../../src/scan/profiles/index.ts';
import { collectResilienceProbe } from '../../src/scan/resilienceProbe.ts';
import type { installCrawlNetwork } from './crawlNetwork.ts';

type Navigate = Awaited<ReturnType<typeof installCrawlNetwork>>['navigate'];

/** Time one normal-plus-throttled pair needs at minimum; below this the pass stops instead of starting one. */
const MIN_PAIR_BUDGET_MS = 5000;
/** Longest a normal load may take to start and settle. */
const NORMAL_NAVIGATE_MS = 5000;
const NORMAL_SETTLE_MS = 2500;
/** Longest a throttled load may take. A page that is still busy at this point reports about this long. */
const THROTTLED_NAVIGATE_MS = 15_000;
const THROTTLED_SETTLE_MS = 12_000;

/** What the crawler remembers about a page so the pass can reload it later. */
export interface ThrottleCandidate {
  pageId: string;
  navigateUrl: string;
}

export interface ThrottlePassOptions {
  context: BrowserContext;
  navigate: Navigate;
  /** Starts or stops holding responses back like a slow link (see networkShaper.ts). */
  setNetworkShaping: (profile: ThrottleProfile | null) => void;
  candidates: ThrottleCandidate[];
  profiles: ThrottleProfileId[];
  domainProfile: DomainProfile;
  deadlineAt: number;
  isCancelled: () => boolean;
  /** Lets the crawler attribute blocked requests on this page to the page's record. */
  onPageOpened: (page: Page, pageId: string) => void;
  onProgress: (message: string) => void;
}

export interface ThrottlePassResult {
  outcomesByPage: Map<string, CheckOutcome[]>;
  coverageByPage: Map<string, CoverageEvent[]>;
  runCoverage: CoverageEvent[];
  pages: number;
}

interface Sampled {
  sample: LoadSample;
  slowest?: SlowestRequest;
}

/**
 * One fresh page load, timed from navigation start until the network settles. Under a profile the
 * response delay comes from the scan's own network handler and the CPU slowdown from CDP; both are
 * lifted before the page is probed, so the probe itself is not slowed down.
 */
async function loadOnce(
  opts: ThrottlePassOptions,
  candidate: ThrottleCandidate,
  profile: ThrottleProfile | null
): Promise<Sampled | null> {
  const page = await opts.context.newPage();
  opts.onPageOpened(page, candidate.pageId);

  const startedAt = new WeakMap<Request, number>();
  const inFlight = new Set<Request>();
  let longest: { request: Request; ms: number } | null = null;
  page.on('request', (req) => {
    startedAt.set(req, Date.now());
    inFlight.add(req);
  });
  page.on('requestfailed', (req) => inFlight.delete(req));
  page.on('requestfinished', (req) => {
    inFlight.delete(req);
    const began = startedAt.get(req);
    if (began === undefined) return;
    const ms = Date.now() - began;
    if (!longest || ms > longest.ms) longest = { request: req, ms };
  });

  const lift = async (cdp: Awaited<ReturnType<BrowserContext['newCDPSession']>> | null) => {
    opts.setNetworkShaping(null);
    if (cdp) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
  };

  let cdp: Awaited<ReturnType<BrowserContext['newCDPSession']>> | null = null;
  try {
    if (profile) {
      cdp = await opts.context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuSlowdown });
      opts.setNetworkShaping(profile);
    }
    const remaining = () => opts.deadlineAt - Date.now();
    const startedLoad = Date.now();
    const nav = await opts.navigate(
      page,
      candidate.navigateUrl,
      Math.min(profile ? THROTTLED_NAVIGATE_MS : NORMAL_NAVIGATE_MS, remaining())
    );
    if (nav.kind !== 'loaded') return null;

    const settleCap = profile ? THROTTLED_SETTLE_MS : NORMAL_SETTLE_MS;
    await page
      .waitForLoadState('networkidle', { timeout: Math.max(200, Math.min(settleCap, remaining())) })
      .catch(() => {});
    const loadMs = Date.now() - startedLoad;

    await lift(cdp);
    cdp = null;

    const probe = await page.evaluate(collectResilienceProbe).catch(() => null);
    if (!probe) return null;
    const snapshot = (await page
      .evaluate((key: string) => {
        const win = window as unknown as Record<string, unknown>;
        const flusher = win.__bhramastraFlushVitals;
        return typeof flusher === 'function' ? (flusher as () => unknown)() : (win[key] ?? null);
      }, VITALS_COLLECTOR_SNAPSHOT_KEY)
      .catch(() => null)) as VitalsPageSnapshot | null;
    const cls = buildPageVitalsFromSnapshot(candidate.pageId, candidate.navigateUrl, snapshot)?.cls;

    const sample: LoadSample = {
      loadMs,
      probe,
      ...(cls && typeof cls.value === 'number' ? { cls: cls.value } : {}),
      ...(cls?.attribution?.largestShiftTarget ? { shiftTarget: cls.attribution.largestShiftTarget } : {}),
    };
    let slowest: SlowestRequest | undefined;
    const worst = longest as { request: Request; ms: number } | null;
    // A request still running when the scan stopped waiting is the best explanation for a slow page.
    const unfinished = [...inFlight].sort((a, b) => (startedAt.get(a) ?? 0) - (startedAt.get(b) ?? 0))[0];
    if (unfinished) {
      slowest = { url: unfinished.url(), unfinished: true };
    } else if (worst) {
      const sizes = await worst.request.sizes().catch(() => null);
      slowest = { url: worst.request.url(), bytes: sizes?.responseBodySize ?? 0 };
    }
    return { sample, slowest };
  } catch {
    return null;
  } finally {
    await lift(cdp);
    await page.close().catch(() => {});
  }
}

/**
 * Loads each candidate page once normally and once on each slow profile, then judges the slow load
 * against the normal one. Serial and bounded by page count and time. Both loads are measured the
 * same way, so the comparison does not depend on how the crawl itself happened to be timed.
 */
export async function runThrottlePass(opts: ThrottlePassOptions): Promise<ThrottlePassResult> {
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
      const baseline = await loadOnce(opts, candidate, null);
      const throttled = baseline ? await loadOnce(opts, candidate, THROTTLE_PROFILES[profileId]) : null;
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
