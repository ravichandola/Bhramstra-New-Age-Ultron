import type { CdpTransport } from './cdp/transport';
import { trySend } from './cdp/transport';
import type { FaultException } from './checks/faultEvaluator';
import type { OfflineRun } from './checks/offlineEvaluator';
import { OFFLINE_OBSERVE_MS } from './contracts';
import { runOfflineLoop, type OfflineCandidate, type OfflineLoopOptions, type OfflinePassResult } from './offlineLoop';
import { sanitizeRuntimeErrorClass, sanitizeSourceLocation } from './redact';
import { collectResilienceProbe, type ResilienceProbe } from './resilienceProbe';

const NORMAL_LOAD_MS = 5000;
/** The tab has no "network is quiet" signal, so give late scripts a moment after the load event. */
const SETTLE_MS = 600;
const INSPECT_RESERVE_MS = 500;

export interface BrowserOfflineDeps {
  tabId: number;
  transport: CdpTransport;
  signal: AbortSignal;
  /** Navigates the crawler tab and waits for it to finish loading. */
  loadTab: (url: string, timeoutMs: number) => Promise<'loaded' | 'timeout' | 'cancelled'>;
  deadlineAt: number;
}

interface RuntimeExceptionParams {
  exceptionDetails?: {
    url?: string;
    lineNumber?: number;
    columnNumber?: number;
    exception?: { className?: string; description?: string };
    stackTrace?: { callFrames?: Array<{ url?: string; lineNumber?: number; columnNumber?: number }> };
  };
}

/** Same identity the companion uses (class plus redacted `at /path:line:col`), from a CDP exception event. */
function describeCdpException(
  params: RuntimeExceptionParams,
  pageOrigin: string | undefined
): FaultException & { key: string } {
  const details = params.exceptionDetails;
  const rawClass = details?.exception?.className ?? /^(\w+):/.exec(details?.exception?.description ?? '')?.[1] ?? '';
  const errorClass = sanitizeRuntimeErrorClass(rawClass);
  const frame = details?.stackTrace?.callFrames?.[0];
  const url = frame?.url || details?.url;
  const line = frame?.lineNumber ?? details?.lineNumber;
  const column = frame?.columnNumber ?? details?.columnNumber;
  // CDP positions are zero-based; the report's are one-based.
  const where =
    url && typeof line === 'number' && typeof column === 'number'
      ? sanitizeSourceLocation({ url, line: line + 1, column: column + 1 }, pageOrigin)
      : undefined;
  return { errorClass, where, key: `${errorClass}|${where ?? ''}` };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

async function probeTab(tabId: number): Promise<ResilienceProbe | null> {
  const results = await chrome.scripting
    .executeScript({ target: { tabId, frameIds: [0] }, func: collectResilienceProbe })
    .catch(() => null);
  return (results?.[0]?.result as ResilienceProbe | undefined) ?? null;
}

async function setOffline(transport: CdpTransport, offline: boolean): Promise<boolean> {
  return trySend(transport, 'Network.emulateNetworkConditions', {
    offline,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
}

/**
 * Loads the crawler tab, then tells Chrome the connection is gone (`Network.emulateNetworkConditions`
 * with `offline`, which also flips `navigator.onLine` and fires the page's `offline` event) and watches
 * the tab for a few seconds. The connection is always restored afterwards.
 */
async function checkOnceInTab(deps: BrowserOfflineDeps, candidate: OfflineCandidate): Promise<OfflineRun | null> {
  const { transport } = deps;
  const seen: Array<FaultException & { key: string; at: number }> = [];
  let pageOrigin: string | undefined;
  try {
    pageOrigin = new URL(candidate.navigateUrl).origin;
  } catch {
    pageOrigin = undefined;
  }
  const onException = (params: unknown) => seen.push({ ...describeCdpException(params as RuntimeExceptionParams, pageOrigin), at: Date.now() });

  try {
    await trySend(transport, 'Network.enable');
    await trySend(transport, 'Runtime.enable');
    transport.on('Runtime.exceptionThrown', onException);

    const outcome = await deps.loadTab(candidate.navigateUrl, Math.min(NORMAL_LOAD_MS, Math.max(800, deps.deadlineAt - Date.now())));
    if (outcome !== 'loaded') return null;
    await sleep(Math.min(SETTLE_MS, deps.deadlineAt - Date.now()));

    const before = await probeTab(deps.tabId);
    if (!before) return null;

    const cutAt = Date.now();
    // If the connection could not be cut, nothing was tested; skip instead of passing the page.
    if (!(await setOffline(transport, true))) return null;
    await sleep(Math.min(OFFLINE_OBSERVE_MS, deps.deadlineAt - Date.now() - INSPECT_RESERVE_MS));
    const after = await probeTab(deps.tabId);

    const knownBefore = new Set(seen.filter((e) => e.at < cutAt).map((e) => e.key));
    const fresh = new Map<string, FaultException>();
    for (const e of seen) {
      if (e.at >= cutAt && !knownBefore.has(e.key) && !fresh.has(e.key)) fresh.set(e.key, { errorClass: e.errorClass, where: e.where });
    }
    return { before, after, newExceptions: [...fresh.values()] };
  } catch {
    return null;
  } finally {
    transport.off('Runtime.exceptionThrown', onException);
    await setOffline(transport, false);
  }
}

/** Runs the connection-loss pass in the crawler tab; see `runOfflineLoop` for the rules. */
export function runBrowserOfflinePass(
  deps: BrowserOfflineDeps,
  opts: Omit<OfflineLoopOptions, 'checkOnce'>
): Promise<OfflinePassResult> {
  return runOfflineLoop({ ...opts, checkOnce: (candidate) => checkOnceInTab(deps, candidate) });
}
