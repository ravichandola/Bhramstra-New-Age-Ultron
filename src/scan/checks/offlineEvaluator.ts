import type { CheckOutcome, CoverageEvent, IssueSeverity } from '../contracts';
import type { ResilienceProbe } from '../resilienceProbe';
import { sanitizeEvidenceText, sanitizeScanDisplayUrl } from '../redact';
import { CONTENT_LOSS_HIGH, CONTENT_LOSS_MEDIUM, MIN_BASELINE_TEXT, type FaultException } from './faultEvaluator';

const MAX_EXCEPTIONS_PER_RUN = 3;

/** One page watched while its connection was cut after it had loaded. */
export interface OfflineRun {
  /** What the page looked like just before the connection was cut. */
  before: ResilienceProbe;
  /** What it looked like after the watch period; null when the page could not be inspected then. */
  after: ResilienceProbe | null;
  /** Exceptions that appeared after the connection was cut (earlier ones are not the connection's fault). */
  newExceptions: FaultException[];
}

export interface OfflineEvaluationInput {
  pageId: string;
  pageUrl: string;
  run: OfflineRun;
  /** Severity the domain profile gives OFFLINE_HANDLING failures. */
  failSeverity: IssueSeverity;
}

export interface OfflineEvaluationResult {
  outcomes: CheckOutcome[];
  coverageEvents: CoverageEvent[];
}

const WHEN = 'When the connection is lost';

/**
 * Judges how a page copes with losing its connection after it loaded. Conservative on purpose: a
 * page that keeps its content and throws nothing passes even if it says nothing, because many pages
 * simply do nothing until the user acts. Only new exceptions and large content loss without any
 * error or offline message fail, and both are "possible problems", not proof.
 */
export function evaluateOfflineRun(input: OfflineEvaluationInput): OfflineEvaluationResult {
  const { run } = input;
  const pageUrl = sanitizeScanDisplayUrl(input.pageUrl);
  const expected = 'The page stays usable and tells the user when the connection is lost';
  const idBase = `${input.pageId}:offline`;
  const base = {
    checkType: 'ConnectionLoss' as const,
    pageId: input.pageId,
    pageUrl,
    target: 'document',
    occurrenceCount: 1,
  };

  if (!run.after) {
    return {
      outcomes: [],
      coverageEvents: [
        {
          code: 'offline_skipped',
          message: 'The page could not be inspected after the connection was cut',
          pageId: input.pageId,
          target: pageUrl,
          count: 1,
        },
      ],
    };
  }

  const outcomes: CheckOutcome[] = [];
  const messageAppeared = run.after.errorUiCount > run.before.errorUiCount;

  run.newExceptions.slice(0, MAX_EXCEPTIONS_PER_RUN).forEach((e, i) => {
    outcomes.push({
      ...base,
      id: `${idBase}:offline-exception:${i}`,
      ruleId: 'offline-exception',
      status: 'FAIL',
      category: 'OFFLINE_HANDLING',
      severity: input.failSeverity,
      evidence: {
        expected,
        observed: sanitizeEvidenceText(`${WHEN}: possible problem, uncaught ${e.errorClass}${e.where ? ` ${e.where}` : ''}`, 140),
      },
    });
  });

  if (!messageAppeared && run.before.textLength >= MIN_BASELINE_TEXT) {
    const lost = 1 - run.after.textLength / run.before.textLength;
    if (lost >= CONTENT_LOSS_MEDIUM) {
      outcomes.push({
        ...base,
        id: `${idBase}:offline-content-loss`,
        ruleId: 'offline-content-loss',
        status: 'FAIL',
        category: 'OFFLINE_HANDLING',
        severity: lost >= CONTENT_LOSS_HIGH ? 'high' : input.failSeverity,
        evidence: {
          expected,
          observed: `${WHEN}: possible problem, ${Math.round(lost * 100)}% of the visible content disappeared and no message appeared`,
        },
      });
    }
  }

  if (outcomes.length === 0) {
    outcomes.push({
      ...base,
      id: `${idBase}:offline-handled`,
      ruleId: 'offline-handled',
      status: 'PASS',
      evidence: {
        expected,
        observed: `${WHEN}: ${messageAppeared ? 'the page showed an offline or error message' : 'the page stayed usable'}`,
      },
    });
  }
  return { outcomes, coverageEvents: [] };
}
