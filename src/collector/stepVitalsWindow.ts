import { aggregateWorstRating, rateMetric } from '../features/metrics/metricsUtils';
import {
  DEFAULT_VITALS_CONFIG,
  isSpaNavigation,
} from '../features/metrics/webVitalsThresholds';
import type {
  ClientPerfTelemetry,
  CpuRenderingSummary,
  LongTaskSummary,
  NavigationType,
  PageVitalsRecord,
  StepVitalsRecord,
  VitalSample,
  VitalsCollectorConfig,
  VitalsEvent,
} from '../features/metrics/webVitalsTypes';
import { sanitizeScanDisplayUrl, sanitizeScanPath } from '../scan/redact';
import type { ActionItem } from '../types/session';
import type { VitalsPageSnapshot } from './vitalsCollector';

function safePathname(url: string): string {
  try {
    return sanitizeScanPath(new URL(url).pathname || '/');
  } catch {
    return '/';
  }
}

function safeDisplayUrl(url: string): string {
  try {
    return sanitizeScanDisplayUrl(url);
  } catch {
    return url;
  }
}

function summarizeLongTasks(durations: readonly number[]): LongTaskSummary | undefined {
  if (durations.length === 0) return undefined;
  let totalDurationMs = 0;
  let maxDurationMs = 0;
  for (const d of durations) {
    if (!Number.isFinite(d) || d < 0) continue;
    totalDurationMs += d;
    if (d > maxDurationMs) maxDurationMs = d;
  }
  return {
    count: durations.length,
    totalDurationMs: Math.round(totalDurationMs),
    maxDurationMs: Math.round(maxDurationMs),
  };
}

function normalizeSample(sample: VitalSample, navType: NavigationType): VitalSample {
  return {
    ...sample,
    navigationType: navType,
    rating: rateMetric(sample.name, sample.value) ?? sample.rating,
  };
}

/**
 * Correlates captured VitalsEvents with ordered recording actions using a
 * configurable quiet settle window (default 500ms).
 *
 * Hard-load vitals (LCP/FCP/TTFB) for each documentId are attached to the
 * hard-navigation step (or the first step on that document) and omitted on
 * subsequent SPA / interactive steps.
 */
export function correlateStepsAndVitals(
  actions: readonly ActionItem[],
  rawEvents: readonly VitalsEvent[],
  config: Partial<VitalsCollectorConfig> = {}
): StepVitalsRecord[] {
  const settleWindowMs = Math.max(
    50,
    config.settleWindowMs ?? DEFAULT_VITALS_CONFIG.settleWindowMs
  );
  const maxWindowMs = Math.max(settleWindowMs * 6, 3000);

  const steps = actions.filter((a) => a.kind !== 'checkpoint');
  if (steps.length === 0) return [];

  const events = [...rawEvents].sort((a, b) => a.timestamp - b.timestamp);
  const claimedHardDocIds = new Set<string>();

  return steps.map((action, index) => {
    const nextAction = steps[index + 1];
    const hardUpperBound = nextAction ? nextAction.timestamp : Number.POSITIVE_INFINITY;
    const windowStart = index === 0 ? 0 : action.timestamp;
    let windowEnd = Math.min(hardUpperBound, action.timestamp + settleWindowMs);
    const maxEnd = Math.min(hardUpperBound, action.timestamp + maxWindowMs);

    const windowEvents: VitalsEvent[] = [];
    for (const ev of events) {
      if (ev.timestamp < windowStart) continue;
      if (ev.timestamp >= hardUpperBound) break;
      if (ev.timestamp <= windowEnd) {
        windowEvents.push(ev);
        windowEnd = Math.min(maxEnd, Math.max(windowEnd, ev.timestamp + settleWindowMs));
      }
    }

    // Determine documentId & navigationType for this step
    const hardLoadEvent = windowEvents.find(
      (ev) =>
        ev.navigationType !== 'spa-soft' &&
        ev.navigationType !== 'unknown' &&
        !claimedHardDocIds.has(ev.documentId)
    );

    let navigationType: NavigationType = 'spa-soft';
    if (hardLoadEvent) {
      claimedHardDocIds.add(hardLoadEvent.documentId);
      navigationType = hardLoadEvent.navigationType;
    } else if (action.kind === 'navigation' && index === 0) {
      navigationType = 'navigate';
    }

    const isSpa = isSpaNavigation(navigationType);
    let lcp: VitalSample | null = null;
    let inp: VitalSample | null = null;
    let cls: VitalSample | null = null;
    let fcp: VitalSample | null = null;
    let ttfb: VitalSample | null = null;
    const longTaskDurations: number[] = [];
    let pageUrl = '';

    for (const ev of windowEvents) {
      if (ev.url) pageUrl = ev.url;
      if (ev.longTask) {
        longTaskDurations.push(ev.longTask.durationMs);
      }
      const m = ev.metric;
      if (!m) continue;
      if (m.name === 'INP') {
        if (!inp || m.value >= inp.value) {
          inp = normalizeSample(m, navigationType);
        }
      } else if (m.name === 'CLS') {
        if (!cls || m.value >= cls.value) {
          cls = normalizeSample(m, navigationType);
        }
      } else if (!isSpa) {
        if (m.name === 'LCP') lcp = normalizeSample(m, navigationType);
        else if (m.name === 'FCP') fcp = normalizeSample(m, navigationType);
        else if (m.name === 'TTFB') ttfb = normalizeSample(m, navigationType);
      }
    }

    const resolvedUrl = pageUrl || '/';
    const overallRating = aggregateWorstRating([
      lcp?.rating,
      inp?.rating,
      cls?.rating,
      fcp?.rating,
      ttfb?.rating,
    ]);

    return {
      stepId: action.id,
      stepOrder: action.step,
      stepLabel: action.label,
      actionId: action.id,
      pageUrl: safeDisplayUrl(resolvedUrl),
      pagePathname: safePathname(resolvedUrl),
      navigationType,
      settleWindowMs,
      lcp,
      inp,
      cls,
      fcp,
      ttfb,
      longTasks: summarizeLongTasks(longTaskDurations),
      overallRating,
      capturedAt: action.timestamp,
    };
  });
}

