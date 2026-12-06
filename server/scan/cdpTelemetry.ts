import type { CDPSession, Page } from 'playwright';
import type {
  ClientPerfTelemetry,
  CpuRenderingSummary,
} from '../../src/features/metrics/webVitalsTypes.ts';

export interface CdpCollectedTelemetry {
  source: 'cdp';
  dom?: ClientPerfTelemetry['dom'];
  cpuRendering?: Partial<CpuRenderingSummary>;
  memory?: ClientPerfTelemetry['memory'];
  coverage?: ClientPerfTelemetry['coverage'];
}

export interface CdpTelemetrySession {
  collect: () => Promise<CdpCollectedTelemetry>;
  dispose: () => Promise<void>;
}

interface OffsetRange {
  startOffset: number;
  endOffset: number;
  count?: number;
}

function computeCoveredBytes(ranges: readonly OffsetRange[]): number {
  if (ranges.length === 0) return 0;
  const sorted = [...ranges].sort((a, b) => a.startOffset - b.startOffset);
  let covered = 0;
  let curStart = sorted[0]!.startOffset;
  let curEnd = sorted[0]!.endOffset;

  for (let i = 1; i < sorted.length; i += 1) {
    const r = sorted[i]!;
    if (r.startOffset <= curEnd) {
      curEnd = Math.max(curEnd, r.endOffset);
    } else {
      covered += Math.max(0, curEnd - curStart);
      curStart = r.startOffset;
      curEnd = r.endOffset;
    }
  }
  covered += Math.max(0, curEnd - curStart);
  return covered;
}

/**
 * Computes covered bytes for V8 nested coverage ranges (where an outer top-level
 * range with count > 0 encloses inner unexecuted functions with count === 0).
 */
function computeV8ScriptCoveredBytes(
  ranges: readonly { startOffset: number; endOffset: number; count: number }[]
): number {
  if (ranges.length === 0) return 0;
  const pointsSet = new Set<number>();
  for (const r of ranges) {
    pointsSet.add(r.startOffset);
    pointsSet.add(r.endOffset);
  }
  const points = Array.from(pointsSet).sort((a, b) => a - b);
  if (points.length < 2) return 0;

  const pointIndex = new Map<number, number>();
  points.forEach((p, idx) => pointIndex.set(p, idx));

  const segmentCovered = new Uint8Array(points.length - 1);
  // Sort outermost (longest) ranges first so inner ranges override outer ones.
  const byLengthDesc = [...ranges].sort((a, b) => {
    const lenDiff =
      b.endOffset - b.startOffset - (a.endOffset - a.startOffset);
    if (lenDiff !== 0) return lenDiff;
    return a.startOffset - b.startOffset;
  });

  for (const r of byLengthDesc) {
    const startIdx = pointIndex.get(r.startOffset) ?? 0;
    const endIdx = pointIndex.get(r.endOffset) ?? 0;
    const val = r.count > 0 ? 1 : 0;
    for (let i = startIdx; i < endIdx; i += 1) {
      segmentCovered[i] = val;
    }
  }

  let covered = 0;
  for (let i = 0; i < segmentCovered.length; i += 1) {
    if (segmentCovered[i] === 1) {
      covered += points[i + 1]! - points[i]!;
    }
  }
  return covered;
}

