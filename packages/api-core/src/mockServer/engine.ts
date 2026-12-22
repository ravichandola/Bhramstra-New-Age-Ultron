import {
  MOCK_SERVER_LIMITS,
  type MockFaultKind,
  type MockHistoryEntry,
  type MockResponseBehavior,
  type MockRoute,
  type MockServerConfig,
  type MockStateMutation,
} from '@bhramastra/api-contracts';
import { isCredentialName } from '../credentialNames.ts';
import { findMatchingRoute, findMatchingRule, normalizePath, type NormalizedMockRequest } from './matcher.ts';
import { renderMockHeaders, renderMockTemplate, type TemplateContext } from './template.ts';

export interface MockIncomingRequest {
  method: string;
  path: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string;
}

export interface MockExecutionOptions {
  /** Shared mutable state (for Simulator cross-service scenarios). */
  state?: Record<string, unknown>;
  rng?: () => number;
  nowMs?: () => number;
  sequences?: Map<string, number>;
  /** Metadata attached when called through Simulator. */
  serviceId?: string;
  serviceName?: string;
  /** Additional latency added on top of route delay (e.g., global server delay or service slow mode). */
  extraDelayMs?: number;
  /** Optional ID factory for history entries. */
  makeId?: () => string;
}

export interface MockExecutionResult {
  matched: boolean;
  status: number;
  headers: Record<string, string>;
  body: string;
  delayMs: number;
  timedOut: boolean;
  timeoutMs: number;
  fault: MockFaultKind;
  matchedRouteId?: string;
  matchedRouteName?: string;
  matchedRuleId?: string;
  matchedRuleName?: string;
  matchedPresetName?: string;
  stateChanges: string[];
  nextState: Record<string, unknown>;
  historyEntry: MockHistoryEntry;
}

const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
]);

export function redactMockHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase();
    if (SENSITIVE_HEADERS.has(lower) || isCredentialName(lower)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = v;
    }
  }
  return out;
}

function normalizeHeaders(headers?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [k, v] of Object.entries(headers)) {
    out[k.toLowerCase()] = String(v);
  }
  return out;
}

function parseQueryFromPath(rawPath: string, extraQuery?: Record<string, string>): { path: string; query: Record<string, string> } {
  const [pathPart, qs] = rawPath.split('?');
  const query: Record<string, string> = {};
  if (qs) {
    const params = new URLSearchParams(qs);
    params.forEach((v, k) => {
      query[k] = v;
    });
  }
  if (extraQuery) {
    for (const [k, v] of Object.entries(extraQuery)) {
      query[k] = v;
    }
  }
  return { path: normalizePath(pathPart || '/'), query };
}

function tryParseJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

export function previewBody(raw: string): string {
  if (!raw) return '';
  if (raw.length <= MOCK_SERVER_LIMITS.maxHistoryBodyPreviewChars) return raw;
  return `${raw.slice(0, MOCK_SERVER_LIMITS.maxHistoryBodyPreviewChars)}…[truncated]`;
}

function parseLiteralValue(rendered: string): unknown {
  const trimmed = rendered.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return rendered;
    }
  }
  return rendered;
}

export function applyStateMutations(
  currentState: Record<string, unknown>,
  mutations: readonly MockStateMutation[],
  ctx: TemplateContext,
): { nextState: Record<string, unknown>; changes: string[] } {
  if (mutations.length === 0) {
    return { nextState: { ...currentState }, changes: [] };
  }
  const next: Record<string, unknown> = { ...currentState };
  const changes: string[] = [];

  for (const m of mutations) {
    const key = m.key.trim();
    if (!key) continue;
    if (Object.keys(next).length >= MOCK_SERVER_LIMITS.maxStateKeys && !(key in next) && m.op !== 'delete') {
      changes.push(`Skipped ${key} (state key limit reached)`);
      continue;
    }

    if (m.op === 'delete') {
      if (key in next) {
        delete next[key];
        changes.push(`Deleted state.${key}`);
      }
      continue;
    }

    const rendered = renderMockTemplate(m.value, { ...ctx, state: next });
    if (m.op === 'set') {
      const val = parseLiteralValue(rendered);
      next[key] = val;
      changes.push(`Set state.${key} = ${JSON.stringify(val)}`);
    } else if (m.op === 'increment' || m.op === 'decrement') {
      const delta = Number(rendered || '1');
      const safeDelta = Number.isFinite(delta) ? delta : 1;
      const prev = typeof next[key] === 'number' && Number.isFinite(next[key] as number) ? (next[key] as number) : 0;
      const updated = m.op === 'increment' ? prev + safeDelta : prev - safeDelta;
      next[key] = updated;
      changes.push(`${m.op === 'increment' ? 'Incremented' : 'Decremented'} state.${key} (${prev} → ${updated})`);
    }
  }

  return { nextState: next, changes };
}

