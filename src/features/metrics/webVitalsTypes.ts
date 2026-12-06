export type CoreVitalName = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';

export type MetricRating = 'good' | 'needs-improvement' | 'poor';

export type NavigationType =
  | 'navigate'
  | 'reload'
  | 'back-forward'
  | 'prerender'
  | 'spa-soft'
  | 'unknown';

export type VitalUnit = 'ms' | 'score';

export interface MetricThreshold {
  good: number;
  poor: number;
  unit: VitalUnit;
  label: string;
}

export interface VitalsAttribution {
  target?: string;
  eventType?: string;
  loadState?: string;
  largestShiftTarget?: string;
  timeToFirstByte?: number;
  resourceLoadDelay?: number;
  resourceLoadDuration?: number;
  elementRenderDelay?: number;
  navigationEntryName?: string;
  [key: string]: string | number | boolean | undefined;
}

export interface VitalSample {
  name: CoreVitalName;
  value: number;
  rating: MetricRating;
  navigationType: NavigationType;
  timestamp: number;
  attribution?: VitalsAttribution;
}

export interface LongTaskSummary {
  count: number;
  totalDurationMs: number;
  maxDurationMs: number;
}

export interface NavigationTimingSummary {
  redirectMs: number;
  dnsLookupMs: number;
  tcpConnectMs: number;
  tlsHandshakeMs: number;
  ttfbMs: number;
  responseDownloadMs: number;
  domInteractiveMs: number;
  domContentLoadedMs: number;
  loadEventMs: number;
}

export interface NetworkResourceSummary {
  totalRequests: number;
  cachedRequests: number;
  transferBytes: number;
  decodedBodyBytes: number;
}

export interface DomPerfSummary {
  domNodes: number;
  documents?: number;
  frames?: number;
  jsEventListeners?: number;
  layoutObjects?: number;
}

export interface CpuRenderingSummary {
  tbtMs: number;
  fpMs?: number;
  layoutShiftCount?: number;
  layoutCount?: number;
  layoutDurationMs?: number;
  recalcStyleCount?: number;
  recalcStyleDurationMs?: number;
  scriptDurationMs?: number;
  v8CompileDurationMs?: number;
  taskDurationMs?: number;
}

export interface MemoryPerfSummary {
  jsHeapUsedBytes: number;
  jsHeapTotalBytes: number;
}

export interface CodeCoverageSummary {
  unusedJsBytes: number;
  totalJsBytes: number;
  unusedCssBytes: number;
  totalCssBytes: number;
}

export interface CpuHotFunctionEntry {
  functionName: string;
  url: string;
  lineNumber?: number;
  columnNumber?: number;
  parentFunctionName?: string;
  selfTimeMs: number;
  selfPct: number;
  hitCount: number;
}

export interface CpuScriptSummary {
  url: string;
  selfTimeMs: number;
  selfPct: number;
}

export interface CpuProfileSummary {
  totalSampledMs: number;
  totalPageJsMs: number;
  sampleCount: number;
  topScripts?: CpuScriptSummary[];
  hotFunctions: CpuHotFunctionEntry[];
}

export interface ClientPerfTelemetry {
  source: 'browser' | 'cdp';
  navigation?: NavigationTimingSummary;
  network?: NetworkResourceSummary;
  dom?: DomPerfSummary;
  cpuRendering?: CpuRenderingSummary;
  memory?: MemoryPerfSummary;
  coverage?: CodeCoverageSummary;
  cpuProfile?: CpuProfileSummary;
}

export interface StepVitalsRecord {
  stepId: string;
  stepOrder: number;
  stepLabel?: string;
  actionId?: string;
  pageUrl: string;
  pagePathname: string;
  navigationType: NavigationType;
  settleWindowMs: number;
  lcp?: VitalSample | null;
  inp?: VitalSample | null;
  cls?: VitalSample | null;
  fcp?: VitalSample | null;
  ttfb?: VitalSample | null;
  longTasks?: LongTaskSummary;
  clientPerf?: ClientPerfTelemetry;
  overallRating: MetricRating | null;
  capturedAt: number;
}

export interface PageVitalsRecord {
  pageId: string;
  pageUrl: string;
  pathname: string;
  navigationType: NavigationType;
  lcp?: VitalSample | null;
  inp?: VitalSample | null;
  cls?: VitalSample | null;
  fcp?: VitalSample | null;
  ttfb?: VitalSample | null;
  longTasks?: LongTaskSummary;
  clientPerf?: ClientPerfTelemetry;
  overallRating: MetricRating | null;
  capturedAt: number;
}

export interface LongTaskEventPayload {
  startTime: number;
  durationMs: number;
  attributionName?: string;
}

export interface VitalsEvent {
  sessionId?: string;
  runId?: string;
  documentId: string;
  url: string;
  navigationType: NavigationType;
  metric?: VitalSample;
  longTask?: LongTaskEventPayload;
  timestamp: number;
}

export interface CollectorInjector {
  injectBeforeLoad(script: string): Promise<void>;
  onMessage(cb: (payload: VitalsEvent) => void): void;
}

export interface VitalsCollectorConfig {
  settleWindowMs: number;
  compareTolerancePct: number;
  regressionThresholdPct: number;
}

export interface PercentileMetricSummary {
  metric: CoreVitalName;
  p75: number | null;
  rating: MetricRating | null;
  sampleCount: number;
  unit: VitalUnit;
}

export type VitalsSummary = Record<CoreVitalName, PercentileMetricSummary> & {
  overallRating: MetricRating | null;
};

export type ComparisonTrend = 'improved' | 'regressed' | 'same';

export interface MetricDelta {
  metric: CoreVitalName;
  baseline: number | null;
  current: number | null;
  deltaAbs: number | null;
  deltaPct: number | null;
  baselineRating: MetricRating | null;
  currentRating: MetricRating | null;
  trend: ComparisonTrend;
  regressedByBucketDrop: boolean;
  regressedByThreshold: boolean;
}