export async function attachCdpTelemetry(page: Page): Promise<CdpTelemetrySession> {
  let client: CDPSession | null = null;
  let profilerActive = false;
  let cssTrackingActive = false;
  const cssSheetLengths = new Map<string, number>();

  try {
    client = await page.context().newCDPSession(page);
    await client.send('Performance.enable').catch(() => {});

    await client.send('Profiler.enable').catch(() => {});
    await client
      .send('Profiler.startPreciseCoverage', { callCount: false, detailed: true })
      .then(() => {
        profilerActive = true;
      })
      .catch(() => {});

    client.on('CSS.styleSheetAdded', (ev: { header?: { styleSheetId?: string; length?: number } }) => {
      if (ev.header?.styleSheetId && typeof ev.header.length === 'number') {
        cssSheetLengths.set(ev.header.styleSheetId, ev.header.length);
      }
    });
    await client.send('DOM.enable').catch(() => {});
    await client.send('CSS.enable').catch(() => {});
    await client
      .send('CSS.startRuleUsageTracking')
      .then(() => {
        cssTrackingActive = true;
      })
      .catch(() => {});
  } catch {
    client = null;
  }

  let disposed = false;

  const dispose = async () => {
    if (disposed || !client) return;
    disposed = true;
    await client.detach().catch(() => {});
  };

  const collect = async (): Promise<CdpCollectedTelemetry> => {
    if (!client || disposed) return { source: 'cdp' };
    const result: CdpCollectedTelemetry = { source: 'cdp' };

    try {
      const perfRes = (await client.send('Performance.getMetrics').catch(() => null)) as
        | { metrics?: Array<{ name: string; value: number }> }
        | null;

      const metricMap = new Map<string, number>();
      for (const item of perfRes?.metrics ?? []) {
        if (typeof item.name === 'string' && typeof item.value === 'number') {
          metricMap.set(item.name, item.value);
        }
      }

      const domCounters = (await client.send('Memory.getDOMCounters').catch(() => null)) as
        | { documents?: number; nodes?: number; jsEventListeners?: number }
        | null;

      result.dom = {
        domNodes: Math.round(metricMap.get('Nodes') ?? domCounters?.nodes ?? 0),
        documents: Math.round(metricMap.get('Documents') ?? domCounters?.documents ?? 0),
        frames: metricMap.has('Frames') ? Math.round(metricMap.get('Frames')!) : undefined,
        jsEventListeners: Math.round(
          metricMap.get('JSEventListeners') ?? domCounters?.jsEventListeners ?? 0
        ),
        layoutObjects: metricMap.has('LayoutObjects')
          ? Math.round(metricMap.get('LayoutObjects')!)
          : undefined,
      };

      const secToMs = (name: string): number | undefined => {
        const val = metricMap.get(name);
        return val !== undefined ? Math.round(val * 1000 * 10) / 10 : undefined;
      };

      result.cpuRendering = {
        layoutCount: metricMap.has('LayoutCount')
          ? Math.round(metricMap.get('LayoutCount')!)
          : undefined,
        layoutDurationMs: secToMs('LayoutDuration'),
        recalcStyleCount: metricMap.has('RecalcStyleCount')
          ? Math.round(metricMap.get('RecalcStyleCount')!)
          : undefined,
        recalcStyleDurationMs: secToMs('RecalcStyleDuration'),
        scriptDurationMs: secToMs('ScriptDuration'),
        v8CompileDurationMs: secToMs('V8CompileDuration'),
        taskDurationMs: secToMs('TaskDuration'),
      };

      const usedHeap = metricMap.get('JSHeapUsedSize');
      const totalHeap = metricMap.get('JSHeapTotalSize');
      if (typeof usedHeap === 'number' && typeof totalHeap === 'number') {
        result.memory = {
          jsHeapUsedBytes: Math.round(usedHeap),
          jsHeapTotalBytes: Math.round(totalHeap),
        };
      }

      let totalJsBytes = 0;
      let unusedJsBytes = 0;
      if (profilerActive) {
        const covRes = (await client
          .send('Profiler.takePreciseCoverage')
          .catch(() => null)) as {
          result?: Array<{
            url?: string;
            functions?: Array<{
              ranges?: Array<{ startOffset: number; endOffset: number; count: number }>;
            }>;
          }>;
        } | null;
        await client.send('Profiler.stopPreciseCoverage').catch(() => {});

        for (const script of covRes?.result ?? []) {
          if (!script.url || !script.url.startsWith('http')) continue;
          let scriptLen = 0;
          const allRanges: Array<{ startOffset: number; endOffset: number; count: number }> = [];
          for (const fn of script.functions ?? []) {
            for (const r of fn.ranges ?? []) {
              if (r.endOffset > scriptLen) scriptLen = r.endOffset;
              allRanges.push({
                startOffset: r.startOffset,
                endOffset: r.endOffset,
                count: r.count,
              });
            }
          }
          if (scriptLen > 0) {
            const covered = computeV8ScriptCoveredBytes(allRanges);
            totalJsBytes += scriptLen;
            unusedJsBytes += Math.max(0, scriptLen - covered);
          }
        }
      }

      let totalCssBytes = 0;
      let unusedCssBytes = 0;
      if (cssTrackingActive) {
        const cssRes = (await client
          .send('CSS.stopRuleUsageTracking')
          .catch(() => null)) as {
          ruleUsage?: Array<{
            styleSheetId: string;
            startOffset: number;
            endOffset: number;
            used: boolean;
          }>;
        } | null;

        const usedBySheet = new Map<string, OffsetRange[]>();
        const maxEndBySheet = new Map<string, number>();
        for (const rule of cssRes?.ruleUsage ?? []) {
          const prevMax = maxEndBySheet.get(rule.styleSheetId) ?? 0;
          if (rule.endOffset > prevMax) {
            maxEndBySheet.set(rule.styleSheetId, rule.endOffset);
          }
          if (rule.used) {
            const arr = usedBySheet.get(rule.styleSheetId) ?? [];
            arr.push({ startOffset: rule.startOffset, endOffset: rule.endOffset });
            usedBySheet.set(rule.styleSheetId, arr);
          }
        }

        const allSheetIds = new Set([
          ...cssSheetLengths.keys(),
          ...maxEndBySheet.keys(),
        ]);
        for (const sheetId of allSheetIds) {
          const sheetTotal = Math.max(
            cssSheetLengths.get(sheetId) ?? 0,
            maxEndBySheet.get(sheetId) ?? 0
          );
          if (sheetTotal <= 0) continue;
          const covered = computeCoveredBytes(usedBySheet.get(sheetId) ?? []);
          totalCssBytes += sheetTotal;
          unusedCssBytes += Math.max(0, sheetTotal - covered);
        }
      }

      if (totalJsBytes > 0 || totalCssBytes > 0) {
        result.coverage = {
          unusedJsBytes,
          totalJsBytes,
          unusedCssBytes,
          totalCssBytes,
        };
      }
    } finally {
      await dispose();
    }

    return result;
  };

  return { collect, dispose };
}
