import type { BrowserContext, Page, Request } from 'playwright';
import { buildPageVitalsFromSnapshot } from '../../src/collector/stepVitalsWindow.ts';
import { VITALS_COLLECTOR_SNAPSHOT_KEY, type VitalsPageSnapshot } from '../../src/collector/vitalsCollector.ts';
import type { LoadSample, SlowestRequest } from '../../src/scan/checks/throttleEvaluator.ts';
import {
  THROTTLE_PROFILES,
  type ThrottleProfile,
  type ThrottleProfileId,
} from '../../src/scan/contracts.ts';
import type { DomainProfile } from '../../src/scan/profiles/index.ts';
import { collectResilienceProbe } from '../../src/scan/resilienceProbe.ts';
import {
  runThrottleLoop,
  type ThrottleCandidate,
  type ThrottlePassResult,
  type ThrottleSampled,
} from '../../src/scan/throttleLoop.ts';
import type { installCrawlNetwork } from './crawlNetwork.ts';

type Navigate = Awaited<ReturnType<typeof installCrawlNetwork>>['navigate'];

/** Longest a normal load may take to start and settle. */
const NORMAL_NAVIGATE_MS = 5000;
const NORMAL_SETTLE_MS = 2500;
/** Longest a throttled load may take. A page that is still busy at this point reports about this long. */
const THROTTLED_NAVIGATE_MS = 15_000;
const THROTTLED_SETTLE_MS = 12_000;

export type { ThrottleCandidate, ThrottlePassResult };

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

/**
 * One fresh page load, timed from navigation start until the network settles. Under a profile the
 * response delay comes from the scan's own network handler and the CPU slowdown from CDP; both are
 * lifted before the page is probed, so the probe itself is not slowed down.
 */
async function loadOnce(
  opts: ThrottlePassOptions,
  candidate: ThrottleCandidate,
  profile: ThrottleProfile | null
): Promise<ThrottleSampled | null> {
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

/** Runs the slow-connection pass in the companion's Chromium; see `runThrottleLoop` for the rules. */
export function runThrottlePass(opts: ThrottlePassOptions): Promise<ThrottlePassResult> {
  return runThrottleLoop({
    candidates: opts.candidates,
    profiles: opts.profiles,
    domainProfile: opts.domainProfile,
    deadlineAt: opts.deadlineAt,
    isCancelled: opts.isCancelled,
    onProgress: opts.onProgress,
    loadOnce: (candidate, profileId) => loadOnce(opts, candidate, profileId ? THROTTLE_PROFILES[profileId] : null),
  });
}
