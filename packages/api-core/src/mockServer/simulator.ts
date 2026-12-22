import type {
  MockHistoryEntry,
  SimulatorEnvironment,
  SimulatorFlow,
  SimulatorScenarioPreset,
  SimulatorService,
} from '@bhramastra/api-contracts';
import {
  executeMockRoutes,
  previewBody,
  redactMockHeaders,
  type MockExecutionOptions,
  type MockExecutionResult,
  type MockIncomingRequest,
} from './engine.ts';
import { normalizePath } from './matcher.ts';

export interface SimulatorRouteResolution {
  service: SimulatorService;
  servicePath: string;
}

export interface SimulatorExecutionResult extends MockExecutionResult {
  serviceId?: string;
  serviceName?: string;
  serviceMode?: SimulatorService['mode'];
}

export interface FlowStepRunResult {
  stepId: string;
  stepName: string;
  serviceId: string;
  serviceName: string;
  serviceMode: SimulatorService['mode'];
  method: string;
  path: string;
  status: number;
  latencyMs: number;
  timedOut: boolean;
  fault: MockExecutionResult['fault'];
  passed: boolean;
  bodyPreview: string;
  stateChanges: string[];
  matchedRuleName?: string;
  historyEntry: MockHistoryEntry;
}

export interface FlowRunSummary {
  flowId: string;
  flowName: string;
  outcome: 'success' | 'partial' | 'failed';
  totalLatencyMs: number;
  steps: FlowStepRunResult[];
  finalState: Record<string, unknown>;
}

/** Finds the matching service by its `basePath` prefix (longest prefix wins). */
export function resolveSimulatorService(
  env: SimulatorEnvironment,
  requestPath: string,
): SimulatorRouteResolution | null {
  const normReq = normalizePath(requestPath);
  const candidates = [...env.services].sort(
    (a, b) => normalizePath(b.basePath).length - normalizePath(a.basePath).length,
  );
  for (const service of candidates) {
    const prefix = normalizePath(service.basePath);
    if (normReq === prefix) {
      return { service, servicePath: '/' };
    }
    if (prefix !== '/' && normReq.startsWith(`${prefix}/`)) {
      return { service, servicePath: normReq.slice(prefix.length) || '/' };
    }
    if (prefix === '/') {
      return { service, servicePath: normReq };
    }
  }
  return null;
}

function buildFaultResult(
  service: SimulatorService,
  request: MockIncomingRequest,
  servicePath: string,
  state: Record<string, unknown>,
  options: {
    status: number;
    fault: MockExecutionResult['fault'];
    timedOut: boolean;
    delayMs: number;
    body: string;
    nowMs: () => number;
    makeId: () => string;
  },
): SimulatorExecutionResult {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-bhramastra-simulator': envHeaderValue(service.mode),
    'x-bhramastra-service': service.slug,
  };
  const normHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(request.headers ?? {})) {
    normHeaders[k.toLowerCase()] = v;
  }
  const entry: MockHistoryEntry = {
    id: options.makeId(),
    timestamp: new Date(options.nowMs()).toISOString(),
    method: request.method.toUpperCase(),
    path: `${normalizePath(service.basePath)}${servicePath === '/' ? '' : servicePath}`,
    query: request.query ?? {},
    requestHeaders: redactMockHeaders(normHeaders),
    requestBodyPreview: previewBody(request.body ?? ''),
    serviceId: service.id,
    serviceName: service.name,
    status: options.status,
    responseHeaders: headers,
    responseBodyPreview: previewBody(options.body),
    latencyMs: options.delayMs,
    simulatedDelayMs: options.delayMs,
    fault: options.fault,
    timedOut: options.timedOut,
    stateChanges: [],
  };

  return {
    matched: true,
    serviceId: service.id,
    serviceName: service.name,
    serviceMode: service.mode,
    status: options.status,
    headers,
    body: options.body,
    delayMs: options.delayMs,
    timedOut: options.timedOut,
    timeoutMs: options.timedOut ? options.delayMs : 0,
    fault: options.fault,
    stateChanges: [],
    nextState: { ...state },
    historyEntry: entry,
  };
}

