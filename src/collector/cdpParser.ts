import type { RawAuditIssue } from '../scan/cdp/auditsCollector';
import type { NetworkObservations } from '../scan/cdp/networkCollector';
import type { AxObservations } from '../scan/checks/axEvaluator';
import type {
  ClientPerfTelemetry,
  CpuHotFunctionEntry,
  CpuProfileSummary,
  CpuRenderingSummary,
  CpuScriptSummary,
} from '../features/metrics/webVitalsTypes';

export interface CdpCollectedTelemetry {
  source: 'cdp';
  dom?: ClientPerfTelemetry['dom'];
  cpuRendering?: Partial<CpuRenderingSummary>;
  memory?: ClientPerfTelemetry['memory'];
  coverage?: ClientPerfTelemetry['coverage'];
  cpuProfile?: CpuProfileSummary;
  /** Raw browser-reported issues; `undefined` means Audits was unavailable, `[]` means none. */
  auditIssues?: RawAuditIssue[];
  /** Passive network observations; `undefined` means the Network domain was unavailable. */
  network?: NetworkObservations;
  /** Accessibility-tree violations; `undefined` means the tree could not be read. */
  ax?: AxObservations;
}

export interface RawCpuProfileCallFrame {
  functionName?: string;
  url?: string;
  lineNumber?: number;
  columnNumber?: number;
  scriptId?: string | number;
}

export interface RawCpuProfileNode {
  id: number;
  parent?: number;
  children?: number[];
  callFrame?: RawCpuProfileCallFrame;
}

export interface RawV8CpuProfile {
  nodes?: RawCpuProfileNode[];
  samples?: number[];
  timeDeltas?: number[];
}

export interface RawCpuTraceEvent {
  name?: string;
  cat?: string;
  id?: string;
  tid?: number;
  args?: {
    data?: {
      timeDeltas?: number[];
      cpuProfile?: RawV8CpuProfile;
    };
  };
}

export interface OffsetRange {
  startOffset: number;
  endOffset: number;
}

export interface V8CoverageRange {
  startOffset: number;
  endOffset: number;
  count: number;
}

export interface V8ScriptCoverage {
  scriptId?: string;
  url?: string;
  functions?: Array<{ ranges?: V8CoverageRange[] }>;
}

export interface CssRuleUsageEntry {
  styleSheetId: string;
  startOffset: number;
  endOffset: number;
  used: boolean;
}

