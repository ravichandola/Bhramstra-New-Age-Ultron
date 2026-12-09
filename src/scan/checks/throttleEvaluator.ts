import type { CheckOutcome, CoverageEvent, IssueSeverity, ThrottleProfileId } from '../contracts';
import type { ResilienceProbe } from '../resilienceProbe';
import { MIN_BASELINE_TEXT } from './faultEvaluator';
import { sanitizeEvidenceText, sanitizeScanDisplayUrl, sanitizeScanPath, sanitizeSelector } from '../redact';

/** Throttled load must take this many times the normal load before it counts as slow... */
export const SLOW_LOAD_RATIO = 3;
/** ...and also pass this absolute floor, so a fast baseline on a slow machine cannot trigger it alone. */
export const SLOW_LOAD_FLOOR_MS = 8000;
/** Fraction of visible text that may disappear under throttling before the page counts as stuck. */
export const STUCK_CONTENT_LOSS = 0.5;
/** How much more layout shift throttling may add over the normal load. */
export const SLOW_LAYOUT_SHIFT_DELTA = 0.1;

const PROFILE_LABEL: Record<ThrottleProfileId, string> = {
  slow_4g: 'a slow 4G connection',
};

/** What one load of a page produced. Numbers and counts only; page text never leaves the browser. */
export interface LoadSample {
  /** Milliseconds from navigation start until the page settled. */
  loadMs: number;
  probe: ResilienceProbe;
  /** Cumulative layout shift; absent when the browser did not measure it. */
  cls?: number;
  /** Selector of the element that shifted most, when the browser named one. */
  shiftTarget?: string;
}

export interface SlowestRequest {
  /** URL or path of the slowest request; redacted before it is reported. */
  url: string;
  /** Response size, when the request finished. */
  bytes?: number;
  /** The request had not finished when the scan stopped waiting. */
  unfinished?: boolean;
}

/** One page loaded normally (baseline) and once under throttling. */
export interface ThrottleRun {
  profile: ThrottleProfileId;
  baseline: LoadSample;
  /** Null when the page could not be inspected under throttling. */
  throttled: LoadSample | null;
  /**
   * Set instead of `throttled` when the page had still not loaded after the full time limit. That
   * is a result in itself: a normal load was quick, the slow one never finished.
   */
  throttledTimeout?: { afterMs: number; slowest?: SlowestRequest };
  /** Slowest request seen under throttling, named in the slow-load evidence. */
  slowest?: SlowestRequest;
}

export interface ThrottleEvaluationInput {
  pageId: string;
  pageUrl: string;
  run: ThrottleRun;
  /** Severity the domain profile gives SLOW_NETWORK failures. */
  failSeverity: IssueSeverity;
}

export interface ThrottleEvaluationResult {
  outcomes: CheckOutcome[];
  coverageEvents: CoverageEvent[];
}

