import { buildPageVitalsFromSnapshot } from '../collector/stepVitalsWindow';
import type { VitalsPageSnapshot } from '../collector/vitalsCollector';
import type { CdpTransport } from './cdp/transport';
import { trySend } from './cdp/transport';
import type { LoadSample, SlowestRequest } from './checks/throttleEvaluator';
import { THROTTLE_LOAD_LIMIT_MS, THROTTLE_PROFILES } from './contracts';
import { collectResilienceProbe } from './resilienceProbe';
import {
  runThrottleLoop,
  type ThrottleCandidate,
  type ThrottleLoopOptions,
  type ThrottlePassResult,
  type ThrottleSampled,
  type ThrottleTimedOut,
} from './throttleLoop';

/** Longest a normal load may take to finish. */
const NORMAL_LOAD_MS = 5000;
/** Longest a throttled load may take. A page that has not finished by then is reported as slow. */
const THROTTLED_LOAD_MS = THROTTLE_LOAD_LIMIT_MS;

export interface BrowserThrottleDeps {
  tabId: number;
  transport: CdpTransport;
  signal: AbortSignal;
  /** Navigates the crawler tab and waits for it to finish loading. */
  loadTab: (url: string, timeoutMs: number) => Promise<'loaded' | 'timeout' | 'cancelled'>;
  /** Reads the Web Vitals collector's snapshot from the tab. */
  captureVitals: () => Promise<VitalsPageSnapshot | null>;
  deadlineAt: number;
}

/** Network and CPU settings that make the crawler tab behave as it normally does. */
async function liftThrottle(transport: CdpTransport): Promise<void> {
  await trySend(transport, 'Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  await trySend(transport, 'Emulation.setCPUThrottlingRate', { rate: 1 });
  await trySend(transport, 'Network.setCacheDisabled', { cacheDisabled: false });
}

/**
 * One load of the crawler tab, timed from navigation start until the tab reports it has finished
 * loading. The browser's own network stack is slowed with CDP (verified on `chrome.debugger`), and
 * the HTTP cache is off for both loads so a warm cache cannot make the slow load look fast. The
 * slowdown is lifted before the page is probed, so the probe itself is not slowed down.
 */
async function loadOnceInTab(
  deps: BrowserThrottleDeps,
  candidate: ThrottleCandidate,
  profileId: keyof typeof THROTTLE_PROFILES | null
): Promise<ThrottleSampled | ThrottleTimedOut | null> {
  const { transport } = deps;
  const starts = new Map<string, { url: string; at: number }>();
  const finished: Array<{ url: string; ms: number; bytes: number }> = [];

  const onSent = (params: unknown) => {
    const p = params as { requestId?: string; request?: { url?: string } };
    if (p.requestId && p.request?.url && !p.request.url.startsWith('data:')) {
      starts.set(p.requestId, { url: p.request.url, at: Date.now() });
    }
  };
  const onDone = (params: unknown) => {
    const p = params as { requestId?: string; encodedDataLength?: number };
    const began = p.requestId ? starts.get(p.requestId) : undefined;
    if (!p.requestId || !began) return;
    starts.delete(p.requestId);
    finished.push({ url: began.url, ms: Date.now() - began.at, bytes: Math.max(0, p.encodedDataLength ?? 0) });
  };
  const onFailed = (params: unknown) => {
    const p = params as { requestId?: string };
    if (p.requestId) starts.delete(p.requestId);
  };

  try {
    await trySend(transport, 'Network.enable');
    await trySend(transport, 'Network.setCacheDisabled', { cacheDisabled: true });
    transport.on('Network.requestWillBeSent', onSent);
    transport.on('Network.loadingFinished', onDone);
    transport.on('Network.loadingFailed', onFailed);

    if (profileId) {
      const profile = THROTTLE_PROFILES[profileId];
      const networkOk = await trySend(transport, 'Network.emulateNetworkConditions', {
        offline: false,
        latency: profile.latencyMs,
        downloadThroughput: profile.throughputBytesPerSecond,
        uploadThroughput: profile.throughputBytesPerSecond,
      });
      const cpuOk = await trySend(transport, 'Emulation.setCPUThrottlingRate', { rate: profile.cpuSlowdown });
      // A throttled load that was not actually throttled would pass everything; skip instead.
      if (!networkOk || !cpuOk) return null;
    }

    const startedLoad = Date.now();
    const loadLimit = Math.min(profileId ? THROTTLED_LOAD_MS : NORMAL_LOAD_MS, Math.max(800, deps.deadlineAt - Date.now()));
    const outcome = await deps.loadTab(candidate.navigateUrl, loadLimit);
    if (outcome === 'timeout' && profileId && loadLimit >= THROTTLED_LOAD_MS) {
      // The slow load never finished within the full limit: that is a result, not a gap.
      const stuck = [...starts.values()].sort((a, b) => a.at - b.at)[0];
      return { timedOutAfterMs: Date.now() - startedLoad, slowest: stuck ? { url: stuck.url, unfinished: true } : undefined };
    }
    if (outcome !== 'loaded') return null;
    const loadMs = Date.now() - startedLoad;
    // Requests still running at this point were not part of what the tab waited for.
    const unfinished = [...starts.values()].sort((a, b) => a.at - b.at)[0];

    await liftThrottle(transport);

    const probeResults = await chrome.scripting
      .executeScript({ target: { tabId: deps.tabId, frameIds: [0] }, func: collectResilienceProbe })
      .catch(() => null);
    const probe = probeResults?.[0]?.result ?? null;
    if (!probe) return null;
    const cls = buildPageVitalsFromSnapshot(candidate.pageId, candidate.navigateUrl, await deps.captureVitals())?.cls;

    const sample: LoadSample = {
      loadMs,
      probe,
      ...(cls && typeof cls.value === 'number' ? { cls: cls.value } : {}),
      ...(cls?.attribution?.largestShiftTarget ? { shiftTarget: cls.attribution.largestShiftTarget } : {}),
    };
    const worst = finished.sort((a, b) => b.ms - a.ms)[0];
    let slowest: SlowestRequest | undefined;
    if (unfinished) slowest = { url: unfinished.url, unfinished: true };
    else if (worst) slowest = { url: worst.url, bytes: worst.bytes };
    return { sample, slowest };
  } catch {
    return null;
  } finally {
    transport.off('Network.requestWillBeSent', onSent);
    transport.off('Network.loadingFinished', onDone);
    transport.off('Network.loadingFailed', onFailed);
    await liftThrottle(transport);
  }
}

/** Runs the slow-connection pass in the crawler tab; see `runThrottleLoop` for the rules. */
export function runBrowserThrottlePass(
  deps: BrowserThrottleDeps,
  opts: Omit<ThrottleLoopOptions, 'loadOnce'>
): Promise<ThrottlePassResult> {
  return runThrottleLoop({ ...opts, loadOnce: (candidate, profileId) => loadOnceInTab(deps, candidate, profileId) });
}
