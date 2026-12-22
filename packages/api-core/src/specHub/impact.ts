import type {
  ImpactedRequest,
  ImpactedRequestReason,
  ImpactedSuite,
  SavedRequestContent,
  SpecChangeSeverity,
  SpecDiffChange,
  SpecDiffReport,
  SpecImpactReport,
} from '@bhramastra/api-contracts';

export interface ImpactCandidateRequest {
  id: string;
  name: string;
  content: SavedRequestContent;
}

export interface ImpactCandidateSuite {
  id: string;
  name: string;
  requestIds: string[];
}

const SEVERITY_RANK: Record<SpecChangeSeverity, number> = { breaking: 0, warning: 1, non_breaking: 2 };

function worstSeverity(a: SpecChangeSeverity, b: SpecChangeSeverity): SpecChangeSeverity {
  return SEVERITY_RANK[a] <= SEVERITY_RANK[b] ? a : b;
}

/** Extracts pathname segments from a saved request URL (stripping `{{baseUrl}}`, origin, query, fragment). */
function extractRequestSegments(rawUrl: string): string[] {
  let clean = rawUrl.trim();
  const qIdx = clean.indexOf('?');
  if (qIdx >= 0) clean = clean.slice(0, qIdx);
  const hIdx = clean.indexOf('#');
  if (hIdx >= 0) clean = clean.slice(0, hIdx);

  // Strip scheme + host or leading {{baseUrl}} variable.
  clean = clean.replace(/^\{\{[^}]+\}\}/, '');
  clean = clean.replace(/^https?:\/\/[^/]+/i, '');

  const normalized = clean.startsWith('/') ? clean : `/${clean}`;
  return normalized.split('/').filter(Boolean);
}

/** Checks whether a saved request URL matches an OpenAPI path template (e.g. `/users/{{id}}` matches `/users/{userId}`). */
export function requestMatchesEndpoint(
  reqMethod: string,
  reqUrl: string,
  opMethod: string,
  opTemplate: string,
): boolean {
  if (reqMethod.toUpperCase() !== opMethod.toUpperCase()) return false;
  const reqSegs = extractRequestSegments(reqUrl);
  const opSegs = opTemplate.split('/').filter(Boolean);
  if (reqSegs.length !== opSegs.length) return false;
  for (let i = 0; i < opSegs.length; i++) {
    const opSeg = opSegs[i]!;
    const reqSeg = reqSegs[i]!;
    const isOpParam = /^\{[^}]+\}$/.test(opSeg);
    const isReqParam = /^\{\{[^}]+\}\}$/.test(reqSeg);
    if (isOpParam || isReqParam) continue;
    if (opSeg !== reqSeg) return false;
  }
  return true;
}

function collectJsonKeys(value: unknown, prefix = '', out = new Set<string>()): Set<string> {
  if (value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    value.forEach((item) => collectJsonKeys(item, prefix, out));
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    out.add(path);
    out.add(k);
    collectJsonKeys(v, path, out);
  }
  return out;
}

function requestBodyKeys(content: SavedRequestContent): Set<string> {
  const { body } = content.definition;
  if (body.kind === 'raw' && body.text.trim()) {
    try {
      return collectJsonKeys(JSON.parse(body.text));
    } catch {
      return new Set();
    }
  }
  if (body.kind === 'multipart') {
    return new Set(body.parts.map((p) => p.key));
  }
  return new Set();
}

function schemaMentionsField(schema: unknown, fieldName: string): boolean {
  if (!schema || typeof schema !== 'object') return false;
  const obj = schema as Record<string, unknown>;
  if (Array.isArray(obj.required) && obj.required.includes(fieldName)) return true;
  if (obj.properties && typeof obj.properties === 'object') {
    const props = obj.properties as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(props, fieldName)) return true;
    return Object.values(props).some((child) => schemaMentionsField(child, fieldName));
  }
  if (obj.items) return schemaMentionsField(obj.items, fieldName);
  return false;
}

