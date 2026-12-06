import {
  buildCdpCollectedTelemetry,
  type CdpCollectedTelemetry,
  type CssRuleUsageEntry,
} from '../collector/cdpParser';

export interface BrowserCdpSession {
  prepareForNavigation: () => Promise<void>;
  collect: () => Promise<CdpCollectedTelemetry | undefined>;
  dispose: () => Promise<void>;
}

/**
 * Attaches Chrome DevTools Protocol (via `chrome.debugger`) to the temporary
 * background Deep Scan tab so Browser-native Deep Scan collects CDP
 * DOM, CPU/Layout, Heap, and CSS coverage metrics without needing Node.
 * Note: Chrome's `chrome.debugger` API does not expose the `Profiler` domain,
 * so Unused JS coverage requires the Playwright CDP companion runner.
 */
export async function attachBrowserCdpSession(tabId: number): Promise<BrowserCdpSession> {
  const noop: BrowserCdpSession = {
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
  const cssSheetLengths = new Map<string, number>();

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
    }
  };

  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    chrome.debugger.onEvent.addListener(onEvent);
    await chrome.debugger.sendCommand(target, 'Performance.enable').catch(() => {});
    await chrome.debugger.sendCommand(target, 'DOM.enable').catch(() => {});
    await chrome.debugger.sendCommand(target, 'CSS.enable').catch(() => {});
  } catch {
    if (attached) {
      chrome.debugger.onEvent.removeListener(onEvent);
      await chrome.debugger.detach(target).catch(() => {});
    }
    return noop;
  }

  const prepareForNavigation = async () => {
    if (!attached) return;
    cssSheetLengths.clear();
    cssTrackingActive = false;
    await chrome.debugger
      .sendCommand(target, 'CSS.startRuleUsageTracking')
      .then(() => {
        cssTrackingActive = true;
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

      return buildCdpCollectedTelemetry({
        perfMetrics: perfRes?.metrics,
        domCounters,
        cssRuleUsage,
        cssSheetLengths,
      });
    } catch {
      return undefined;
    }
  };

  const dispose = async () => {
    if (!attached) return;
    attached = false;
    chrome.debugger.onEvent.removeListener(onEvent);
    await chrome.debugger.detach(target).catch(() => {});
  };

  return { prepareForNavigation, collect, dispose };
}
