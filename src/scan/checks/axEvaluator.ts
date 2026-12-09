import type { CheckOutcome, IssueSeverity } from '../contracts';
import { sanitizeEvidenceText, sanitizeScanDisplayUrl } from '../redact';

/** Compact view of one non-ignored node of Chrome's accessibility tree. */
export interface AxNodeSummary {
  role: string;
  name: string;
  backendNodeId?: number;
  headingLevel?: number;
}

export type AxRuleId = 'ax-name' | 'ax-image-alt' | 'ax-heading' | 'ax-landmark';

export interface AxViolation {
  rule: AxRuleId;
  role: string;
  backendNodeId?: number;
  /** Stable text for dedupe and evidence; never contains page-authored names. */
  observed: string;
  expected: string;
  /** 'default' uses the profile's A11Y_VIOLATION severity; heading/landmark issues are lower. */
  weight: 'default' | 'minor';
}

/** Observations handed from the collector to the evaluator. Targets are already redacted. */
export interface AxObservations {
  nodeCount: number;
  truncated: boolean;
  violations: Array<AxViolation & { target: string }>;
}

/**
 * Roles whose accessible name must come from authored content. Form fields are intentionally
 * absent: the DOM label check already owns them, so findings are not reported twice.
 */
const NAMED_ROLES = new Set(['button', 'link', 'tab', 'menuitem']);
const IMAGE_ROLES = new Set(['img', 'image']);
const SINGLE_LANDMARKS = ['main', 'banner', 'contentinfo'] as const;

/** Pure rule engine over the AX tree (document order). */
export function findAxViolations(nodes: AxNodeSummary[]): AxViolation[] {
  const out: AxViolation[] = [];

  for (const n of nodes) {
    if (NAMED_ROLES.has(n.role) && n.name.trim() === '') {
      out.push({
        rule: 'ax-name',
        role: n.role,
        backendNodeId: n.backendNodeId,
        expected: 'Interactive controls have an accessible name',
        observed: `${n.role} has no accessible name`,
        weight: 'default',
      });
    } else if (IMAGE_ROLES.has(n.role) && n.name.trim() === '') {
      out.push({
        rule: 'ax-image-alt',
        role: n.role,
        backendNodeId: n.backendNodeId,
        expected: 'Informative images have a text alternative (decorative ones use alt="")',
        observed: 'image has no text alternative',
        weight: 'default',
      });
    }
  }

  let previousLevel = 0;
  for (const n of nodes) {
    if (n.role !== 'heading') continue;
    const level = n.headingLevel ?? 0;
    if (n.name.trim() === '') {
      out.push({
        rule: 'ax-heading',
        role: 'heading',
        backendNodeId: n.backendNodeId,
        expected: 'Headings have text',
        observed: `empty h${level || '?'} heading`,
        weight: 'minor',
      });
    }
    if (level > 0) {
      if (previousLevel > 0 && level > previousLevel + 1) {
        out.push({
          rule: 'ax-heading',
          role: 'heading',
          backendNodeId: n.backendNodeId,
          expected: 'Heading levels do not skip (h1, h2, h3 in order)',
          observed: `h${previousLevel} is followed by h${level}`,
          weight: 'minor',
        });
      }
      previousLevel = level;
    }
  }

  for (const role of SINGLE_LANDMARKS) {
    const matches = nodes.filter((n) => n.role === role);
    if (matches.length > 1) {
      out.push({
        rule: 'ax-landmark',
        role,
        backendNodeId: matches[1]?.backendNodeId,
        expected: `At most one ${role} landmark per page`,
        observed: `${matches.length} ${role} landmarks`,
        weight: role === 'main' ? 'default' : 'minor',
      });
    }
  }
  const navs = nodes.filter((n) => n.role === 'navigation');
  const navNames = new Map<string, AxNodeSummary[]>();
  for (const n of navs) navNames.set(n.name.trim(), [...(navNames.get(n.name.trim()) ?? []), n]);
  for (const group of navNames.values()) {
    if (navs.length > 1 && group.length > 1) {
      out.push({
        rule: 'ax-landmark',
        role: 'navigation',
        backendNodeId: group[1]?.backendNodeId,
        expected: 'Multiple navigation landmarks have distinct labels',
        observed: `${group.length} navigation landmarks share ${group[0]?.name.trim() ? 'one label' : 'no label'}`,
        weight: 'minor',
      });
    }
  }
  return out;
}

const MAX_A11Y_FINDINGS = 10;

export interface AxEvaluationInput {
  pageId: string;
  pageUrl: string;
  ax: AxObservations;
  /** Severity the domain profile assigns to A11Y_VIOLATION. */
  defaultSeverity: IssueSeverity;
}

export interface AxEvaluationResult {
  outcomes: CheckOutcome[];
  truncated: number;
}

/** Groups identical violations (same rule, observation and target), caps volume, maps to outcomes. */
export function evaluateAxObservations(input: AxEvaluationInput): AxEvaluationResult {
  const pageUrl = sanitizeScanDisplayUrl(input.pageUrl);
  const base = { checkType: 'Accessibility' as const, pageId: input.pageId, pageUrl };

  if (input.ax.violations.length === 0) {
    return {
      truncated: 0,
      outcomes: [
        {
          ...base,
          id: `${input.pageId}:ax:clear`,
          ruleId: 'ax-name',
          status: 'PASS',
          target: 'accessibility tree',
          evidence: {
            expected: 'Controls, images, headings and landmarks expose accessible structure',
            observed: `${input.ax.nodeCount} accessibility nodes checked, no violations`,
          },
          occurrenceCount: 1,
        },
      ],
    };
  }

  const grouped = new Map<string, { v: AxViolation & { target: string }; count: number }>();
  for (const v of input.ax.violations) {
    const key = [v.rule, v.observed, v.target].join('|');
    const hit = grouped.get(key);
    if (hit) hit.count += 1;
    else grouped.set(key, { v, count: 1 });
  }
  const entries = [...grouped.values()].sort(
    (a, b) => Number(a.v.weight === 'minor') - Number(b.v.weight === 'minor')
  );
  const kept = entries.slice(0, MAX_A11Y_FINDINGS);
  return {
    truncated: entries.length - kept.length,
    outcomes: kept.map(({ v, count }, i) => ({
      ...base,
      id: `${input.pageId}:${v.rule}:${i}`,
      ruleId: v.rule,
      status: 'FAIL' as const,
      category: 'A11Y_VIOLATION' as const,
      severity: v.weight === 'minor' ? ('low' as const) : input.defaultSeverity,
      target: sanitizeEvidenceText(v.target, 120),
      evidence: { expected: v.expected, observed: sanitizeEvidenceText(v.observed, 160) },
      occurrenceCount: count,
    })),
  };
}
