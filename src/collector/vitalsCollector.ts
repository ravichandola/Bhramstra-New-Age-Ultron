import type {
  ClientPerfTelemetry,
  NavigationType,
  VitalSample,
  VitalsEvent,
} from '../features/metrics/webVitalsTypes';

export const VITALS_COLLECTOR_CHANNEL = '__bhramastra_vitals_event__';
export const VITALS_COLLECTOR_SNAPSHOT_KEY = '__bhramastraVitalsSnapshot';

export interface VitalsPageSnapshot {
  documentId: string;
  url: string;
  navigationType: NavigationType;
  metrics: {
    LCP?: VitalSample;
    INP?: VitalSample;
    CLS?: VitalSample;
    FCP?: VitalSample;
    TTFB?: VitalSample;
  };
  longTasks: Array<{
    startTime: number;
    durationMs: number;
    attributionName?: string;
  }>;
  clientPerf?: ClientPerfTelemetry;
  events: VitalsEvent[];
  capturedAt: number;
}

/**
 * Self-contained collector function injected at document_start before page JS.
 * Must NOT reference module-level imports so `.toString()` remains portable
 * across Chrome MV3 MAIN world and Playwright `addInitScript`.
 */
export function installVitalsCollectorInPage(
  channel = '__bhramastra_vitals_event__'
): void {
  const win = window as unknown as Record<string, unknown>;
  if (win.__bhramastraVitalsInstalled) return;
  win.__bhramastraVitalsInstalled = true;

  const createId = (): string => {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch {
      // ignore
    }
    return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  };

  const describeElement = (el: unknown): string | undefined => {
    if (!el || typeof el !== 'object') return undefined;
    const node = el as Element;
    if (!node.tagName) return undefined;
    const tag = node.tagName.toLowerCase();
    const testId =
      typeof node.getAttribute === 'function' ? node.getAttribute('data-testid') : null;
    if (testId) return `${tag}[data-testid="${testId}"]`;
    if (node.id) return `#${node.id}`;
    const cls =
      typeof node.className === 'string'
        ? node.className
            .trim()
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .join('.')
        : '';
    return cls ? `${tag}.${cls}` : tag;
  };

  const rateLocal = (
    name: 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB',
    value: number
  ): 'good' | 'needs-improvement' | 'poor' => {
    if (name === 'LCP') return value <= 2500 ? 'good' : value <= 4000 ? 'needs-improvement' : 'poor';
    if (name === 'INP') return value <= 200 ? 'good' : value <= 500 ? 'needs-improvement' : 'poor';
    if (name === 'CLS') return value <= 0.1 ? 'good' : value <= 0.25 ? 'needs-improvement' : 'poor';
    if (name === 'FCP') return value <= 1800 ? 'good' : value <= 3000 ? 'needs-improvement' : 'poor';
    return value <= 800 ? 'good' : value <= 1800 ? 'needs-improvement' : 'poor';
  };

  const getInitialNavType = (): NavigationType => {
    try {
      const nav = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      if (!nav) return 'navigate';
      if (nav.type === 'reload') return 'reload';
      if (nav.type === 'back_forward') return 'back-forward';
      if (nav.type === 'prerender') return 'prerender';
      return 'navigate';
    } catch {
      return 'navigate';
    }
  };

  const getActivationStart = (): number => {
    try {
      const nav = performance.getEntriesByType('navigation')[0] as
        | (PerformanceNavigationTiming & { activationStart?: number })
        | undefined;
      return typeof nav?.activationStart === 'number' ? nav.activationStart : 0;
    } catch {
      return 0;
    }
  };

  const documentId = createId();
  let currentUrl = location.href;
  let currentNavType: NavigationType = getInitialNavType();

  const snapshot: VitalsPageSnapshot = {
    documentId,
    url: currentUrl,
    navigationType: currentNavType,
    metrics: {},
    longTasks: [],
    events: [],
    capturedAt: Date.now(),
  };
  win.__bhramastraVitalsSnapshot = snapshot;

  const emit = (payload: VitalsEvent): void => {
    snapshot.url = currentUrl;
    snapshot.capturedAt = payload.timestamp;
    snapshot.events.push(payload);
    if (snapshot.events.length > 400) {
      snapshot.events.splice(0, snapshot.events.length - 400);
    }
    try {
      window.postMessage({ source: channel, payload }, '*');
    } catch {
      // ignore cross-origin postMessage errors
    }
  };

  const emitMetric = (
    name: 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB',
    rawValue: number,
    navTypeForMetric: NavigationType,
    attribution?: VitalSample['attribution']
  ): void => {
    if (!Number.isFinite(rawValue) || rawValue < 0) return;
    const value = name === 'CLS' ? Math.round(rawValue * 10000) / 10000 : Math.round(rawValue);
    const sample: VitalSample = {
      name,
      value,
      rating: rateLocal(name, value),
      navigationType: navTypeForMetric,
      timestamp: Date.now(),
      attribution,
    };
    snapshot.metrics[name] = sample;
    emit({
      documentId,
      url: currentUrl,
      navigationType: navTypeForMetric,
      metric: sample,
      timestamp: sample.timestamp,
    });
  };

  // 1. TTFB + synchronous fallback checks for FCP/CLS
  let ttfbEmitted = false;
  const checkTtfb = (): void => {
    if (ttfbEmitted) return;
    try {
      const nav = performance.getEntriesByType('navigation')[0] as
        | (PerformanceNavigationTiming & { activationStart?: number })
        | undefined;
      if (nav && nav.responseStart > 0) {
        ttfbEmitted = true;
        const activationStart = typeof nav.activationStart === 'number' ? nav.activationStart : 0;
        const ttfb = Math.max(0, nav.responseStart - activationStart);
        emitMetric('TTFB', ttfb, currentNavType, {
          navigationEntryName: nav.name,
          timeToFirstByte: Math.round(ttfb),
        });
      }
    } catch {
      // ignore
    }
  };

  const checkFcpFallback = (): void => {
    if (snapshot.metrics.FCP) return;
    try {
      const paints = performance.getEntriesByType('paint');
      const fcp = paints.find((entry) => entry.name === 'first-contentful-paint');
      if (fcp) {
        const value = Math.max(0, fcp.startTime - getActivationStart());
        emitMetric('FCP', value, currentNavType, {
          loadState: document.readyState,
        });
      }
    } catch {
      // ignore
    }
  };

  const ensureZeroClsAfterLoad = (): void => {
    if (!snapshot.metrics.CLS && document.readyState === 'complete') {
      emitMetric('CLS', 0, currentNavType);
    }
  };

  checkTtfb();
  checkFcpFallback();
  window.addEventListener(
    'load',
    () => {
      checkTtfb();
      checkFcpFallback();
      ensureZeroClsAfterLoad();
    },
    { once: true }
  );

  let layoutShiftCount = 0;
  let fpMs: number | undefined;
  let fcpStartTime: number | undefined;

  const collectClientPerf = (): ClientPerfTelemetry => {
    const activationStart = getActivationStart();
    let navigation: ClientPerfTelemetry['navigation'];
    try {
      const nav = performance.getEntriesByType('navigation')[0] as
        | (PerformanceNavigationTiming & { activationStart?: number })
        | undefined;
      if (nav) {
        navigation = {
          redirectMs: Math.max(0, Math.round(nav.redirectEnd - nav.redirectStart)),
          dnsLookupMs: Math.max(0, Math.round(nav.domainLookupEnd - nav.domainLookupStart)),
          tcpConnectMs: Math.max(0, Math.round(nav.connectEnd - nav.connectStart)),
          tlsHandshakeMs:
            nav.secureConnectionStart > 0
              ? Math.max(0, Math.round(nav.connectEnd - nav.secureConnectionStart))
              : 0,
          ttfbMs: Math.max(0, Math.round(nav.responseStart - activationStart)),
          responseDownloadMs: Math.max(0, Math.round(nav.responseEnd - nav.responseStart)),
          domInteractiveMs: Math.max(0, Math.round(nav.domInteractive - activationStart)),
          domContentLoadedMs: Math.max(
            0,
            Math.round(nav.domContentLoadedEventEnd - activationStart)
          ),
          loadEventMs:
            nav.loadEventEnd > 0
              ? Math.max(0, Math.round(nav.loadEventEnd - activationStart))
              : 0,
        };
      }
    } catch {
      // ignore
    }

    let network: ClientPerfTelemetry['network'];
    try {
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      let transferBytes = 0;
      let decodedBodyBytes = 0;
      let cachedRequests = 0;
      for (const r of resources) {
        const tSize = typeof r.transferSize === 'number' ? r.transferSize : 0;
        const dSize = typeof r.decodedBodySize === 'number' ? r.decodedBodySize : 0;
        transferBytes += Math.max(0, tSize);
        decodedBodyBytes += Math.max(0, dSize);
        if (tSize === 0 && dSize > 0) cachedRequests += 1;
      }
      network = {
        totalRequests: resources.length + (navigation ? 1 : 0),
        cachedRequests,
        transferBytes,
        decodedBodyBytes,
      };
    } catch {
      // ignore
    }

    try {
      const paints = performance.getEntriesByType('paint');
      for (const entry of paints) {
        if (entry.name === 'first-paint' && fpMs === undefined) {
          fpMs = Math.max(0, Math.round(entry.startTime - activationStart));
        } else if (entry.name === 'first-contentful-paint' && fcpStartTime === undefined) {
          fcpStartTime = entry.startTime;
        }
      }
    } catch {
      // ignore
    }

    let tbtMs = 0;
    const tbtOrigin = fcpStartTime ?? 0;
    for (const lt of snapshot.longTasks) {
      if (lt.startTime >= tbtOrigin && lt.durationMs > 50) {
        tbtMs += lt.durationMs - 50;
      }
    }

    const domNodes =
      typeof document !== 'undefined' && document.getElementsByTagName
        ? document.getElementsByTagName('*').length
        : 0;

    let memory: ClientPerfTelemetry['memory'];
    try {
      const perfMem = (
        performance as Performance & {
          memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number };
        }
      ).memory;
      if (
        perfMem &&
        typeof perfMem.usedJSHeapSize === 'number' &&
        typeof perfMem.totalJSHeapSize === 'number'
      ) {
        memory = {
          jsHeapUsedBytes: perfMem.usedJSHeapSize,
          jsHeapTotalBytes: perfMem.totalJSHeapSize,
        };
      }
    } catch {
      // ignore
    }

    return {
      source: 'browser',
      navigation,
      network,
      dom: { domNodes },
      cpuRendering: {
        tbtMs: Math.round(tbtMs),
        fpMs,
        layoutShiftCount,
      },
      ...(memory ? { memory } : {}),
    };
  };

  win.__bhramastraFlushVitals = (): VitalsPageSnapshot => {
    checkTtfb();
    checkFcpFallback();
    ensureZeroClsAfterLoad();
    snapshot.clientPerf = collectClientPerf();
    return snapshot;
  };

  // 2. FCP
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      const paintObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === 'first-contentful-paint') {
            const value = Math.max(0, entry.startTime - getActivationStart());
            emitMetric('FCP', value, currentNavType, {
              loadState: document.readyState,
            });
            paintObserver.disconnect();
          }
        }
      });
      paintObserver.observe({ type: 'paint', buffered: true });
    } catch {
      // unsupported
    }

    // 3. LCP
    let latestLcp: {
      value: number;
      target?: string;
      url?: string;
    } | null = null;
    let lcpFinalized = false;

    const flushLcp = (finalize: boolean): void => {
      if (!latestLcp) return;
      emitMetric('LCP', latestLcp.value, currentNavType, {
        target: latestLcp.target,
        loadState: document.readyState,
        navigationEntryName: latestLcp.url,
      });
      if (finalize) lcpFinalized = true;
    };

    try {
      const lcpObserver = new PerformanceObserver((list) => {
        if (lcpFinalized) return;
        const entries = list.getEntries();
        const last = entries[entries.length - 1] as
          | (PerformanceEntry & { element?: Element | null; url?: string })
          | undefined;
        if (!last) return;
        latestLcp = {
          value: Math.max(0, last.startTime - getActivationStart()),
          target: describeElement(last.element),
          url: last.url || undefined,
        };
        flushLcp(false);
      });
      lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });

      const stopLcp = (): void => {
        if (lcpFinalized) return;
        flushLcp(true);
        lcpObserver.disconnect();
      };
      addEventListener('keydown', stopLcp, { once: true, capture: true });
      addEventListener('pointerdown', stopLcp, { once: true, capture: true });
      addEventListener(
        'visibilitychange',
        () => {
          if (document.visibilityState === 'hidden') stopLcp();
        },
        { capture: true }
      );
      addEventListener('pagehide', stopLcp, { once: true, capture: true });
    } catch {
      // unsupported
    }

    // 4. CLS (session windowing: max 5s window, 1s gap)
    let clsMaxValue = 0;
    let clsLargestTarget: string | undefined;
    // The single biggest shift of the current session window, and the element behind it.
    let sessionLargestEntryValue = 0;
    let sessionTarget: string | undefined;
    let sessionValue = 0;
    let sessionEntries: Array<{ startTime: number; value: number }> = [];

    try {
      const clsObserver = new PerformanceObserver((list) => {
        for (const rawEntry of list.getEntries()) {
          const entry = rawEntry as PerformanceEntry & {
            value?: number;
            hadRecentInput?: boolean;
            sources?: Array<{
              node?: Node | null;
              previousRect?: { width: number; height: number };
              currentRect?: { width: number; height: number };
            }>;
          };
          if (entry.hadRecentInput || typeof entry.value !== 'number') continue;
          layoutShiftCount += 1;

          const first = sessionEntries[0];
          const last = sessionEntries[sessionEntries.length - 1];
          if (
            last &&
            first &&
            entry.startTime - last.startTime < 1000 &&
            entry.startTime - first.startTime < 5000
          ) {
            sessionValue += entry.value;
            sessionEntries.push({ startTime: entry.startTime, value: entry.value });
          } else {
            sessionValue = entry.value;
            sessionEntries = [{ startTime: entry.startTime, value: entry.value }];
            sessionLargestEntryValue = 0;
            sessionTarget = undefined;
          }

          // Blame the largest shift of the session, and within it the node that covers the most area.
          if (entry.value >= sessionLargestEntryValue) {
            sessionLargestEntryValue = entry.value;
            const area = (r?: { width: number; height: number }) => (r ? r.width * r.height : 0);
            let best: Node | null | undefined;
            let bestArea = -1;
            for (const src of entry.sources ?? []) {
              const a = Math.max(area(src.previousRect), area(src.currentRect));
              if (src.node && a > bestArea) {
                bestArea = a;
                best = src.node;
              }
            }
            sessionTarget = describeElement(best) ?? sessionTarget;
          }

          if (sessionValue >= clsMaxValue) {
            clsMaxValue = sessionValue;
            clsLargestTarget = sessionTarget ?? clsLargestTarget;
            emitMetric('CLS', clsMaxValue, currentNavType, {
              largestShiftTarget: clsLargestTarget,
            });
          }
        }
      });
      clsObserver.observe({ type: 'layout-shift', buffered: true });
    } catch {
      // unsupported
    }

    // 5. INP (Event Timing interaction groups)
    const interactions = new Map<
      number,
      { duration: number; target?: string; eventType?: string }
    >();
    let lastInpValue = -1;

    try {
      const inpObserver = new PerformanceObserver((list) => {
        for (const rawEntry of list.getEntries()) {
          const entry = rawEntry as PerformanceEntry & {
            interactionId?: number;
            target?: EventTarget | null;
          };
          const id = entry.interactionId;
          if (!id || id <= 0) continue;
          const prev = interactions.get(id);
          const duration = entry.duration;
          if (!prev || duration > prev.duration) {
            interactions.set(id, {
              duration,
              target: describeElement(entry.target) ?? prev?.target,
              eventType: entry.name || prev?.eventType,
            });
          }
        }
        if (interactions.size === 0) return;
        const ranked = Array.from(interactions.values()).sort((a, b) => b.duration - a.duration);
        const idx = Math.min(
          ranked.length - 1,
          Math.floor(ranked.length / 50)
        );
        const candidate = ranked[idx];
        if (candidate && candidate.duration !== lastInpValue) {
          lastInpValue = candidate.duration;
          emitMetric('INP', candidate.duration, currentNavType, {
            target: candidate.target,
            eventType: candidate.eventType,
          });
        }
      });
      inpObserver.observe({
        type: 'event',
        buffered: true,
        durationThreshold: 16,
      } as PerformanceObserverInit);
    } catch {
      // unsupported
    }

    // 6. Long Tasks
    try {
      const ltObserver = new PerformanceObserver((list) => {
        for (const rawEntry of list.getEntries()) {
          const entry = rawEntry as PerformanceEntry & {
            attribution?: Array<{ name?: string; containerSrc?: string }>;
          };
          const lt = {
            startTime: Math.round(entry.startTime),
            durationMs: Math.round(entry.duration),
            attributionName: entry.attribution?.[0]?.name || undefined,
          };
          snapshot.longTasks.push(lt);
          if (snapshot.longTasks.length > 200) {
            snapshot.longTasks.splice(0, snapshot.longTasks.length - 200);
          }
          emit({
            documentId,
            url: currentUrl,
            navigationType: currentNavType,
            longTask: lt,
            timestamp: Date.now(),
          });
        }
      });
      ltObserver.observe({ type: 'longtask', buffered: true });
    } catch {
      // unsupported
    }
  }

  // 7. SPA soft-navigation hook (history API + popstate/hashchange)
  const markSpaTransition = (nextUrl: string): void => {
    if (!nextUrl || nextUrl === currentUrl) return;
    currentUrl = nextUrl;
    currentNavType = 'spa-soft';
    snapshot.url = currentUrl;
    snapshot.navigationType = 'spa-soft';
    emit({
      documentId,
      url: currentUrl,
      navigationType: 'spa-soft',
      timestamp: Date.now(),
    });
  };

  try {
    const origPush = history.pushState.bind(history);
    history.pushState = function (data: unknown, unused: string, url?: string | URL | null) {
      origPush(data, unused, url);
      markSpaTransition(location.href);
    };
    const origReplace = history.replaceState.bind(history);
    history.replaceState = function (data: unknown, unused: string, url?: string | URL | null) {
      origReplace(data, unused, url);
      markSpaTransition(location.href);
    };
    addEventListener('popstate', () => markSpaTransition(location.href));
    addEventListener('hashchange', () => markSpaTransition(location.href));
  } catch {
    // ignore history patch restriction
  }
}

export function buildVitalsCollectorScript(): string {
  return `(${installVitalsCollectorInPage.toString()})(${JSON.stringify(VITALS_COLLECTOR_CHANNEL)});`;
}
