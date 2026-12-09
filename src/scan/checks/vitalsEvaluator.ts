import type { PageVitalsRecord } from '../../features/metrics/webVitalsTypes';
import type { CheckOutcome, IssueSeverity } from '../contracts';
import type { PerfBudget } from '../profiles';
import { sanitizeScanDisplayUrl, sanitizeSelector } from '../redact';

export interface VitalsEvaluationInput {
  pageId: string;
  pageUrl: string;
  vitals: PageVitalsRecord | undefined;
  budget: PerfBudget;
  /** Severity the domain profile gives PERFORMANCE_BUDGET failures. */
  failSeverity: IssueSeverity;
}

/**
 * Turns the page's Cumulative Layout Shift into a check. The finding names the element that
 * shifted most (when the browser reported one) so the fix has somewhere to start. Returns nothing
 * if CLS was not measured, so an unmeasured page is not passed.
 */
export function evaluateLayoutShift(input: VitalsEvaluationInput): CheckOutcome[] {
  const cls = input.vitals?.cls;
  if (!cls || typeof cls.value !== 'number' || !Number.isFinite(cls.value)) return [];

  const { warn, fail } = input.budget.cumulativeLayoutShift;
  const level = cls.value >= fail ? 'fail' : cls.value >= warn ? 'warn' : 'ok';
  const culprit = cls.attribution?.largestShiftTarget
    ? sanitizeSelector(cls.attribution.largestShiftTarget)
    : undefined;
  const value = Math.round(cls.value * 1000) / 1000;

  const failed = level !== 'ok';
  return [
    {
      id: `${input.pageId}:perf-layout-shift`,
      ruleId: 'perf-layout-shift',
      checkType: 'PerformanceBudget',
      status: failed ? 'FAIL' : 'PASS',
      ...(failed
        ? {
            category: 'PERFORMANCE_BUDGET' as const,
            severity: level === 'warn' ? ('low' as const) : input.failSeverity,
          }
        : {}),
      pageId: input.pageId,
      pageUrl: sanitizeScanDisplayUrl(input.pageUrl),
      target: culprit && failed ? culprit : 'document',
      evidence: {
        expected: `Cumulative Layout Shift at most ${warn}`,
        observed: failed
          ? `CLS ${value}${culprit ? `; largest shift: ${culprit}` : ''}`
          : `CLS ${value}`,
      },
      occurrenceCount: 1,
    },
  ];
}
