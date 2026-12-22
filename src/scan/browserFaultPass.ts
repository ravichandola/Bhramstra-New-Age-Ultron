import { describeCdpException, type RuntimeExceptionParams } from './cdp/runtimeException';
import { trySend, type CdpTransport } from './cdp/transport';
import type { FaultException } from './checks/faultEvaluator';
import type { FaultKind } from './contracts';
import {
  endpointKey,
  runFaultLoop,
  type FaultBaseline,
  type FaultCandidate,
  type FaultLoad,
  type FaultLoopOptions,
  type FaultPassResult,
} from './faultLoop';
import { collectResilienceProbe, type ResilienceProbe } from './resilienceProbe';

const LOAD_MS = 5000;
/** The tab has no "network is quiet" signal, so give late scripts a moment after the load event. */
const SETTLE_MS = 800;
/** Single-page apps call their API after their script runs; if none was seen, wait this long (bounded). */
const DISCOVERY_WAIT_MS = 2500;
/** Budget left for the faulted loads that follow; discovery never eats into it. */
const RESERVE_MS = 8000;
/** Margin left for the final DOM probe when a faulted load itself waits for a late call. */
const FAULT_PROBE_RESERVE_MS = 1000;
/** Pages that get a baseline load here (the in-browser scan has no baseline from the crawl). */
export const BROWSER_FAULT_MAX_PAGES = 5;