const seconds = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(Math.round(ms / 100) / 10).toFixed(1)}s`;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const kb = (bytes: number): string => `${Math.round(bytes / 1024)} KB`;

/**
 * Judges how a page copes with a slow connection. Every rule compares with the page's own normal
 * load, so a slow scan machine does not create findings by itself. Conservative: a page that is
 * only a little slower, keeps its content and does not shift passes.
 */
export function evaluateThrottleRun(input: ThrottleEvaluationInput): ThrottleEvaluationResult {
  const { run } = input;
  const pageUrl = sanitizeScanDisplayUrl(input.pageUrl);
  const where = PROFILE_LABEL[run.profile];
  const base = {
    checkType: 'Throttling' as const,
    pageId: input.pageId,
    pageUrl,
    target: 'document',
    occurrenceCount: 1,
  };
  const idBase = `${input.pageId}:${run.profile}`;

  if (!run.throttled && run.throttledTimeout && run.throttledTimeout.afterMs > run.baseline.loadMs * SLOW_LOAD_RATIO) {
    const { afterMs, slowest } = run.throttledTimeout;
    // Evidence is capped at 140 characters, so this stays short.
    const detail = slowest ? `; waiting on ${sanitizeScanPath(slowest.url)}` : '';
    return {
      outcomes: [
        {
          ...base,
          id: `${idBase}:slow-load`,
          ruleId: 'slow-load',
          status: 'FAIL',
          category: 'SLOW_NETWORK',
          severity: input.failSeverity,
          evidence: {
            expected: `The page loads in a reasonable time on ${where}`,
            observed: sanitizeEvidenceText(
              `On ${where} the page was still loading after ${seconds(afterMs)} (${seconds(run.baseline.loadMs)} normally); possible problem${detail}`,
              240
            ),
          },
        },
      ],
      coverageEvents: [],
    };
  }

  if (!run.throttled) {
    return {
      outcomes: [],
      coverageEvents: [
        {
          code: 'throttling_skipped',
          message: `The page could not be inspected on ${where}`,
          pageId: input.pageId,
          target: pageUrl,
          count: 1,
        },
      ],
    };
  }

  const { baseline, throttled } = run;
  const outcomes: CheckOutcome[] = [];

  if (throttled.loadMs > baseline.loadMs * SLOW_LOAD_RATIO && throttled.loadMs > SLOW_LOAD_FLOOR_MS) {
    const detail = run.slowest?.unfinished
      ? ' (still loading)'
      : typeof run.slowest?.bytes === 'number'
        ? ` (${kb(run.slowest.bytes)})`
        : '';
    const slowest = run.slowest ? `; slowest: ${sanitizeScanPath(run.slowest.url)}${detail}` : '';
    outcomes.push({
      ...base,
      id: `${idBase}:slow-load`,
      ruleId: 'slow-load',
      status: 'FAIL',
      category: 'SLOW_NETWORK',
      severity: input.failSeverity,
      evidence: {
        expected: `The page loads in a reasonable time on ${where}`,
        observed: sanitizeEvidenceText(
          `On ${where} the page took ${seconds(throttled.loadMs)} to load (${seconds(baseline.loadMs)} normally); possible problem${slowest}`,
          240
        ),
      },
    });
  }

  const lost =
    baseline.probe.textLength >= MIN_BASELINE_TEXT
      ? 1 - throttled.probe.textLength / baseline.probe.textLength
      : 0;
  const stillBusy = throttled.probe.busyCount > baseline.probe.busyCount;
  if (lost >= STUCK_CONTENT_LOSS || stillBusy) {
    const what =
      lost >= STUCK_CONTENT_LOSS
        ? `${Math.round(lost * 100)}% of the visible content was missing once loading settled`
        : 'a loading indicator was still showing once loading settled';
    outcomes.push({
      ...base,
      id: `${idBase}:slow-stuck`,
      ruleId: 'slow-stuck',
      status: 'FAIL',
      category: 'SLOW_NETWORK',
      severity: lost >= 0.9 ? 'high' : input.failSeverity,
      evidence: {
        expected: `The page shows its content on ${where}`,
        observed: `On ${where}: possible problem, ${what}`,
      },
    });
  }

  if (
    typeof throttled.cls === 'number' &&
    typeof baseline.cls === 'number' &&
    throttled.cls - baseline.cls >= SLOW_LAYOUT_SHIFT_DELTA
  ) {
    const culprit = throttled.shiftTarget ? sanitizeSelector(throttled.shiftTarget) : undefined;
    outcomes.push({
      ...base,
      id: `${idBase}:slow-layout-shift`,
      ruleId: 'slow-layout-shift',
      status: 'FAIL',
      category: 'SLOW_NETWORK',
      severity: input.failSeverity,
      ...(culprit ? { target: culprit } : {}),
      evidence: {
        expected: `The layout stays steady on ${where}`,
        observed: `On ${where}: possible problem, layout shift ${round3(throttled.cls)} against ${round3(baseline.cls)} normally${culprit ? `; largest shift: ${culprit}` : ''}`,
      },
    });
  }

  if (outcomes.length === 0) {
    outcomes.push({
      ...base,
      id: `${idBase}:slow-ok`,
      ruleId: 'slow-ok',
      status: 'PASS',
      evidence: {
        expected: `The page loads, shows its content and stays steady on ${where}`,
        observed: `On ${where} the page loaded in ${seconds(throttled.loadMs)}, against ${seconds(baseline.loadMs)} normally`,
      },
    });
  }
  return { outcomes, coverageEvents: [] };
}