function evaluateChangeAgainstRequest(
  change: SpecDiffChange,
  req: ImpactCandidateRequest,
): ImpactedRequestReason[] {
  const def = req.content.definition;
  if (!requestMatchesEndpoint(def.method, def.url, change.method, change.pathTemplate)) {
    return [];
  }

  const reasons: ImpactedRequestReason[] = [];
  const targetField = change.oldName ?? (change.fieldPath ? change.fieldPath.split('.').pop() : undefined);

  if (change.kind === 'endpoint_removed' || change.kind === 'endpoint_deprecated') {
    reasons.push({ changeId: change.id, severity: change.severity, area: 'endpoint', reason: change.summary });
    return reasons;
  }

  if (change.kind === 'auth_added' && def.auth.type === 'none') {
    reasons.push({
      changeId: change.id,
      severity: change.severity,
      area: 'auth',
      reason: `Request sends no auth, but ${change.method} ${change.pathTemplate} now requires authentication.`,
    });
    return reasons;
  }

  if (change.kind === 'param_removed' || change.kind === 'param_required_changed' || change.kind === 'param_type_changed' || change.kind === 'param_added') {
    const name = change.oldName ?? change.newName ?? change.fieldPath;
    if (!name) return reasons;
    const lower = name.toLowerCase();
    const usesParam = change.paramLocation === 'query'
      ? def.query.some((q) => q.key.toLowerCase() === lower)
      : change.paramLocation === 'header'
        ? def.headers.some((h) => h.key.toLowerCase() === lower)
        : false;
    if (usesParam || (change.kind === 'param_added' && change.severity === 'breaking')) {
      reasons.push({
        changeId: change.id,
        severity: change.severity,
        area: 'param',
        reason: usesParam
          ? `Uses ${change.paramLocation} parameter "${name}". ${change.summary}`
          : change.summary,
      });
    }
    return reasons;
  }

  if (
    change.kind === 'request_field_removed'
    || change.kind === 'request_field_renamed'
    || change.kind === 'request_field_type_changed'
    || change.kind === 'request_field_required_changed'
    || change.kind === 'request_field_added'
  ) {
    const keys = requestBodyKeys(req.content);
    const hasField = Boolean(
      (change.fieldPath && keys.has(change.fieldPath))
      || (targetField && keys.has(targetField)),
    );
    if (hasField) {
      reasons.push({
        changeId: change.id,
        severity: change.severity,
        area: 'request_body',
        reason: `Request body uses "${change.fieldPath ?? targetField}". ${change.summary}`,
      });
    } else if ((change.kind === 'request_field_added' || change.kind === 'request_field_required_changed') && change.severity === 'breaking') {
      reasons.push({
        changeId: change.id,
        severity: change.severity,
        area: 'request_body',
        reason: `Request body may miss required field "${change.newName ?? change.fieldPath}".`,
      });
    }
    return reasons;
  }

  if (change.kind === 'response_status_removed' && change.oldValue) {
    const removedCode = Number(change.oldValue);
    const statusAssertions = (req.content.assertions ?? []).filter((a) => {
      if (a.type !== 'status') return false;
      if (a.op === 'eq') return a.value === removedCode;
      if (a.op === 'in') return a.values.includes(removedCode);
      return Number.isFinite(removedCode) && removedCode >= a.min && removedCode <= a.max;
    });
    if (statusAssertions.length > 0) {
      reasons.push({
        changeId: change.id,
        severity: change.severity,
        area: 'response_status',
        reason: `Assertion expects status ${change.oldValue}, which was removed.`,
      });
    }
    return reasons;
  }

  if (
    (change.kind === 'response_field_removed' || change.kind === 'response_field_renamed' || change.kind === 'response_field_type_changed')
    && targetField
  ) {
    const fieldRegex = new RegExp(`(?:^|[.\\[\\s"'$])${targetField.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[.\\]\\s"'])`);
    for (const assertion of req.content.assertions ?? []) {
      if (assertion.type === 'jsonPath' && fieldRegex.test(assertion.path)) {
        reasons.push({
          changeId: change.id,
          severity: change.severity,
          area: 'assertion',
          reason: `Assertion checks JSONPath "${assertion.path}". ${change.summary}`,
        });
      } else if (assertion.type === 'jsonSchema' && schemaMentionsField(assertion.schema, targetField)) {
        reasons.push({
          changeId: change.id,
          severity: change.severity,
          area: 'assertion',
          reason: `JSON Schema assertion references "${targetField}". ${change.summary}`,
        });
      } else if (assertion.type === 'bodyContains' && assertion.text.includes(targetField)) {
        reasons.push({
          changeId: change.id,
          severity: change.severity,
          area: 'assertion',
          reason: `Body check looks for "${targetField}". ${change.summary}`,
        });
      }
    }
    for (const extraction of req.content.extractions ?? []) {
      if (extraction.from === 'jsonPath' && fieldRegex.test(extraction.expr)) {
        reasons.push({
          changeId: change.id,
          severity: change.severity,
          area: 'extraction',
          reason: `Extracts "${extraction.name}" from "${extraction.expr}". ${change.summary}`,
        });
      }
    }
  }

  return reasons;
}

