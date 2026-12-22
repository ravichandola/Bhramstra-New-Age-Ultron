import { MOCK_SERVER_LIMITS, type MockCondition, type MockRoute, type MockRule } from '@bhramastra/api-contracts';
import { queryJsonPath, safeRegex } from '../assertions/index.ts';

export interface NormalizedMockRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  rawBody: string;
  parsedBody: unknown;
}

export interface RouteMatchResult {
  route: MockRoute;
  pathParams: Record<string, string>;
  /** Higher score wins when two routes match (static segments outrank params). */
  specificity: number;
}

export function normalizePath(raw: string): string {
  const trimmed = raw.trim().split('?')[0] ?? '/';
  const withLead = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const collapsed = withLead.replace(/\/{2,}/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed;
}

function splitSegments(path: string): string[] {
  const norm = normalizePath(path);
  return norm === '/' ? [] : norm.slice(1).split('/');
}

function extractParamName(segment: string): string | null {
  if (segment.startsWith(':') && segment.length > 1) return segment.slice(1);
  const brace = segment.match(/^\{([^{}\s]+)\}$/);
  if (brace) return brace[1]!;
  return null;
}

export function matchPathTemplate(template: string, requestPath: string): { matched: boolean; params: Record<string, string>; specificity: number } {
  const tplSegs = splitSegments(template);
  const reqSegs = splitSegments(requestPath);
  const params: Record<string, string> = {};
  let specificity = 0;

  for (let i = 0; i < tplSegs.length; i++) {
    const tpl = tplSegs[i]!;
    if (tpl === '*') {
      params['*'] = reqSegs.slice(i).join('/');
      return { matched: true, params, specificity };
    }
    const req = reqSegs[i];
    if (req === undefined) return { matched: false, params: {}, specificity: 0 };

    const paramName = extractParamName(tpl);
    if (paramName) {
      try {
        params[paramName] = decodeURIComponent(req);
      } catch {
        params[paramName] = req;
      }
      specificity += 1;
      continue;
    }

    if (tpl !== req) return { matched: false, params: {}, specificity: 0 };
    specificity += 10;
  }

  if (tplSegs.length !== reqSegs.length) {
    return { matched: false, params: {}, specificity: 0 };
  }
  return { matched: true, params, specificity };
}

export function findMatchingRoute(routes: readonly MockRoute[], method: string, path: string): RouteMatchResult | null {
  const targetMethod = method.toUpperCase();
  let best: RouteMatchResult | null = null;
  for (const route of routes) {
    if (!route.enabled) continue;
    if (route.method.toUpperCase() !== targetMethod) continue;
    const hit = matchPathTemplate(route.path, path);
    if (!hit.matched) continue;
    if (!best || hit.specificity > best.specificity) {
      best = { route, pathParams: hit.params, specificity: hit.specificity };
    }
  }
  return best;
}

function readConditionValue(
  cond: MockCondition,
  req: NormalizedMockRequest,
  pathParams: Record<string, string>,
  state: Record<string, unknown>,
): { exists: boolean; value: unknown } {
  const key = cond.key.trim();
  switch (cond.source) {
    case 'header': {
      const lower = key.toLowerCase();
      if (!(lower in req.headers)) return { exists: false, value: undefined };
      return { exists: true, value: req.headers[lower] };
    }
    case 'query': {
      if (!(key in req.query)) return { exists: false, value: undefined };
      return { exists: true, value: req.query[key] };
    }
    case 'path': {
      if (!(key in pathParams)) return { exists: false, value: undefined };
      return { exists: true, value: pathParams[key] };
    }
    case 'body': {
      if (req.parsedBody === undefined || req.parsedBody === null) return { exists: false, value: undefined };
      const expr = key.startsWith('$') ? key : `$.${key}`;
      const res = queryJsonPath(req.parsedBody, expr);
      if (!res.ok || res.values.length === 0) return { exists: false, value: undefined };
      return { exists: true, value: res.values[0] };
    }
    case 'state': {
      const expr = key.startsWith('$') ? key : `$.${key}`;
      const res = queryJsonPath(state, expr);
      if (!res.ok || res.values.length === 0) return { exists: false, value: undefined };
      return { exists: true, value: res.values[0] };
    }
  }
}

export function evaluateCondition(
  cond: MockCondition,
  req: NormalizedMockRequest,
  pathParams: Record<string, string>,
  state: Record<string, unknown>,
): boolean {
  const { exists, value } = readConditionValue(cond, req, pathParams, state);
  if (cond.operator === 'exists') return exists;
  if (!exists) return cond.operator === 'not_equals';

  const actualStr = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  const expected = cond.value;

  switch (cond.operator) {
    case 'equals':
      return actualStr === expected || (typeof value === 'boolean' && String(value) === expected.toLowerCase());
    case 'not_equals':
      return actualStr !== expected;
    case 'contains':
      return actualStr.toLowerCase().includes(expected.toLowerCase());
    case 'gt': {
      const a = Number(value);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'lt': {
      const a = Number(value);
      const b = Number(expected);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    case 'regex': {
      if (expected.length > MOCK_SERVER_LIMITS.maxRegexChars) return false;
      const re = safeRegex(expected);
      if (!re.ok) return false;
      return re.regex.test(actualStr.slice(0, 1024));
    }
  }
}

export function findMatchingRule(
  rules: readonly MockRule[],
  req: NormalizedMockRequest,
  pathParams: Record<string, string>,
  state: Record<string, unknown>,
): MockRule | null {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.conditions.length === 0) return rule;
    const matched = rule.matchMode === 'any'
      ? rule.conditions.some((c) => evaluateCondition(c, req, pathParams, state))
      : rule.conditions.every((c) => evaluateCondition(c, req, pathParams, state));
    if (matched) return rule;
  }
  return null;
}
