import type { CheckOutcome, CoverageEvent, FaultKind, IssueSeverity } from '../contracts';
import type { ResilienceProbe } from '../resilienceProbe';
import { sanitizeEvidenceText, sanitizeScanDisplayUrl } from '../redact';

/** Pages with less visible text than this give no stable baseline for a content-loss comparison. */
export const MIN_BASELINE_TEXT = 200;
/** Fraction of visible text that may disappear before it counts as content loss. */
export const CONTENT_LOSS_MEDIUM = 0.5;
export const CONTENT_LOSS_HIGH = 0.9;
const MAX_EXCEPTIONS_PER_RUN = 3;

export interface FaultException {
  errorClass: string;
  /** `at /path/app.js:12:5`, already redacted; absent when the browser gave no location. */
  where?: string;
}

/** One page loaded once with one API failing. */
export interface FaultRun {
  kind: FaultKind;
  /** Redacted `GET /api/path` of the failing request. */
  endpoint: string;
  baseline: ResilienceProbe;
  /** Null when the page could not be inspected while the fault was active. */
  faulted: ResilienceProbe | null;
  /** Exceptions that were absent from the baseline visit. */
  newExceptions: FaultException[];
  /** Requests that were actually answered with the fault. Zero means nothing was tested. */
  faultedRequests: number;
}

export interface FaultEvaluationInput {
  pageId: string;
  pageUrl: string;
  run: FaultRun;
  /** Severity the domain profile gives FAULT_HANDLING failures. */
  failSeverity: IssueSeverity;
}

export interface FaultEvaluationResult {
  outcomes: CheckOutcome[];
  coverageEvents: CoverageEvent[];
}

const FAULT_PHRASE: Record<FaultKind, string> = {
  http_500: 'returns HTTP 500',
  network_error: 'fails with a network error',
  empty_body: 'returns an empty response',
};

/**
 * Judges how a page copes with one failing API. Conservative on purpose: a page that keeps its
 * content and throws nothing passes even without an error message, because the failing call may
 * simply not matter. Only new exceptions and large content loss without any error message fail.
 */
export function evaluateFaultRun(input: FaultEvaluationInput): FaultEvaluationResult {
  const { run } = input;
  const pageUrl = sanitizeScanDisplayUrl(input.pageUrl);
  const when = `When ${run.endpoint} ${FAULT_PHRASE[run.kind]}`;
  const expected = `The page stays usable and reports the failure when ${run.endpoint} fails`;
  // Endpoint is part of every id so several failing APIs on one page never collide.
  const idBase = `${input.pageId}:${run.kind}:${run.endpoint}`;
  const base = {
    checkType: 'FaultInjection' as const,
    pageId: input.pageId,
    pageUrl,
    target: run.endpoint,
    occurrenceCount: 1,
  };

  const skipped = (message: string): FaultEvaluationResult => ({
    outcomes: [],
    coverageEvents: [{ code: 'resilience_skipped', message, pageId: input.pageId, target: pageUrl, count: 1 }],
  });
  if (!run.faulted) return skipped(`The page could not be inspected while ${run.endpoint} was failing`);
  // The same page with no failure looks usable, so judging it would report a pass for a test that never ran.
  if (run.faultedRequests === 0) {
    return skipped(`The page never requested ${run.endpoint} while it was set to fail, so its failure handling was not tested`);
  }

  const outcomes: CheckOutcome[] = [];
  const errorMessageAppeared = run.faulted.errorUiCount > run.baseline.errorUiCount;

  run.newExceptions.slice(0, MAX_EXCEPTIONS_PER_RUN).forEach((e, i) => {
    outcomes.push({
      ...base,
      id: `${idBase}:fault-exception:${i}`,
      ruleId: 'fault-exception',
      status: 'FAIL',
      category: 'FAULT_HANDLING',
      severity: input.failSeverity,
      evidence: {
        expected,
        observed: sanitizeEvidenceText(
          `${when}: possible problem, uncaught ${e.errorClass}${e.where ? ` ${e.where}` : ''}`,
          160
        ),
      },
    });
  });

  if (!errorMessageAppeared && run.baseline.textLength >= MIN_BASELINE_TEXT) {
    const lost = 1 - run.faulted.textLength / run.baseline.textLength;
    if (lost >= CONTENT_LOSS_MEDIUM) {
      outcomes.push({
        ...base,
        id: `${idBase}:fault-content-loss`,
        ruleId: 'fault-content-loss',
        status: 'FAIL',
        category: 'FAULT_HANDLING',
        severity: lost >= CONTENT_LOSS_HIGH ? 'high' : input.failSeverity,
        evidence: {
          expected,
          observed: `${when}: possible problem, ${Math.round(lost * 100)}% of the visible content disappeared and no error message appeared`,
        },
      });
    }
  }

  if (outcomes.length === 0) {
    outcomes.push({
      ...base,
      id: `${idBase}:fault-handled`,
      ruleId: 'fault-handled',
      status: 'PASS',
      evidence: {
        expected,
        observed: `${when}: ${
          errorMessageAppeared ? 'the page showed an error message' : 'the page stayed usable'
        }`,
      },
    });
  }
  return { outcomes, coverageEvents: [] };
}