/**
 * Analyzes which saved API requests and suites are impacted by a `SpecDiffReport`.
 * Pinpoints exact field renames/removals referenced by request bodies, assertions, and extractions.
 */
export function analyzeSpecImpact(
  diff: SpecDiffReport,
  requests: readonly ImpactCandidateRequest[],
  suites: readonly ImpactCandidateSuite[] = [],
): SpecImpactReport {
  const suitesByRequest = new Map<string, string[]>();
  for (const suite of suites) {
    for (const reqId of suite.requestIds) {
      const list = suitesByRequest.get(reqId) ?? [];
      if (!list.includes(suite.id)) list.push(suite.id);
      suitesByRequest.set(reqId, list);
    }
  }

  const impactedRequests: ImpactedRequest[] = [];
  for (const req of requests) {
    const reasons: ImpactedRequestReason[] = [];
    for (const change of diff.changes) {
      if (change.kind === 'endpoint_added' || change.kind === 'response_status_added' || change.kind === 'response_field_added') {
        continue;
      }
      reasons.push(...evaluateChangeAgainstRequest(change, req));
    }
    if (reasons.length === 0) continue;
    const severity = reasons.reduce<SpecChangeSeverity>((acc, r) => worstSeverity(acc, r.severity), 'non_breaking');
    impactedRequests.push({
      requestId: req.id,
      name: req.name,
      method: req.content.definition.method,
      url: req.content.definition.url,
      severity,
      reasons,
      suiteIds: suitesByRequest.get(req.id) ?? [],
    });
  }

  impactedRequests.sort((a, b) => (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
    || b.reasons.length - a.reasons.length
    || a.name.localeCompare(b.name)
  ));

  const impactedByReqId = new Map(impactedRequests.map((r) => [r.requestId, r]));
  const impactedSuites: ImpactedSuite[] = [];
  for (const suite of suites) {
    const matched = suite.requestIds
      .filter((id, idx, arr) => arr.indexOf(id) === idx && impactedByReqId.has(id));
    if (matched.length === 0) continue;
    const severity = matched.reduce<SpecChangeSeverity>(
      (acc, id) => worstSeverity(acc, impactedByReqId.get(id)!.severity),
      'non_breaking',
    );
    impactedSuites.push({
      suiteId: suite.id,
      name: suite.name,
      severity,
      impactedRequestIds: matched,
    });
  }

  impactedSuites.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.name.localeCompare(b.name));

  return {
    totalImpactedRequests: impactedRequests.length,
    totalImpactedSuites: impactedSuites.length,
    breakingRequestCount: impactedRequests.filter((r) => r.severity === 'breaking').length,
    requests: impactedRequests,
    suites: impactedSuites,
  };
}