function computeDelayMs(behavior: MockResponseBehavior, extraDelayMs: number, rng: () => number): number {
  const min = Math.max(0, behavior.delayMs || 0);
  const max = behavior.delayMaxMs !== undefined ? Math.max(min, behavior.delayMaxMs) : min;
  const jitter = max > min ? Math.floor(rng() * (max - min + 1)) : 0;
  return Math.min(MOCK_SERVER_LIMITS.maxDelayMs, min + jitter + Math.max(0, extraDelayMs));
}

function defaultEntryId(): string {
  return `hit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function resolveActiveBehavior(route: MockRoute): { behavior: MockResponseBehavior; presetName?: string } {
  if (route.activePresetId) {
    const preset = route.presets.find((p) => p.id === route.activePresetId);
    if (preset) {
      return { behavior: preset.response, presetName: preset.name };
    }
  }
  return { behavior: route.defaultResponse };
}

export function executeMockRoutes(
  routes: readonly MockRoute[],
  request: MockIncomingRequest,
  options: MockExecutionOptions = {},
): MockExecutionResult {
  const rng = options.rng ?? Math.random;
  const nowMs = options.nowMs ?? Date.now;
  const timestamp = new Date(nowMs()).toISOString();
  const makeId = options.makeId ?? defaultEntryId;
  const state = options.state ? { ...options.state } : {};
  const { path, query } = parseQueryFromPath(request.path, request.query);
  const headers = normalizeHeaders(request.headers);
  const rawBody = request.body ?? '';
  const parsedBody = tryParseJson(rawBody);

  const normalizedReq: NormalizedMockRequest = {
    method: request.method.toUpperCase(),
    path,
    query,
    headers,
    rawBody,
    parsedBody,
  };

  const match = findMatchingRoute(routes, normalizedReq.method, normalizedReq.path);
  if (!match) {
    const body = JSON.stringify(
      {
        error: 'No mock route matched',
        method: normalizedReq.method,
        path: normalizedReq.path,
      },
      null,
      2,
    );
    const responseHeaders = { 'content-type': 'application/json', 'x-bhramastra-mock': 'unmatched' };
    const entry: MockHistoryEntry = {
      id: makeId(),
      timestamp,
      method: normalizedReq.method,
      path: normalizedReq.path,
      query,
      requestHeaders: redactMockHeaders(headers),
      requestBodyPreview: previewBody(rawBody),
      ...(options.serviceId ? { serviceId: options.serviceId } : {}),
      ...(options.serviceName ? { serviceName: options.serviceName } : {}),
      status: 404,
      responseHeaders,
      responseBodyPreview: previewBody(body),
      latencyMs: Math.max(0, options.extraDelayMs ?? 0),
      simulatedDelayMs: Math.max(0, options.extraDelayMs ?? 0),
      fault: 'none',
      timedOut: false,
      stateChanges: [],
    };
    return {
      matched: false,
      status: 404,
      headers: responseHeaders,
      body,
      delayMs: Math.max(0, options.extraDelayMs ?? 0),
      timedOut: false,
      timeoutMs: 0,
      fault: 'none',
      stateChanges: [],
      nextState: state,
      historyEntry: entry,
    };
  }

  const matchedRule = findMatchingRule(match.route.rules, normalizedReq, match.pathParams, state);
  const presetChoice = resolveActiveBehavior(match.route);
  const behavior = matchedRule ? matchedRule.response : presetChoice.behavior;
  const presetName = matchedRule ? undefined : presetChoice.presetName;

  const templateCtx: TemplateContext = {
    method: normalizedReq.method,
    path: normalizedReq.path,
    pathParams: match.pathParams,
    query,
    headers,
    body: parsedBody,
    state,
    rng,
    nowMs,
    ...(options.sequences ? { sequences: options.sequences } : {}),
  };

  const mutations = matchedRule ? matchedRule.stateMutations : match.route.defaultStateMutations;
  const { nextState, changes } = applyStateMutations(state, mutations, templateCtx);

  // Render template with updated state so `{{state.lastPaymentId}}` reflects mutations made in this call.
  const renderCtx: TemplateContext = { ...templateCtx, state: nextState };
  const body = renderMockTemplate(behavior.body, renderCtx);
  const responseHeaders = {
    ...renderMockHeaders(behavior.headers, renderCtx),
    'x-bhramastra-mock': 'matched',
    'x-bhramastra-route': match.route.name,
  };

  const delayMs = computeDelayMs(behavior, options.extraDelayMs ?? 0, rng);
  const timedOut = Boolean(behavior.timeout);
  const timeoutMs = timedOut ? behavior.timeoutMs : 0;
  const fault: MockFaultKind = timedOut ? 'timeout' : delayMs > 0 ? 'delay' : 'none';
  const effectiveStatus = timedOut ? 504 : behavior.status;

  const entry: MockHistoryEntry = {
    id: makeId(),
    timestamp,
    method: normalizedReq.method,
    path: normalizedReq.path,
    query,
    requestHeaders: redactMockHeaders(headers),
    requestBodyPreview: previewBody(rawBody),
    matchedRouteId: match.route.id,
    matchedRouteName: match.route.name,
    ...(matchedRule ? { matchedRuleId: matchedRule.id, matchedRuleName: matchedRule.name } : {}),
    ...(presetName ? { matchedPresetName: presetName } : {}),
    ...(options.serviceId ? { serviceId: options.serviceId } : {}),
    ...(options.serviceName ? { serviceName: options.serviceName } : {}),
    status: effectiveStatus,
    responseHeaders,
    responseBodyPreview: previewBody(body),
    latencyMs: timedOut ? timeoutMs : delayMs,
    simulatedDelayMs: delayMs,
    fault,
    timedOut,
    stateChanges: changes,
  };

  return {
    matched: true,
    status: effectiveStatus,
    headers: responseHeaders,
    body,
    delayMs,
    timedOut,
    timeoutMs,
    fault,
    matchedRouteId: match.route.id,
    matchedRouteName: match.route.name,
    ...(matchedRule ? { matchedRuleId: matchedRule.id, matchedRuleName: matchedRule.name } : {}),
    ...(presetName ? { matchedPresetName: presetName } : {}),
    stateChanges: changes,
    nextState,
    historyEntry: entry,
  };
}

export function executeMockServerRequest(
  server: MockServerConfig,
  request: MockIncomingRequest,
  options: MockExecutionOptions = {},
): MockExecutionResult {
  return executeMockRoutes(server.routes, request, {
    ...options,
    extraDelayMs: (server.globalDelayMs || 0) + (options.extraDelayMs || 0),
  });
}

export function appendMockHistory(
  history: readonly MockHistoryEntry[],
  entry: MockHistoryEntry,
): MockHistoryEntry[] {
  return [entry, ...history].slice(0, MOCK_SERVER_LIMITS.maxHistoryEntries);
}

/** Starter Payment Mock Server matching the classic testing workflow. */
export function createStarterPaymentMockServer(workspaceId: string, nowIso = new Date().toISOString()): MockServerConfig {
  return {
    id: 'mock-payment-starter',
    workspaceId,
    name: 'Payment API Mock',
    slug: 'payment-api',
    description: 'Fake Payment API so frontend and QA can test payments before the real service is ready.',
    baseUrl: 'http://127.0.0.1:4010',
    corsEnabled: true,
    globalDelayMs: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    routes: [
      {
        id: 'route-pay-charge',
        name: 'Create payment',
        description: 'Returns a payment result with dynamic IDs, echo amount, and conditional failure rules.',
        enabled: true,
        method: 'POST',
        path: '/payments',
        activePresetId: 'preset-pay-ok',
        presets: [
          {
            id: 'preset-pay-ok',
            name: '200 Payment Success',
            kind: 'success',
            response: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  paymentId: '{{sequence(PAY)}}',
                  status: 'SUCCESS',
                  amount: 500,
                  currency: 'INR',
                  reference: '{{uuid}}',
                  processedAt: '{{isoDate}}',
                },
                null,
                2,
              ),
              delayMs: 120,
              timeout: false,
              timeoutMs: 10_000,
            },
          },
          {
            id: 'preset-pay-fail',
            name: '402 Payment Declined',
            kind: 'failure',
            response: {
              status: 402,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  paymentId: '{{sequence(PAY)}}',
                  status: 'FAILED',
                  code: 'INSUFFICIENT_FUNDS',
                  message: 'Card declined by issuer',
                },
                null,
                2,
              ),
              delayMs: 80,
              timeout: false,
              timeoutMs: 10_000,
            },
          },
          {
            id: 'preset-pay-slow',
            name: '200 Slow Gateway (3s)',
            kind: 'custom',
            response: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ paymentId: 'PAY_SLOW', status: 'SUCCESS', amount: 500 }, null, 2),
              delayMs: 3_000,
              timeout: false,
              timeoutMs: 10_000,
            },
          },
          {
            id: 'preset-pay-timeout',
            name: '504 Gateway Timeout',
            kind: 'timeout',
            response: {
              status: 504,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ error: 'Payment gateway timed out' }, null, 2),
              delayMs: 0,
              timeout: true,
              timeoutMs: 5_000,
            },
          },
        ],
        defaultResponse: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ paymentId: 'PAY123', status: 'SUCCESS', amount: 500 }, null, 2),
          delayMs: 120,
          timeout: false,
          timeoutMs: 10_000,
        },
        rules: [
          {
            id: 'rule-pay-high-amount',
            name: 'Decline amount > 10000',
            enabled: true,
            matchMode: 'all',
            conditions: [{ id: 'c1', source: 'body', key: 'amount', operator: 'gt', value: '10000' }],
            response: {
              status: 422,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                { status: 'FAILED', code: 'LIMIT_EXCEEDED', message: 'Amount {{req.body.amount}} exceeds single-tx limit' },
                null,
                2,
              ),
              delayMs: 50,
              timeout: false,
              timeoutMs: 10_000,
            },
            stateMutations: [],
          },
          {
            id: 'rule-pay-fail-header',
            name: 'Force failure with x-mock-fail header',
            enabled: true,
            matchMode: 'all',
            conditions: [{ id: 'c2', source: 'header', key: 'x-mock-fail', operator: 'equals', value: 'true' }],
            response: {
              status: 500,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ status: 'ERROR', message: 'Simulated payment processor outage' }, null, 2),
              delayMs: 150,
              timeout: false,
              timeoutMs: 10_000,
            },
            stateMutations: [],
          },
        ],
        defaultStateMutations: [],
      },
      {
        id: 'route-pay-get',
        name: 'Get payment by ID',
        description: 'Echoes the path parameter back as paymentId.',
        enabled: true,
        method: 'GET',
        path: '/payments/:paymentId',
        activePresetId: 'preset-get-ok',
        presets: [
          {
            id: 'preset-get-ok',
            name: '200 Found',
            kind: 'success',
            response: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  paymentId: '{{req.params.paymentId}}',
                  status: 'SUCCESS',
                  amount: '{{randomInt(100,2500)}}',
                  customer: '{{randomName}}',
                  email: '{{randomEmail}}',
                  updatedAt: '{{isoDate}}',
                },
                null,
                2,
              ),
              delayMs: 60,
              timeout: false,
              timeoutMs: 10_000,
            },
          },
          {
            id: 'preset-get-404',
            name: '404 Not Found',
            kind: 'failure',
            response: {
              status: 404,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ error: 'Payment {{req.params.paymentId}} not found' }, null, 2),
              delayMs: 40,
              timeout: false,
              timeoutMs: 10_000,
            },
          },
        ],
        defaultResponse: {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ paymentId: '{{req.params.paymentId}}', status: 'SUCCESS', amount: 500 }, null, 2),
          delayMs: 60,
          timeout: false,
          timeoutMs: 10_000,
        },
        rules: [
          {
            id: 'rule-get-missing',
            name: 'Missing ID returns 404',
            enabled: true,
            matchMode: 'all',
            conditions: [{ id: 'c-missing', source: 'path', key: 'paymentId', operator: 'equals', value: 'missing' }],
            response: {
              status: 404,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ error: 'Payment not found', paymentId: 'missing' }, null, 2),
              delayMs: 40,
              timeout: false,
              timeoutMs: 10_000,
            },
            stateMutations: [],
          },
        ],
        defaultStateMutations: [],
      },
    ],
  };
}