export interface CdpPerfInput {
  source?: 'cdp';
  dom?: ClientPerfTelemetry['dom'];
  cpuRendering?: Partial<CpuRenderingSummary>;
  memory?: ClientPerfTelemetry['memory'];
  coverage?: ClientPerfTelemetry['coverage'];
  cpuProfile?: ClientPerfTelemetry['cpuProfile'];
}

/**
 * Converts a Deep Scan page vitals snapshot (plus optional CDP metrics) into a sanitized PageVitalsRecord.
 */
export function buildPageVitalsFromSnapshot(
  pageId: string,
  displayUrl: string,
  snapshot: VitalsPageSnapshot | null | undefined,
  cdpPerf?: CdpPerfInput
): PageVitalsRecord | undefined {
  if (!snapshot && !cdpPerf) return undefined;

  const navigationType: NavigationType =
    snapshot?.navigationType === 'spa-soft'
      ? 'navigate'
      : snapshot?.navigationType || 'navigate';

  const normalize = (sample?: VitalSample): VitalSample | null =>
    sample ? normalizeSample(sample, navigationType) : null;

  const lcp = normalize(snapshot?.metrics.LCP);
  const inp = normalize(snapshot?.metrics.INP);
  const cls = normalize(snapshot?.metrics.CLS);
  const fcp = normalize(snapshot?.metrics.FCP);
  const ttfb = normalize(snapshot?.metrics.TTFB);
  const longTasks = snapshot
    ? summarizeLongTasks(snapshot.longTasks.map((t) => t.durationMs))
    : undefined;

  const overallRating = aggregateWorstRating([
    lcp?.rating,
    inp?.rating,
    cls?.rating,
    fcp?.rating,
    ttfb?.rating,
  ]);

  const browserPerf = snapshot?.clientPerf;
  const mergedPerf: ClientPerfTelemetry | undefined =
    browserPerf || cdpPerf
      ? {
          source: cdpPerf ? 'cdp' : browserPerf?.source ?? 'browser',
          navigation: browserPerf?.navigation,
          network: browserPerf?.network,
          dom:
            browserPerf?.dom || cdpPerf?.dom
              ? {
                  domNodes:
                    cdpPerf?.dom?.domNodes ?? browserPerf?.dom?.domNodes ?? 0,
                  ...browserPerf?.dom,
                  ...cdpPerf?.dom,
                }
              : undefined,
          cpuRendering:
            browserPerf?.cpuRendering || cdpPerf?.cpuRendering
              ? {
                  tbtMs:
                    cdpPerf?.cpuRendering?.tbtMs ??
                    browserPerf?.cpuRendering?.tbtMs ??
                    0,
                  ...browserPerf?.cpuRendering,
                  ...cdpPerf?.cpuRendering,
                }
              : undefined,
          memory: cdpPerf?.memory ?? browserPerf?.memory,
          coverage: cdpPerf?.coverage ?? browserPerf?.coverage,
          cpuProfile: cdpPerf?.cpuProfile ?? browserPerf?.cpuProfile,
        }
      : undefined;

  return {
    pageId,
    pageUrl: safeDisplayUrl(displayUrl),
    pathname: safePathname(displayUrl),
    navigationType,
    lcp,
    inp,
    cls,
    fcp,
    ttfb,
    longTasks,
    ...(mergedPerf ? { clientPerf: mergedPerf } : {}),
    overallRating,
    capturedAt: snapshot?.capturedAt || Date.now(),
  };
}