export function computeCoveredBytes(ranges: readonly OffsetRange[]): number {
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
export function computeV8ScriptCoveredBytes(ranges: readonly V8CoverageRange[]): number {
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
  const byLengthDesc = [...ranges].sort((a, b) => {
    const lenDiff = b.endOffset - b.startOffset - (a.endOffset - a.startOffset);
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

interface ProfileStreamState {
  nodeMap: Map<number, RawCpuProfileCallFrame>;
  parentMap: Map<number, number>;
  samples: Array<{ nodeId: number; deltaUs: number }>;
}

const INTERNAL_FRAME_NAMES = new Set([
  '',
  '(root)',
  '(program)',
  '(idle)',
  '(garbage collector)',
  '(anonymous)',
]);

function findReadableCaller(
  stream: ProfileStreamState,
  startNodeId: number,
  selfName: string
): string | undefined {
  let cur = stream.parentMap.get(startNodeId);
  let fallback: string | undefined;
  const seen = new Set<number>([startNodeId]);
  for (let depth = 0; depth < 16 && cur !== undefined; depth += 1) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const frame = stream.nodeMap.get(cur);
    const name = frame?.functionName?.trim() ?? '';
    if (name && !INTERNAL_FRAME_NAMES.has(name) && name !== selfName) {
      if (name.length > 2) return name;
      if (!fallback) fallback = name;
    }
    cur = stream.parentMap.get(cur);
  }
  return fallback;
}

function accumulateCpuStream(
  stream: ProfileStreamState,
  profile: RawV8CpuProfile | undefined,
  externalTimeDeltas?: number[]
): void {
  if (!profile) return;
  for (const node of profile.nodes ?? []) {
    if (typeof node.id !== 'number') continue;
    if (node.callFrame) {
      stream.nodeMap.set(node.id, node.callFrame);
    }
    if (typeof node.parent === 'number') {
      stream.parentMap.set(node.id, node.parent);
    }
    for (const childId of node.children ?? []) {
      if (typeof childId === 'number') {
        stream.parentMap.set(childId, node.id);
      }
    }
  }
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? externalTimeDeltas ?? [];
  for (let i = 0; i < samples.length; i += 1) {
    const nodeId = samples[i];
    if (typeof nodeId !== 'number') continue;
    const rawDelta = deltas[i];
    const deltaUs =
      typeof rawDelta === 'number' && Number.isFinite(rawDelta) && rawDelta > 0
        ? rawDelta
        : 200;
    stream.samples.push({ nodeId, deltaUs });
  }
}

/**
 * Summarizes either a CDP `Profiler.stop` profile or Chrome `Tracing.dataCollected`
 * `disabled-by-default-v8.cpu_profiler` trace events into top page JS hot functions.
 */
export function summarizeV8CpuProfile(input: {
  cpuProfile?: RawV8CpuProfile;
  traceEvents?: readonly RawCpuTraceEvent[];
  maxFunctions?: number;
}): CpuProfileSummary | undefined {
  const streams = new Map<string, ProfileStreamState>();
  const getStream = (key: string): ProfileStreamState => {
    let existing = streams.get(key);
    if (!existing) {
      existing = { nodeMap: new Map(), parentMap: new Map(), samples: [] };
      streams.set(key, existing);
    }
    return existing;
  };

  if (input.cpuProfile) {
    accumulateCpuStream(getStream('cdp-profiler'), input.cpuProfile);
  }

  for (const ev of input.traceEvents ?? []) {
    if (ev.name !== 'Profile' && ev.name !== 'ProfileChunk') continue;
    const streamKey = String(ev.id ?? ev.tid ?? 'trace-0');
    accumulateCpuStream(
      getStream(streamKey),
      ev.args?.data?.cpuProfile,
      ev.args?.data?.timeDeltas
    );
  }

  if (streams.size === 0) return undefined;

  let activeSampledUs = 0;
  let totalPageJsUs = 0;
  let sampleCount = 0;
  const scriptUs = new Map<string, number>();
  const aggregated = new Map<
    string,
    {
      functionName: string;
      url: string;
      lineNumber?: number;
      columnNumber?: number;
      parentFunctionName?: string;
      selfUs: number;
      hitCount: number;
    }
  >();

  for (const stream of streams.values()) {
    for (const sample of stream.samples) {
      const frame = stream.nodeMap.get(sample.nodeId);
      if (!frame) continue;
      if (frame.functionName === '(idle)') continue;

      sampleCount += 1;
      activeSampledUs += sample.deltaUs;

      const url = typeof frame.url === 'string' ? frame.url : '';
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        continue;
      }

      totalPageJsUs += sample.deltaUs;
      scriptUs.set(url, (scriptUs.get(url) ?? 0) + sample.deltaUs);

      const functionName = frame.functionName?.trim() || '(anonymous)';
      const lineNumber =
        typeof frame.lineNumber === 'number' && frame.lineNumber >= 0
          ? frame.lineNumber
          : undefined;
      const columnNumber =
        typeof frame.columnNumber === 'number' && frame.columnNumber >= 0
          ? frame.columnNumber
          : undefined;
      const key = `${functionName}\0${url}\0${lineNumber ?? -1}`;
      const existing = aggregated.get(key);
      if (existing) {
        existing.selfUs += sample.deltaUs;
        existing.hitCount += 1;
      } else {
        aggregated.set(key, {
          functionName,
          url,
          lineNumber,
          columnNumber,
          parentFunctionName: findReadableCaller(
            stream,
            sample.nodeId,
            functionName
          ),
          selfUs: sample.deltaUs,
          hitCount: 1,
        });
      }
    }
  }

  if (sampleCount === 0 && aggregated.size === 0) return undefined;

  const pctDenom = totalPageJsUs > 0 ? totalPageJsUs : activeSampledUs;
  const maxFunctions = Math.max(1, input.maxFunctions ?? 8);

  const topScripts: CpuScriptSummary[] = Array.from(scriptUs.entries())
    .map(([url, us]) => ({
      url,
      selfTimeMs: Math.round((us / 1000) * 10) / 10,
      selfPct: pctDenom > 0 ? Math.round((us / pctDenom) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.selfTimeMs - a.selfTimeMs)
    .slice(0, 5);

  const hotFunctions: CpuHotFunctionEntry[] = Array.from(aggregated.values())
    .map((entry) => ({
      functionName: entry.functionName,
      url: entry.url,
      ...(entry.lineNumber !== undefined ? { lineNumber: entry.lineNumber } : {}),
      ...(entry.columnNumber !== undefined ? { columnNumber: entry.columnNumber } : {}),
      ...(entry.parentFunctionName
        ? { parentFunctionName: entry.parentFunctionName }
        : {}),
      selfTimeMs: Math.round((entry.selfUs / 1000) * 10) / 10,
      selfPct:
        pctDenom > 0 ? Math.round((entry.selfUs / pctDenom) * 1000) / 10 : 0,
      hitCount: entry.hitCount,
    }))
    .sort((a, b) => {
      if (b.selfTimeMs !== a.selfTimeMs) return b.selfTimeMs - a.selfTimeMs;
      if (b.hitCount !== a.hitCount) return b.hitCount - a.hitCount;
      return a.functionName.localeCompare(b.functionName);
    })
    .slice(0, maxFunctions);

  return {
    totalSampledMs: Math.round((activeSampledUs / 1000) * 10) / 10,
    totalPageJsMs: Math.round((totalPageJsUs / 1000) * 10) / 10,
    sampleCount,
    ...(topScripts.length > 0 ? { topScripts } : {}),
    hotFunctions,
  };
}

export function buildCdpCollectedTelemetry(input: {
  perfMetrics?: Array<{ name: string; value: number }>;
  domCounters?: { documents?: number; nodes?: number; jsEventListeners?: number } | null;
  jsCoverage?: V8ScriptCoverage[];
  jsScriptUrls?: ReadonlyMap<string, string>;
  cssRuleUsage?: CssRuleUsageEntry[];
  cssSheetLengths?: ReadonlyMap<string, number>;
  cpuProfile?: RawV8CpuProfile;
  traceEvents?: readonly RawCpuTraceEvent[];
}): CdpCollectedTelemetry {
  const metricMap = new Map<string, number>();
  for (const item of input.perfMetrics ?? []) {
    if (typeof item.name === 'string' && typeof item.value === 'number') {
      metricMap.set(item.name, item.value);
    }
  }

  const dom: ClientPerfTelemetry['dom'] = {
    domNodes: Math.round(metricMap.get('Nodes') ?? input.domCounters?.nodes ?? 0),
    documents: Math.round(metricMap.get('Documents') ?? input.domCounters?.documents ?? 0),
    frames: metricMap.has('Frames') ? Math.round(metricMap.get('Frames')!) : undefined,
    jsEventListeners: Math.round(
      metricMap.get('JSEventListeners') ?? input.domCounters?.jsEventListeners ?? 0
    ),
    layoutObjects: metricMap.has('LayoutObjects')
      ? Math.round(metricMap.get('LayoutObjects')!)
      : undefined,
  };

  const secToMs = (name: string): number | undefined => {
    const val = metricMap.get(name);
    return val !== undefined ? Math.round(val * 1000 * 10) / 10 : undefined;
  };

  const cpuRendering: Partial<CpuRenderingSummary> = {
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
  const memory: ClientPerfTelemetry['memory'] =
    typeof usedHeap === 'number' && typeof totalHeap === 'number'
      ? {
          jsHeapUsedBytes: Math.round(usedHeap),
          jsHeapTotalBytes: Math.round(totalHeap),
        }
      : undefined;

  let totalJsBytes = 0;
  let unusedJsBytes = 0;
  for (const script of input.jsCoverage ?? []) {
    const resolvedUrl =
      script.url || (script.scriptId ? input.jsScriptUrls?.get(script.scriptId) : undefined);
    if (!resolvedUrl || !resolvedUrl.startsWith('http')) continue;
    let scriptLen = 0;
    const allRanges: V8CoverageRange[] = [];
    for (const fn of script.functions ?? []) {
      for (const r of fn.ranges ?? []) {
        if (r.endOffset > scriptLen) scriptLen = r.endOffset;
        allRanges.push(r);
      }
    }
    if (scriptLen > 0) {
      const covered = computeV8ScriptCoveredBytes(allRanges);
      totalJsBytes += scriptLen;
      unusedJsBytes += Math.max(0, scriptLen - covered);
    }
  }

  let totalCssBytes = 0;
  let unusedCssBytes = 0;
  const usedBySheet = new Map<string, OffsetRange[]>();
  const maxEndBySheet = new Map<string, number>();
  for (const rule of input.cssRuleUsage ?? []) {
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
    ...(input.cssSheetLengths?.keys() ?? []),
    ...maxEndBySheet.keys(),
  ]);
  for (const sheetId of allSheetIds) {
    const sheetTotal = Math.max(
      input.cssSheetLengths?.get(sheetId) ?? 0,
      maxEndBySheet.get(sheetId) ?? 0
    );
    if (sheetTotal <= 0) continue;
    const covered = computeCoveredBytes(usedBySheet.get(sheetId) ?? []);
    totalCssBytes += sheetTotal;
    unusedCssBytes += Math.max(0, sheetTotal - covered);
  }

  const coverage: ClientPerfTelemetry['coverage'] =
    totalJsBytes > 0 || totalCssBytes > 0
      ? {
          unusedJsBytes,
          totalJsBytes,
          unusedCssBytes,
          totalCssBytes,
        }
      : undefined;

  const cpuProfile = summarizeV8CpuProfile({
    cpuProfile: input.cpuProfile,
    traceEvents: input.traceEvents,
  });

  return {
    source: 'cdp',
    dom,
    cpuRendering,
    ...(memory ? { memory } : {}),
    ...(coverage ? { coverage } : {}),
    ...(cpuProfile ? { cpuProfile } : {}),
  };
}
