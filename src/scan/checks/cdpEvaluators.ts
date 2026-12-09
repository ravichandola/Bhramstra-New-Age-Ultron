import type { CdpCollectedTelemetry } from '../../collector/cdpParser';
import {
  resolveScanDiagnostics,
  type CheckOutcome,
  type CoverageEvent,
  type IssueSeverity,
  type ScanDiagnostics,
} from '../contracts';
import type { CheckRuleId, DomainProfile } from '../profiles';
import { evaluateAuditIssues } from './auditsEvaluator';
import { evaluateNetwork } from './networkEvaluator';
import { evaluateAxObservations } from './axEvaluator';
import { sanitizeScanDisplayUrl } from '../redact';

export interface CdpEvaluationContext {
  pageId: string;
  pageUrl: string;
  domainProfile: DomainProfile;
  /** Undefined when no CDP session could be attached or collected. */
  telemetry: CdpCollectedTelemetry | undefined;
  /** Which runtime produced the telemetry; browser-native has no V8 Profiler domain. */
  runtime: 'playwright' | 'chrome-debugger';
  /** Which diagnostic groups to evaluate; omitted means all. Disabled groups add no findings or coverage notes. */
  diagnostics?: Partial<ScanDiagnostics>;
}

export interface CdpEvaluationResult {
  outcomes: CheckOutcome[];
  coverageEvents: CoverageEvent[];
}

interface Measured {
  ruleId: CheckRuleId;
  target: string;
  expected: string;
  observed: string;
  level: 'ok' | 'warn' | 'fail';
}

const fmt = (n: number) => n.toLocaleString('en-US');
const pct = (part: number, total: number) => Math.round((part / total) * 100);

function measure(ctx: CdpEvaluationContext, coverageEvents: CoverageEvent[]): Measured[] {
  const { telemetry, domainProfile } = ctx;
  const budget = domainProfile.perfBudget;
  const out: Measured[] = [];
  if (!telemetry) return out;

  const nodes = telemetry.dom?.domNodes;
  if (typeof nodes === 'number' && nodes > 0) {
    out.push({
      ruleId: 'perf-dom-size',
      target: 'document',
      expected: `At most ${fmt(budget.domNodes.warn)} DOM nodes`,
      observed: `${fmt(nodes)} DOM nodes`,
      level: nodes >= budget.domNodes.fail ? 'fail' : nodes >= budget.domNodes.warn ? 'warn' : 'ok',
    });
  }

  const listeners = telemetry.dom?.jsEventListeners;
  if (typeof listeners === 'number' && listeners > 0) {
    out.push({
      ruleId: 'perf-event-listeners',
      target: 'document',
      expected: `Fewer than ${fmt(budget.jsEventListeners.fail)} JS event listeners`,
      observed: `${fmt(listeners)} JS event listeners`,
      level: listeners >= budget.jsEventListeners.fail ? 'fail' : 'ok',
    });
  }

  const cov = telemetry.coverage;
  const jsKnown = !!cov && cov.totalJsBytes > 0;
  if (cov && jsKnown && cov.totalJsBytes >= budget.unusedJsPercent.minBytes) {
    const p = pct(cov.unusedJsBytes, cov.totalJsBytes);
    out.push({
      ruleId: 'perf-unused-js',
      target: 'scripts',
      expected: `At most ${budget.unusedJsPercent.fail}% unused JavaScript`,
      observed: `${p}% unused of ${fmt(cov.totalJsBytes)} bytes`,
      level: p >= budget.unusedJsPercent.fail ? 'fail' : 'ok',
    });
  } else if (!jsKnown && ctx.runtime === 'chrome-debugger') {
    coverageEvents.push({
      code: 'cdp_domain_unsupported',
      message: 'Unused JavaScript is not measurable in the in-browser Deep scan',
      pageId: ctx.pageId,
      target: sanitizeScanDisplayUrl(ctx.pageUrl),
      count: 1,
    });
  }

  if (cov && cov.totalCssBytes >= budget.unusedCssPercent.minBytes) {
    const p = pct(cov.unusedCssBytes, cov.totalCssBytes);
    out.push({
      ruleId: 'perf-unused-css',
      target: 'stylesheets',
      expected: `At most ${budget.unusedCssPercent.fail}% unused CSS`,
      observed: `${p}% unused of ${fmt(cov.totalCssBytes)} bytes`,
      level: p >= budget.unusedCssPercent.fail ? 'fail' : 'ok',
    });
  }
  return out;
}

/**
 * Turns raw CDP telemetry into check outcomes. Pure: no browser access, so both the
 * Playwright companion and the in-browser Deep scan share it. Missing telemetry becomes
 * a coverage event rather than a silent pass.
 */
