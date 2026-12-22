import type { NetworkObservations, ObservedResponse } from '../cdp/networkCollector';
import type { CheckOutcome, IssueSeverity } from '../contracts';
import type { PerfBudget } from '../profiles';
import { sanitizeScanDisplayUrl } from '../redact';

const MAX_NETWORK_FINDINGS = 10;
const STATIC_TYPES = new Set(['Script', 'Stylesheet', 'Font', 'Image']);
const COMPRESSIBLE = /^(text\/|application\/(javascript|x-javascript|json|xml|manifest\+json)|image\/svg\+xml)/i;
/** Connections that stay open by design: their duration is how long the page listened, not how slow the server was. */
const STREAMING_TYPES = new Set(['EventSource', 'WebSocket', 'Media']);
const isStream = (r: ObservedResponse) => STREAMING_TYPES.has(r.type) || /^text\/event-stream\b/i.test(r.mimeType);

export interface NetworkEvaluationInput {
  pageId: string;
  pageUrl: string;
  network: NetworkObservations;
  budget: PerfBudget;
}

export interface NetworkEvaluationResult {
  outcomes: CheckOutcome[];
  /** Network-budget findings dropped by the per-page cap. */
  truncated: number;
}

interface Finding {
  rule: string;
  severity: IssueSeverity;
  target: string;
  expected: string;
  observed: string;
}

const kb = (bytes: number) => `${Math.round(bytes / 1024).toLocaleString('en-US')} KB`;

/**
 * Security-header checks apply to the main document only. Header *values* never reach the
 * report: evidence names the header and whether it is present.
 */
function securityHeaderOutcomes(
  input: NetworkEvaluationInput,
  doc: ObservedResponse
): CheckOutcome[] {
  const isHttps = doc.url.startsWith('https:');
  const h = doc.headers;
  const csp = h['content-security-policy'];
  const checks: Array<{ name: string; applies: boolean; ok: boolean; expected: string }> = [
    {
      name: 'Strict-Transport-Security',
      applies: isHttps,
      ok: !!h['strict-transport-security'],
      expected: 'HTTPS responses send a Strict-Transport-Security header',
    },
    {
      name: 'Content-Security-Policy',
      applies: true,
      ok: !!csp,
      expected: 'The document sends a Content-Security-Policy header',
    },
    {
      name: 'X-Content-Type-Options',
      applies: true,
      ok: (h['x-content-type-options'] ?? '').toLowerCase().includes('nosniff'),
      expected: 'The document sends X-Content-Type-Options: nosniff',
    },
    {
      name: 'Clickjacking protection',
      applies: true,
      ok: !!h['x-frame-options'] || /frame-ancestors/i.test(csp ?? ''),
      expected: 'X-Frame-Options or a CSP frame-ancestors directive is present',
    },
  ];
  const pageUrl = sanitizeScanDisplayUrl(input.pageUrl);
  return checks
    .filter((c) => c.applies)
    .map((c, i) => ({
      id: `${input.pageId}:security-header:${i}`,
      ruleId: 'security-header',
      checkType: 'SecurityHeader' as const,
      status: c.ok ? ('PASS' as const) : ('FAIL' as const),
      ...(c.ok ? {} : { category: 'SECURITY_HEADER' as const, severity: 'high' as const }),
      pageId: input.pageId,
      pageUrl,
      target: c.name,
      evidence: {
        expected: c.expected,
        observed: c.ok ? `${c.name} present` : `${c.name} missing`,
      },
      occurrenceCount: 1,
    }));
}

function assetFindings(responses: ObservedResponse[], budget: PerfBudget): Finding[] {
  const out: Finding[] = [];
  for (const r of responses) {
    // Failed responses are covered by the existing HTTP checks.
    if (r.status < 200 || r.status >= 300) continue;
    const target = sanitizeScanDisplayUrl(r.url);
    const bytes = r.encodedBytes;
    if (typeof bytes === 'number' && !r.fromCache) {
      if (bytes >= budget.heavyAssetBytes) {
        out.push({
          rule: 'heavy',
          severity: 'medium',
          target,
          expected: `Responses under ${kb(budget.heavyAssetBytes)}`,
          observed: `${r.type} transferred ${kb(bytes)}`,
        });
      }
      if (
        bytes >= budget.uncompressedTextBytes &&
        COMPRESSIBLE.test(r.mimeType) &&
        !r.headers['content-encoding']
      ) {
        out.push({
          rule: 'uncompressed',
          severity: 'low',
          target,
          expected: 'Text responses are compressed (gzip, br)',
          observed: `${r.mimeType} of ${kb(bytes)} sent without Content-Encoding`,
        });
      }
      if (
        bytes >= budget.uncachedStaticBytes &&
        STATIC_TYPES.has(r.type) &&
        !r.headers['cache-control'] &&
        !r.headers['expires'] &&
        !r.headers['etag']
      ) {
        out.push({
          rule: 'uncached',
          severity: 'low',
          target,
          expected: 'Static assets carry Cache-Control, Expires or ETag',
          observed: `${r.type} of ${kb(bytes)} has no cache headers`,
        });
      }
    }
    if (typeof r.durationMs === 'number' && r.durationMs >= budget.slowRequestMs && !r.fromCache && !isStream(r)) {
      out.push({
        rule: 'slow',
        severity: 'low',
        target,
        expected: `Requests finish within ${budget.slowRequestMs} ms`,
        observed: `${r.type} took ${r.durationMs} ms`,
      });
    }
  }
  return out;
}

/** Pure mapping of passive network observations to security-header and asset-budget outcomes. */
export function evaluateNetwork(input: NetworkEvaluationInput): NetworkEvaluationResult {
  const pageUrl = sanitizeScanDisplayUrl(input.pageUrl);
  const outcomes: CheckOutcome[] = [];

  const doc = input.network.mainDocument;
  if (doc && doc.status >= 200 && doc.status < 300) {
    outcomes.push(...securityHeaderOutcomes(input, doc));
  }

  const rank = { high: 0, medium: 1, low: 2 } as const;
  const findings = assetFindings(input.network.responses, input.budget).sort(
    (a, b) => rank[a.severity] - rank[b.severity]
  );
  const kept = findings.slice(0, MAX_NETWORK_FINDINGS);
  kept.forEach((f, i) =>
    outcomes.push({
      id: `${input.pageId}:network-asset-budget:${f.rule}:${i}`,
      ruleId: 'network-asset-budget',
      checkType: 'NetworkBudget',
      status: 'FAIL',
      category: 'NETWORK_BUDGET',
      severity: f.severity,
      pageId: input.pageId,
      pageUrl,
      target: f.target,
      evidence: { expected: f.expected, observed: f.observed },
      occurrenceCount: 1,
    })
  );
  if (findings.length === 0 && input.network.responses.length > 0) {
    outcomes.push({
      id: `${input.pageId}:network-asset-budget:clear`,
      ruleId: 'network-asset-budget',
      checkType: 'NetworkBudget',
      status: 'PASS',
      pageId: input.pageId,
      pageUrl,
      target: 'page resources',
      evidence: {
        expected: 'Resources within size, compression, caching and timing budgets',
        observed: `${input.network.responses.length} responses within budget`,
      },
      occurrenceCount: 1,
    });
  }
  return { outcomes, truncated: findings.length - kept.length };
}