function envHeaderValue(mode: SimulatorService['mode']): string {
  return `mode-${mode}`;
}

export function executeSimulatorRequest(
  env: SimulatorEnvironment,
  request: MockIncomingRequest,
  options: MockExecutionOptions & { targetServiceId?: string } = {},
): SimulatorExecutionResult {
  const rng = options.rng ?? Math.random;
  const nowMs = options.nowMs ?? Date.now;
  const makeId = options.makeId ?? (() => `sim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const state = options.state ? { ...options.state } : { ...env.state };

  let resolution: SimulatorRouteResolution | null = null;
  if (options.targetServiceId) {
    const svc = env.services.find((s) => s.id === options.targetServiceId);
    if (svc) resolution = { service: svc, servicePath: normalizePath(request.path) };
  } else {
    resolution = resolveSimulatorService(env, request.path);
  }

  if (!resolution) {
    const body = JSON.stringify({ error: 'No simulator service matches path', path: request.path }, null, 2);
    const headers = { 'content-type': 'application/json', 'x-bhramastra-simulator': 'unrouted' };
    const entry: MockHistoryEntry = {
      id: makeId(),
      timestamp: new Date(nowMs()).toISOString(),
      method: request.method.toUpperCase(),
      path: normalizePath(request.path),
      query: request.query ?? {},
      requestHeaders: redactMockHeaders(request.headers ?? {}),
      requestBodyPreview: previewBody(request.body ?? ''),
      status: 404,
      responseHeaders: headers,
      responseBodyPreview: previewBody(body),
      latencyMs: 0,
      simulatedDelayMs: 0,
      fault: 'none',
      timedOut: false,
      stateChanges: [],
    };
    return {
      matched: false,
      status: 404,
      headers,
      body,
      delayMs: 0,
      timedOut: false,
      timeoutMs: 0,
      fault: 'none',
      stateChanges: [],
      nextState: state,
      historyEntry: entry,
    };
  }

  const { service, servicePath } = resolution;

  if (service.mode === 'down') {
    return buildFaultResult(service, request, servicePath, state, {
      status: service.errorStatus || 503,
      fault: 'down',
      timedOut: false,
      delayMs: 0,
      body: service.errorBody || JSON.stringify({ error: `${service.name} is down` }),
      nowMs,
      makeId,
    });
  }

  if (service.mode === 'timeout') {
    return buildFaultResult(service, request, servicePath, state, {
      status: 504,
      fault: 'timeout',
      timedOut: true,
      delayMs: service.slowDelayMs || 10_000,
      body: JSON.stringify({ error: `${service.name} timed out after ${service.slowDelayMs || 10_000}ms` }),
      nowMs,
      makeId,
    });
  }

  if (service.mode === 'degraded' && rng() * 100 < (service.errorRatePercent ?? 50)) {
    return buildFaultResult(service, request, servicePath, state, {
      status: service.errorStatus || 503,
      fault: 'degraded',
      timedOut: false,
      delayMs: 0,
      body: service.errorBody || JSON.stringify({ error: `${service.name} degraded failure` }),
      nowMs,
      makeId,
    });
  }

  const extraDelayMs = service.mode === 'slow' ? (service.slowDelayMs || 0) : 0;
  const result = executeMockRoutes(
    service.routes,
    { ...request, path: servicePath },
    {
      ...options,
      state,
      rng,
      nowMs,
      makeId,
      extraDelayMs,
      serviceId: service.id,
      serviceName: service.name,
    },
  );

  // Prefix logged path with the service base path for unified gateway visibility.
  const fullPath = `${normalizePath(service.basePath)}${servicePath === '/' ? '' : servicePath}`;
  return {
    ...result,
    serviceId: service.id,
    serviceName: service.name,
    serviceMode: service.mode,
    historyEntry: {
      ...result.historyEntry,
      path: fullPath,
      serviceId: service.id,
      serviceName: service.name,
    },
  };
}

/** Applies a scenario preset across services and resets/seeds scenario state. */
export function applySimulatorScenario(env: SimulatorEnvironment, scenarioId: string): SimulatorEnvironment {
  const scenario: SimulatorScenarioPreset | undefined = env.scenarios.find((s) => s.id === scenarioId);
  if (!scenario) return env;
  const overrideMap = new Map(scenario.overrides.map((o) => [o.serviceId, o]));
  return {
    ...env,
    activeScenarioId: scenario.id,
    state: { ...scenario.initialState },
    services: env.services.map((svc) => {
      const ov = overrideMap.get(svc.id);
      if (!ov) return { ...svc, mode: 'healthy' };
      return {
        ...svc,
        mode: ov.mode,
        ...(ov.slowDelayMs !== undefined ? { slowDelayMs: ov.slowDelayMs } : {}),
        ...(ov.errorRatePercent !== undefined ? { errorRatePercent: ov.errorRatePercent } : {}),
        ...(ov.errorStatus !== undefined ? { errorStatus: ov.errorStatus } : {}),
        ...(ov.errorBody !== undefined ? { errorBody: ov.errorBody } : {}),
      };
    }),
    updatedAt: new Date().toISOString(),
  };
}

/** Executes a multi-step orchestrated flow through the Simulator, carrying state across steps. */
export function runSimulatorFlow(
  env: SimulatorEnvironment,
  flow: SimulatorFlow,
  options: Omit<MockExecutionOptions, 'serviceId' | 'serviceName'> = {},
): FlowRunSummary {
  let state: Record<string, unknown> = options.state ? { ...options.state } : { ...env.state };
  const sequences = options.sequences ?? new Map<string, number>();
  const steps: FlowStepRunResult[] = [];
  let totalLatencyMs = 0;
  let anyFailed = false;
  let anyPassed = false;

  for (const step of flow.steps) {
    const svc = env.services.find((s) => s.id === step.serviceId);
    const res = executeSimulatorRequest(
      env,
      {
        method: step.method,
        path: step.path,
        headers: step.headers,
        body: step.body,
      },
      {
        ...options,
        state,
        sequences,
        targetServiceId: step.serviceId,
      },
    );
    state = res.nextState;
    const expectedOk = step.expectedStatus !== undefined
      ? res.status === step.expectedStatus
      : res.status >= 200 && res.status < 400 && !res.timedOut;
    if (expectedOk) anyPassed = true;
    else anyFailed = true;
    totalLatencyMs += res.historyEntry.latencyMs;

    steps.push({
      stepId: step.id,
      stepName: step.name,
      serviceId: step.serviceId,
      serviceName: svc?.name ?? step.serviceId,
      serviceMode: svc?.mode ?? 'healthy',
      method: step.method,
      path: `${normalizePath(svc?.basePath ?? '')}${normalizePath(step.path)}`,
      status: res.status,
      latencyMs: res.historyEntry.latencyMs,
      timedOut: res.timedOut,
      fault: res.fault,
      passed: expectedOk,
      bodyPreview: res.historyEntry.responseBodyPreview,
      stateChanges: res.stateChanges,
      ...(res.matchedRuleName ? { matchedRuleName: res.matchedRuleName } : {}),
      historyEntry: res.historyEntry,
    });

    if (!expectedOk && step.stopOnFailure) {
      break;
    }
  }

  const outcome: FlowRunSummary['outcome'] = anyFailed
    ? anyPassed ? 'partial' : 'failed'
    : 'success';

  return {
    flowId: flow.id,
    flowName: flow.name,
    outcome,
    totalLatencyMs,
    steps,
    finalState: state,
  };
}

/** Starter microservices simulator: Order Service → Payment, Inventory, Delivery, Notification. */
export function createStarterOrderSimulator(workspaceId: string, nowIso = new Date().toISOString()): SimulatorEnvironment {
  return {
    id: 'sim-order-ecosystem',
    workspaceId,
    name: 'Order Service Ecosystem',
    slug: 'order-ecosystem',
    description: 'Coordinated mock environment for testing how Order Service handles Payment, Inventory, Delivery, and Notification faults.',
    baseUrl: 'http://127.0.0.1:4010',
    corsEnabled: true,
    activeScenarioId: 'scn-happy',
    state: {
      paymentStatus: 'IDLE',
      inventoryStock: 10,
      deliveryScheduled: false,
      notificationsSent: 0,
    },
    createdAt: nowIso,
    updatedAt: nowIso,
    services: [
      {
        id: 'svc-order',
        name: 'Order Service',
        slug: 'order-service',
        description: 'Entrypoint coordinating checkout across Payment, Inventory, Delivery, and Notification.',
        basePath: '/order',
        role: 'entrypoint',
        mode: 'healthy',
        slowDelayMs: 5_000,
        errorRatePercent: 50,
        errorStatus: 503,
        errorBody: '{"error":"Order Service unavailable"}',
        routes: [
          {
            id: 'rt-order-create',
            name: 'Create order',
            description: 'Creates an order and reports current downstream state.',
            enabled: true,
            method: 'POST',
            path: '/orders',
            presets: [],
            defaultResponse: {
              status: 201,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  orderId: '{{sequence(ORD)}}',
                  status: 'CREATED',
                  paymentStatus: '{{state.paymentStatus}}',
                  inventoryStock: '{{state.inventoryStock}}',
                  createdAt: '{{isoDate}}',
                },
                null,
                2,
              ),
              delayMs: 50,
              timeout: false,
              timeoutMs: 10_000,
            },
            rules: [],
            defaultStateMutations: [
              { key: 'lastOrderId', op: 'set', value: '{{sequence(ORD)}}' },
              { key: 'orderStatus', op: 'set', value: 'CREATED' },
            ],
          },
        ],
      },
      {
        id: 'svc-payment',
        name: 'Payment Service',
        slug: 'payment-service',
        description: 'Processes charges and updates state.paymentStatus.',
        basePath: '/payment',
        role: 'dependency',
        mode: 'healthy',
        slowDelayMs: 8_000,
        errorRatePercent: 50,
        errorStatus: 502,
        errorBody: '{"error":"Payment gateway error"}',
        routes: [
          {
            id: 'rt-payment-charge',
            name: 'Charge payment',
            description: 'Marks state.paymentStatus = SUCCESS and saves lastPaymentId.',
            enabled: true,
            method: 'POST',
            path: '/charge',
            presets: [],
            defaultResponse: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  paymentId: '{{sequence(PAY)}}',
                  status: 'SUCCESS',
                  amount: 500,
                  processedAt: '{{isoDate}}',
                },
                null,
                2,
              ),
              delayMs: 120,
              timeout: false,
              timeoutMs: 10_000,
            },
            rules: [],
            defaultStateMutations: [
              { key: 'paymentStatus', op: 'set', value: 'SUCCESS' },
              { key: 'lastPaymentId', op: 'set', value: 'PAY-{{randomInt(100,999)}}' },
            ],
          },
        ],
      },
      {
        id: 'svc-inventory',
        name: 'Inventory Service',
        slug: 'inventory-service',
        description: 'Checks stock and reserves items; returns 409 when stock is 0.',
        basePath: '/inventory',
        role: 'dependency',
        mode: 'healthy',
        slowDelayMs: 6_000,
        errorRatePercent: 50,
        errorStatus: 503,
        errorBody: '{"error":"Inventory service unavailable"}',
        routes: [
          {
            id: 'rt-inv-reserve',
            name: 'Reserve stock',
            description: 'Demonstrates stateful behavior: fails if stock <= 0, otherwise decrements stock.',
            enabled: true,
            method: 'POST',
            path: '/reserve',
            presets: [],
            defaultResponse: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  reserved: true,
                  paymentId: '{{state.lastPaymentId}}',
                  remainingStock: '{{state.inventoryStock}}',
                },
                null,
                2,
              ),
              delayMs: 80,
              timeout: false,
              timeoutMs: 10_000,
            },
            rules: [
              {
                id: 'rule-inv-out-of-stock',
                name: 'Out of stock after payment (refund needed)',
                enabled: true,
                matchMode: 'all',
                conditions: [
                  { id: 'c-stock', source: 'state', key: 'inventoryStock', operator: 'lt', value: '1' },
                ],
                response: {
                  status: 409,
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(
                    {
                      reserved: false,
                      error: 'INVENTORY_UNAVAILABLE',
                      message: 'Stock depleted after payment {{state.lastPaymentId}} — trigger compensation/refund.',
                    },
                    null,
                    2,
                  ),
                  delayMs: 60,
                  timeout: false,
                  timeoutMs: 10_000,
                },
                stateMutations: [{ key: 'orderStatus', op: 'set', value: 'REFUND_REQUIRED' }],
              },
            ],
            defaultStateMutations: [
              { key: 'inventoryStock', op: 'decrement', value: '1' },
              { key: 'orderStatus', op: 'set', value: 'RESERVED' },
            ],
          },
        ],
      },
      {
        id: 'svc-delivery',
        name: 'Delivery Service',
        slug: 'delivery-service',
        description: 'Schedules courier dispatch; supports slow 10s latency tests.',
        basePath: '/delivery',
        role: 'dependency',
        mode: 'healthy',
        slowDelayMs: 10_000,
        errorRatePercent: 50,
        errorStatus: 503,
        errorBody: '{"error":"Delivery partner API unavailable"}',
        routes: [
          {
            id: 'rt-del-schedule',
            name: 'Schedule delivery',
            description: 'Marks state.deliveryScheduled = true.',
            enabled: true,
            method: 'POST',
            path: '/schedule',
            presets: [],
            defaultResponse: {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  trackingId: 'TRK-{{randomInt(10000,99999)}}',
                  scheduled: true,
                  etaHours: 24,
                },
                null,
                2,
              ),
              delayMs: 150,
              timeout: false,
              timeoutMs: 10_000,
            },
            rules: [],
            defaultStateMutations: [{ key: 'deliveryScheduled', op: 'set', value: 'true' }],
          },
        ],
      },
      {
        id: 'svc-notification',
        name: 'Notification Service',
        slug: 'notification-service',
        description: 'Sends email/SMS confirmation; ideal for graceful-degradation checks when down.',
        basePath: '/notification',
        role: 'dependency',
        mode: 'healthy',
        slowDelayMs: 5_000,
        errorRatePercent: 50,
        errorStatus: 503,
        errorBody: '{"error":"Notification service down"}',
        routes: [
          {
            id: 'rt-notif-send',
            name: 'Send confirmation',
            description: 'Increments notificationsSent counter.',
            enabled: true,
            method: 'POST',
            path: '/send',
            presets: [],
            defaultResponse: {
              status: 202,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(
                {
                  messageId: '{{uuid}}',
                  status: 'QUEUED',
                  channel: 'email',
                },
                null,
                2,
              ),
              delayMs: 40,
              timeout: false,
              timeoutMs: 10_000,
            },
            rules: [],
            defaultStateMutations: [{ key: 'notificationsSent', op: 'increment', value: '1' }],
          },
        ],
      },
    ],
    edges: [
      { id: 'edge-1', fromServiceId: 'svc-order', toServiceId: 'svc-payment', label: '1. Charge' },
      { id: 'edge-2', fromServiceId: 'svc-order', toServiceId: 'svc-inventory', label: '2. Reserve' },
      { id: 'edge-3', fromServiceId: 'svc-order', toServiceId: 'svc-delivery', label: '3. Dispatch' },
      { id: 'edge-4', fromServiceId: 'svc-order', toServiceId: 'svc-notification', label: '4. Notify' },
    ],
    scenarios: [
      {
        id: 'scn-happy',
        name: 'Happy path',
        description: 'All 4 dependent services healthy and stock available.',
        initialState: { paymentStatus: 'IDLE', inventoryStock: 10, deliveryScheduled: false, notificationsSent: 0 },
        overrides: [],
      },
      {
        id: 'scn-payment-ok-inv-fail',
        name: 'Payment OK → Inventory unavailable',
        description: 'Payment succeeds, then Inventory returns 409 out-of-stock so Order Service must trigger a refund.',
        initialState: { paymentStatus: 'IDLE', inventoryStock: 0, deliveryScheduled: false, notificationsSent: 0 },
        overrides: [{ serviceId: 'svc-payment', mode: 'healthy' }],
      },
      {
        id: 'scn-delivery-slow',
        name: 'Delivery 10s slow',
        description: 'Delivery Service takes 10 seconds to respond — verify timeouts & retry UX.',
        initialState: { paymentStatus: 'IDLE', inventoryStock: 5, deliveryScheduled: false, notificationsSent: 0 },
        overrides: [{ serviceId: 'svc-delivery', mode: 'slow', slowDelayMs: 10_000 }],
      },
      {
        id: 'scn-notification-down',
        name: 'Notification down',
        description: 'Notification returns 503 — verify Order Service still completes orders gracefully.',
        initialState: { paymentStatus: 'IDLE', inventoryStock: 5, deliveryScheduled: false, notificationsSent: 0 },
        overrides: [{ serviceId: 'svc-notification', mode: 'down', errorStatus: 503, errorBody: '{"error":"Notification service down"}' }],
      },
      {
        id: 'scn-payment-timeout',
        name: 'Payment timeout',
        description: 'Payment Service hangs until timeout so Order Service aborts before reserving inventory.',
        initialState: { paymentStatus: 'IDLE', inventoryStock: 5, deliveryScheduled: false, notificationsSent: 0 },
        overrides: [{ serviceId: 'svc-payment', mode: 'timeout', slowDelayMs: 10_000 }],
      },
    ],
    flows: [
      {
        id: 'flow-checkout',
        name: 'Full Order Checkout Flow',
        description: 'Runs Payment → Inventory → Delivery → Notification carrying shared state between every step.',
        steps: [
          {
            id: 'step-pay',
            name: 'Charge payment',
            serviceId: 'svc-payment',
            method: 'POST',
            path: '/charge',
            headers: { 'content-type': 'application/json' },
            body: '{"amount":500,"currency":"INR"}',
            stopOnFailure: true,
          },
          {
            id: 'step-inv',
            name: 'Reserve inventory',
            serviceId: 'svc-inventory',
            method: 'POST',
            path: '/reserve',
            headers: { 'content-type': 'application/json' },
            body: '{"sku":"ITEM-42","qty":1}',
            stopOnFailure: true,
          },
          {
            id: 'step-del',
            name: 'Schedule delivery',
            serviceId: 'svc-delivery',
            method: 'POST',
            path: '/schedule',
            headers: { 'content-type': 'application/json' },
            body: '{"address":"Bengaluru"}',
            stopOnFailure: false,
          },
          {
            id: 'step-notif',
            name: 'Send notification',
            serviceId: 'svc-notification',
            method: 'POST',
            path: '/send',
            headers: { 'content-type': 'application/json' },
            body: '{"channel":"email","template":"order_confirmed"}',
            stopOnFailure: false,
          },
        ],
      },
    ],
  };
}