export function evaluateCdpTelemetry(ctx: CdpEvaluationContext): CdpEvaluationResult {
  const coverageEvents: CoverageEvent[] = [];
  const pageUrl = sanitizeScanDisplayUrl(ctx.pageUrl);
  const enabled = resolveScanDiagnostics(ctx.diagnostics);
  if (!enabled.performance && !enabled.browserIssues && !enabled.network && !enabled.accessibility) {
    return { outcomes: [], coverageEvents };
  }

  if (!ctx.telemetry) {
    coverageEvents.push({
      code: 'cdp_unavailable',
      message: 'Browser diagnostics could not be collected for this page',
      pageId: ctx.pageId,
      target: pageUrl,
      count: 1,
    });
    return { outcomes: [], coverageEvents };
  }

  const failSeverity: IssueSeverity = ctx.domainProfile.severityDefaults.PERFORMANCE_BUDGET;
  const outcomes: CheckOutcome[] = (enabled.performance ? measure(ctx, coverageEvents) : []).map((m, i) => {
    const failed = m.level !== 'ok';
    const severity: IssueSeverity = m.level === 'warn' ? 'low' : failSeverity;
    return {
      id: `${ctx.pageId}:${m.ruleId}:${i}`,
      ruleId: m.ruleId,
      checkType: 'PerformanceBudget',
      status: failed ? 'FAIL' : 'PASS',
      ...(failed ? { category: 'PERFORMANCE_BUDGET' as const, severity } : {}),
      pageId: ctx.pageId,
      pageUrl,
      target: m.target,
      evidence: { expected: m.expected, observed: m.observed },
      occurrenceCount: 1,
    };
  });

  if (!enabled.browserIssues) {
    // Turned off by the user: no findings and no coverage note.
  } else if (ctx.telemetry.auditIssues) {
    const audits = evaluateAuditIssues({
      pageId: ctx.pageId,
      pageUrl: ctx.pageUrl,
      issues: ctx.telemetry.auditIssues,
    });
    outcomes.push(...audits.outcomes);
    if (audits.truncated > 0) {
      coverageEvents.push({
        code: 'collection_limit',
        message: `${audits.truncated} more browser-reported issue types were not listed`,
        pageId: ctx.pageId,
        target: pageUrl,
        count: audits.truncated,
      });
    }
  } else {
    coverageEvents.push({
      code: 'cdp_domain_unsupported',
      message: 'Browser-reported issues (Audits) are unavailable in this scan runtime',
      pageId: ctx.pageId,
      target: pageUrl,
      count: 1,
    });
  }

  if (!enabled.network) {
    // Turned off by the user.
  } else if (ctx.telemetry.network) {
    const net = evaluateNetwork({
      pageId: ctx.pageId,
      pageUrl: ctx.pageUrl,
      network: ctx.telemetry.network,
      budget: ctx.domainProfile.perfBudget,
    });
    outcomes.push(...net.outcomes);
    if (net.truncated > 0 || ctx.telemetry.network.truncated) {
      coverageEvents.push({
        code: 'collection_limit',
        message: 'Some network findings or responses were not listed',
        pageId: ctx.pageId,
        target: pageUrl,
        count: Math.max(1, net.truncated),
      });
    }
  } else {
    coverageEvents.push({
      code: 'cdp_domain_unsupported',
      message: 'Network and security-header checks are unavailable in this scan runtime',
      pageId: ctx.pageId,
      target: pageUrl,
      count: 1,
    });
  }

  if (!enabled.accessibility) {
    // Turned off by the user.
  } else if (ctx.telemetry.ax) {
    const ax = evaluateAxObservations({
      pageId: ctx.pageId,
      pageUrl: ctx.pageUrl,
      ax: ctx.telemetry.ax,
      defaultSeverity: ctx.domainProfile.severityDefaults.A11Y_VIOLATION,
    });
    outcomes.push(...ax.outcomes);
    if (ax.truncated > 0 || ctx.telemetry.ax.truncated) {
      coverageEvents.push({
        code: 'collection_limit',
        message: 'Some accessibility findings or nodes were not listed',
        pageId: ctx.pageId,
        target: pageUrl,
        count: Math.max(1, ax.truncated),
      });
    }
  } else {
    coverageEvents.push({
      code: 'cdp_domain_unsupported',
      message: 'Accessibility tree checks are unavailable in this scan runtime',
      pageId: ctx.pageId,
      target: pageUrl,
      count: 1,
    });
  }
  return { outcomes, coverageEvents };
}