export interface BrowserFaultDeps {
  tabId: number;
  transport: CdpTransport;
  /** Navigates the crawler tab and waits for it to finish loading. */
  loadTab: (url: string, timeoutMs: number) => Promise<'loaded' | 'timeout' | 'cancelled'>;
  /** Whether a request URL belongs to the approved target (third-party calls are never faulted). */
  isApproved: (url: string) => boolean;
  deadlineAt: number;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

async function probeTab(tabId: number): Promise<ResilienceProbe | null> {
  const results = await chrome.scripting
    .executeScript({ target: { tabId, frameIds: [0] }, func: collectResilienceProbe })
    .catch(() => null);
  return (results?.[0]?.result as ResilienceProbe | undefined) ?? null;
}

const originOf = (url: string): string | undefined => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/** `*`, `?` and `\` are wildcards or escapes in a CDP URL pattern. */
const escapePattern = (value: string): string => value.replace(/[\\*?]/g, (c) => `\\${c}`);

const FAULT_BODY = btoa('{"error":"injected fault"}');

/**
 * Loads the crawler tab once normally and records what it showed: first-party GET API calls that
 * succeeded, a probe of the page, and the exceptions it already throws. A single-page app that calls
 * its API late gets a bounded extra wait.
 */
async function baselineInTab(deps: BrowserFaultDeps, candidate: FaultCandidate): Promise<FaultBaseline | null> {
  const { transport } = deps;
  const pending = new Map<string, string>();
  const endpointUrls: string[] = [];
  const keys = new Set<string>();
  const pageOrigin = originOf(candidate.navigateUrl);

  const onSent = (params: unknown) => {
    const p = params as { requestId?: string; type?: string; request?: { url?: string; method?: string } };
    if (p.requestId && p.request?.url && p.request.method === 'GET' && (p.type === 'XHR' || p.type === 'Fetch')) {
      pending.set(p.requestId, p.request.url);
    }
  };
  const onResponse = (params: unknown) => {
    const p = params as { requestId?: string; response?: { status?: number } };
    const url = p.requestId ? pending.get(p.requestId) : undefined;
    const status = p.response?.status ?? 0;
    if (url && status >= 200 && status < 300 && deps.isApproved(url)) endpointUrls.push(url);
  };
  const onException = (params: unknown) => keys.add(describeCdpException(params as RuntimeExceptionParams, pageOrigin).key);

  try {
    await trySend(transport, 'Network.enable');
    await trySend(transport, 'Runtime.enable');
    transport.on('Network.requestWillBeSent', onSent);
    transport.on('Network.responseReceived', onResponse);
    transport.on('Runtime.exceptionThrown', onException);

    const outcome = await deps.loadTab(candidate.navigateUrl, Math.min(LOAD_MS, Math.max(800, deps.deadlineAt - Date.now())));
    if (outcome !== 'loaded') return null;
    await sleep(Math.min(SETTLE_MS, deps.deadlineAt - Date.now()));
    if (endpointUrls.length === 0) {
      const spare = deps.deadlineAt - Date.now() - RESERVE_MS;
      const until = Date.now() + Math.min(DISCOVERY_WAIT_MS, Math.max(0, spare));
      while (endpointUrls.length === 0 && Date.now() < until) await sleep(200);
    }
    const baseline = await probeTab(deps.tabId);
    if (!baseline) return null;
    return { endpointUrls: [...endpointUrls], baseline, baselineExceptionKeys: new Set(keys) };
  } catch {
    return null;
  } finally {
    transport.off('Network.requestWillBeSent', onSent);
    transport.off('Network.responseReceived', onResponse);
    transport.off('Runtime.exceptionThrown', onException);
  }
}

/**
 * Loads the crawler tab with one API failing. `Fetch` intercepts only that endpoint's XHR and fetch
 * requests, and each one is answered here (HTTP 500, a network failure, or an empty 200), so a
 * faulted request never reaches the site and the scan stays read-only.
 */
async function loadFaultedInTab(
  deps: BrowserFaultDeps,
  candidate: FaultCandidate,
  baseline: FaultBaseline,
  key: string,
  kind: FaultKind,
  isCancelled: () => boolean
): Promise<FaultLoad> {
  const { transport } = deps;
  const seen: Array<FaultException & { key: string }> = [];
  const pageOrigin = originOf(candidate.navigateUrl);
  let faultedRequests = 0;
  let lastFaultAt: number | null = null;

  const onPaused = (params: unknown) => {
    const p = params as { requestId?: string; request?: { url?: string; method?: string } };
    if (!p.requestId) return;
    const matches = p.request?.method === 'GET' && endpointKey(p.request.url ?? '') === key;
    if (matches) {
      faultedRequests += 1;
      lastFaultAt = Date.now();
    }
    if (!matches) {
      void trySend(transport, 'Fetch.continueRequest', { requestId: p.requestId });
    } else if (kind === 'network_error') {
      void trySend(transport, 'Fetch.failRequest', { requestId: p.requestId, errorReason: 'Failed' });
    } else {
      void trySend(transport, 'Fetch.fulfillRequest', {
        requestId: p.requestId,
        responseCode: kind === 'empty_body' ? 200 : 500,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: kind === 'empty_body' ? '' : FAULT_BODY,
      });
    }
  };
  const onException = (params: unknown) => seen.push(describeCdpException(params as RuntimeExceptionParams, pageOrigin));

  try {
    await trySend(transport, 'Runtime.enable');
    transport.on('Fetch.requestPaused', onPaused);
    transport.on('Runtime.exceptionThrown', onException);
    const pattern = `${escapePattern(key)}*`;
    // If the fault cannot be installed, nothing was tested; report that instead of a pass.
    const enabled = await trySend(transport, 'Fetch.enable', {
      patterns: [
        { urlPattern: pattern, resourceType: 'XHR', requestStage: 'Request' },
        { urlPattern: pattern, resourceType: 'Fetch', requestStage: 'Request' },
      ],
    });
    if (!enabled) return { faulted: null, newExceptions: [], faultedRequests };

    const outcome = await deps.loadTab(candidate.navigateUrl, Math.min(LOAD_MS, Math.max(800, deps.deadlineAt - Date.now())));
    if (outcome !== 'loaded') return { faulted: null, newExceptions: [], faultedRequests };
    await sleep(Math.min(SETTLE_MS, deps.deadlineAt - Date.now()));
    if (faultedRequests === 0 && !isCancelled()) {
      // The baseline waited for a late API call; without the same wait the page is judged before the fault happens.
      const spare = deps.deadlineAt - Date.now() - FAULT_PROBE_RESERVE_MS;
      const until = Date.now() + Math.min(DISCOVERY_WAIT_MS, Math.max(0, spare));
      while (faultedRequests === 0 && Date.now() < until && !isCancelled()) await sleep(200);
    }
    if (lastFaultAt !== null && !isCancelled()) {
      // Ensure a full settle window after the fault fired, even when it arrived near the end of the initial wait.
      const settleLeft = SETTLE_MS - (Date.now() - lastFaultAt);
      const budgetLeft = deps.deadlineAt - Date.now();
      if (settleLeft > 0 && budgetLeft > 0) await sleep(Math.min(settleLeft, budgetLeft));
    }
    const faulted = await probeTab(deps.tabId);

    const fresh = new Map<string, FaultException>();
    for (const e of seen) {
      if (!baseline.baselineExceptionKeys.has(e.key) && !fresh.has(e.key)) fresh.set(e.key, { errorClass: e.errorClass, where: e.where });
    }
    return { faulted, newExceptions: [...fresh.values()], faultedRequests };
  } catch {
    return { faulted: null, newExceptions: [], faultedRequests };
  } finally {
    transport.off('Fetch.requestPaused', onPaused);
    transport.off('Runtime.exceptionThrown', onException);
    await trySend(transport, 'Fetch.disable');
  }
}

/** Runs the failure pass in the crawler tab; see `runFaultLoop` for the rules. */
export function runBrowserFaultPass(
  deps: BrowserFaultDeps,
  opts: Omit<FaultLoopOptions<FaultCandidate>, 'baselineFor' | 'loadFaulted'>
): Promise<FaultPassResult> {
  return runFaultLoop({
    ...opts,
    candidates: opts.candidates.slice(0, BROWSER_FAULT_MAX_PAGES),
    baselineFor: (candidate) => baselineInTab(deps, candidate),
    loadFaulted: (candidate, baseline, key, kind) => loadFaultedInTab(deps, candidate, baseline, key, kind, opts.isCancelled),
  });
}
