import { resolveScanDiagnostics, type ScanDiagnostics } from './contracts';
import { collectAxObservations } from './cdp/axCollector';
import { startAuditsCollector, type AuditsCollector } from './cdp/auditsCollector';
import { createChromeDebuggerTransport, type ChromeDebuggerTransport } from './cdp/chromeDebuggerTransport';
import type { CdpTransport } from './cdp/transport';
import { startNetworkCollector, type NetworkCollector } from './cdp/networkCollector';
import {
  buildCdpCollectedTelemetry,
  type CdpCollectedTelemetry,
  type CssRuleUsageEntry,
  type RawCpuTraceEvent,
} from '../collector/cdpParser';

export interface BrowserCdpSession {
  /** CDP access to the crawler tab; null when the debugger could not be attached. */
  transport: CdpTransport | null;
  prepareForNavigation: () => Promise<void>;
  collect: () => Promise<CdpCollectedTelemetry | undefined>;
  dispose: () => Promise<void>;
}

/**
 * Attaches Chrome DevTools Protocol (via `chrome.debugger`) to the temporary
 * background Deep Scan tab so Browser-native Deep Scan collects CDP
 * DOM, CPU/Layout, Heap, CSS coverage, and V8 CPU profile (via Tracing)
 * without needing Node.
 * Note: Chrome's `chrome.debugger` API omits the `Profiler` domain, so
 * Unused JS coverage still requires Playwright CDP, while CPU Profiling runs
 * natively via `Tracing.start` (`disabled-by-default-v8.cpu_profiler`).
 */
export async function attachBrowserCdpSession(
  tabId: number,
  diagnostics?: Partial<ScanDiagnostics>
): Promise<BrowserCdpSession> {
  const enabled = resolveScanDiagnostics(diagnostics);
  const noop: BrowserCdpSession = {
    transport: null,
    prepareForNavigation: async () => {},
    collect: async () => undefined,
    dispose: async () => {},
  };

  if (typeof chrome === 'undefined' || !chrome.debugger?.attach) {
    return noop;
  }

  const target: chrome.debugger.Debuggee = { tabId };
  let attached = false;
  let cssTrackingActive = false;
  let tracingActive = false;
  let transport: ChromeDebuggerTransport | null = null;
  let audits: AuditsCollector | null = null;
  let network: NetworkCollector | null = null;
  let traceCompleteResolver: (() => void) | null = null;
  const cssSheetLengths = new Map<string, number>();
  const traceEvents: RawCpuTraceEvent[] = [];

  const onEvent = (
    source: chrome.debugger.Debuggee,
    method: string,
    params?: object
  ) => {
    if (source.tabId !== tabId || !params) return;
    if (method === 'CSS.styleSheetAdded') {
      const ev = params as { header?: { styleSheetId?: string; length?: number } };
      if (ev.header?.styleSheetId && typeof ev.header.length === 'number') {
        cssSheetLengths.set(ev.header.styleSheetId, ev.header.length);
      }
    } else if (method === 'Tracing.dataCollected') {
      const ev = params as { value?: RawCpuTraceEvent[] };
      for (const item of ev.value ?? []) {
        if (
          traceEvents.length < 4000 &&
          (item.name === 'Profile' || item.name === 'ProfileChunk')
        ) {
          traceEvents.push(item);
        }
      }
    } else if (method === 'Tracing.tracingComplete') {
      const resolve = traceCompleteResolver;
      traceCompleteResolver = null;
      resolve?.();
    }
  };

  const endTracing = async (): Promise<RawCpuTraceEvent[]> => {
    if (!tracingActive) return [];
    tracingActive = false;
    const waitComplete = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (traceCompleteResolver) {
          traceCompleteResolver = null;
          resolve();
        }
      }, 1200);
      traceCompleteResolver = () => {
        clearTimeout(timer);
        resolve();
      };
    });

    const ended = await chrome.debugger
      .sendCommand(target, 'Tracing.end')
      .then(() => true)
      .catch(() => false);
    if (ended) {
      await waitComplete;
    } else {
      traceCompleteResolver?.();
    }
    const collected = [...traceEvents];
    traceEvents.length = 0;
    return collected;
  };

  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    chrome.debugger.onEvent.addListener(onEvent);
    await chrome.debugger.sendCommand(target, 'Performance.enable').catch(() => {});
    await chrome.debugger.sendCommand(target, 'DOM.enable').catch(() => {});
    await chrome.debugger.sendCommand(target, 'CSS.enable').catch(() => {});

    // Only start the collectors the user left enabled; each costs time inside the scan budget.
    transport = createChromeDebuggerTransport(tabId);
    if (enabled.browserIssues) audits = await startAuditsCollector(transport).catch(() => null);
    if (enabled.network) network = await startNetworkCollector(transport).catch(() => null);
  } catch {
    transport?.dispose();
    if (attached) {
      chrome.debugger.onEvent.removeListener(onEvent);
      await chrome.debugger.detach(target).catch(() => {});
    }
    return noop;
  }

  const prepareForNavigation = async () => {
    if (!attached) return;
    // One tab is reused for every page: start each page with an empty issue and response log.
    audits?.reset();
    network?.reset();
    if (tracingActive) {
      await endTracing();
    }
    cssSheetLengths.clear();
    cssTrackingActive = false;
    traceEvents.length = 0;
    await chrome.debugger
      .sendCommand(target, 'CSS.startRuleUsageTracking')
      .then(() => {
        cssTrackingActive = true;
      })
      .catch(() => {});
    await chrome.debugger
      .sendCommand(target, 'Tracing.start', {
        traceConfig: {
          includedCategories: ['disabled-by-default-v8.cpu_profiler'],
        },
      })
      .then(() => {
        tracingActive = true;
      })
      .catch(() => {});
  };

  const collect = async (): Promise<CdpCollectedTelemetry | undefined> => {
    if (!attached) return undefined;
    try {
      const perfRes = (await chrome.debugger
        .sendCommand(target, 'Performance.getMetrics')
        .catch(() => null)) as
        | { metrics?: Array<{ name: string; value: number }> }
        | null;

      const domCounters = (await chrome.debugger
        .sendCommand(target, 'Memory.getDOMCounters')
        .catch(() => null)) as
        | { documents?: number; nodes?: number; jsEventListeners?: number }
        | null;

      let cssRuleUsage: CssRuleUsageEntry[] | undefined;
      if (cssTrackingActive) {
        const cssRes = (await chrome.debugger
          .sendCommand(target, 'CSS.stopRuleUsageTracking')
          .catch(() => null)) as { ruleUsage?: CssRuleUsageEntry[] } | null;
        cssTrackingActive = false;
        cssRuleUsage = cssRes?.ruleUsage;
      }

      const collectedTraceEvents = tracingActive ? await endTracing() : undefined;
      const ax = transport && enabled.accessibility ? await collectAxObservations(transport) : undefined;

      const telemetry = buildCdpCollectedTelemetry({
        perfMetrics: perfRes?.metrics,
        domCounters,
        cssRuleUsage,
        cssSheetLengths,
        traceEvents: collectedTraceEvents,
      });
      return {
        ...telemetry,
        ...(audits?.supported ? { auditIssues: audits.collect() } : {}),
        ...(network?.supported ? { network: network.collect() } : {}),
        ...(ax ? { ax } : {}),
      };
    } catch {
      return undefined;
    }
  };

  const dispose = async () => {
    if (!attached) return;
    if (tracingActive) {
      await endTracing().catch(() => {});
    }
    attached = false;
    audits?.stop();
    network?.stop();
    transport?.dispose();
    chrome.debugger.onEvent.removeListener(onEvent);
    await chrome.debugger.detach(target).catch(() => {});
  };

  return { transport, prepareForNavigation, collect, dispose };
}
