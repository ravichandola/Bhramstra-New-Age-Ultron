import { describe, expect, it } from 'vitest';
import {
  applySimulatorScenario,
  createStarterOrderSimulator,
  createStarterPaymentMockServer,
  executeMockServerRequest,
  executeSimulatorRequest,
  generateMockServerFromOpenApiRaw,
  matchPathTemplate,
  redactMockHeaders,
  renderMockTemplate,
  runSimulatorFlow,
} from '../index.ts';

function fixedRng(seq: number[]): () => number {
  let i = 0;
  return () => seq[i++ % seq.length]!;
}

describe('Mock template rendering', () => {
  it('renders dynamic tokens deterministically with injected rng, clock, and sequences', () => {
    const sequences = new Map<string, number>();
    const ctx = {
      method: 'post',
      path: '/payments/42',
      pathParams: { id: '42' },
      query: { mode: 'live' },
      headers: { 'x-env': 'qa' },
      body: { amount: 750, nested: { currency: 'INR' } },
      state: { lastOrderId: 'ORD9' },
      rng: fixedRng([0.2, 0.5, 0.8]),
      nowMs: () => Date.UTC(2026, 0, 15, 10, 0, 0),
      sequences,
    };

    const rendered = renderMockTemplate(
      '{{sequence(PAY)}}|{{sequence(PAY)}}|{{randomInt(10,20)}}|{{randomFloat(1,5)}}|{{isoDate}}|{{pick(A,B,C)}}|{{req.params.id}}|{{req.query.mode}}|{{req.headers.x-env}}|{{req.body.nested.currency}}|{{state.lastOrderId}}|{{req.method}}',
      ctx,
    );

    expect(rendered).toBe(
      'PAY1|PAY2|12|3.00|2026-01-15T10:00:00.000Z|C|42|live|qa|INR|ORD9|POST',
    );
  });

  it('produces valid UUID v4 format', () => {
    const id = renderMockTemplate('{{uuid}}', {
      method: 'GET',
      path: '/',
      pathParams: {},
      query: {},
      headers: {},
      body: undefined,
      state: {},
      rng: fixedRng([0.1, 0.3, 0.7, 0.9]),
    });
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('Path matching and conditional rules', () => {
  it('matches :param, {param}, and wildcard routes with specificity', () => {
    expect(matchPathTemplate('/payments/:id', '/payments/PAY123')).toEqual({
      matched: true,
      params: { id: 'PAY123' },
      specificity: 11,
    });
    expect(matchPathTemplate('/payments/{id}', '/payments/abc%201')).toEqual({
      matched: true,
      params: { id: 'abc 1' },
      specificity: 11,
    });
    expect(matchPathTemplate('/files/*', '/files/a/b/c.png')).toEqual({
      matched: true,
      params: { '*': 'a/b/c.png' },
      specificity: 10,
    });
  });

  it('applies conditional rules (body gt, header equals) before default/active preset', () => {
    const server = createStarterPaymentMockServer('ws-1', '2026-01-15T00:00:00Z');
    const seq = new Map<string, number>();

    const okRes = executeMockServerRequest(
      server,
      { method: 'POST', path: '/payments', body: JSON.stringify({ amount: 500 }) },
      { sequences: seq },
    );
    expect(okRes.status).toBe(200);
    expect(JSON.parse(okRes.body).paymentId).toBe('PAY1');
    expect(JSON.parse(okRes.body).status).toBe('SUCCESS');

    const limitRes = executeMockServerRequest(
      server,
      { method: 'POST', path: '/payments', body: JSON.stringify({ amount: 25000 }) },
    );
    expect(limitRes.status).toBe(422);
    expect(limitRes.matchedRuleName).toContain('10000');
    expect(JSON.parse(limitRes.body).message).toContain('25000');

    const headerRes = executeMockServerRequest(
      server,
      { method: 'POST', path: '/payments', headers: { 'x-mock-fail': 'true', Authorization: 'Bearer secret' } },
    );
    expect(headerRes.status).toBe(500);
    expect(headerRes.historyEntry.requestHeaders.authorization).toBe('[REDACTED]');
  });

  it('supports timeout simulation preset and redacts sensitive headers', () => {
    const server = createStarterPaymentMockServer('ws-1');
    const chargeRoute = server.routes.find((r) => r.id === 'route-pay-charge')!;
    chargeRoute.activePresetId = 'preset-pay-timeout';

    const res = executeMockServerRequest(server, { method: 'POST', path: '/payments' });
    expect(res.timedOut).toBe(true);
    expect(res.fault).toBe('timeout');
    expect(res.status).toBe(504);

    expect(redactMockHeaders({ Authorization: 'Bearer x', 'X-Api-Key': 'k', 'Content-Type': 'application/json' })).toEqual({
      Authorization: '[REDACTED]',
      'X-Api-Key': '[REDACTED]',
      'Content-Type': 'application/json',
    });
  });

  it('returns 404 when no route matches', () => {
    const server = createStarterPaymentMockServer('ws-1');
    const res = executeMockServerRequest(server, { method: 'DELETE', path: '/unknown' });
    expect(res.matched).toBe(false);
    expect(res.status).toBe(404);
  });
});

describe('OpenAPI / Swagger mock generation', () => {
  it('generates mock routes with success, failure, and timeout presets from OpenAPI JSON', () => {
    const spec = {
      openapi: '3.0.3',
      info: { title: 'Payments API', version: '1.2.0' },
      paths: {
        '/payments/{id}': {
          get: {
            summary: 'Get payment',
            responses: {
              '200': {
                description: 'OK',
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        paymentId: { type: 'string' },
                        amount: { type: 'integer' },
                        email: { type: 'string', format: 'email' },
                      },
                    },
                  },
                },
              },
              '404': { description: 'Not found' },
            },
          },
        },
      },
    };

    const out = generateMockServerFromOpenApiRaw(spec, {
      workspaceId: 'ws-1',
      useDynamicTokens: true,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.server.slug).toBe('payments-api-mock');
    expect(out.server.routes).toHaveLength(1);
    const route = out.server.routes[0]!;
    expect(route.path).toBe('/payments/:id');
    expect(route.presets.some((p) => p.response.status === 200)).toBe(true);
    expect(route.presets.some((p) => p.response.status === 404)).toBe(true);
    expect(route.presets.some((p) => p.response.status === 500)).toBe(true);
    expect(route.presets.some((p) => p.response.timeout)).toBe(true);
    expect(route.defaultResponse.body).toContain('{{uuid}}');
    expect(route.defaultResponse.body).toContain('{{randomEmail}}');
  });
});

describe('Multi-service Simulator', () => {
  it('routes requests by service basePath and maintains cross-service state', () => {
    const env = createStarterOrderSimulator('ws-1');
    const payRes = executeSimulatorRequest(env, { method: 'POST', path: '/payment/charge', body: '{"amount":500}' });
    expect(payRes.status).toBe(200);
    expect(payRes.serviceId).toBe('svc-payment');
    expect(payRes.nextState.paymentStatus).toBe('SUCCESS');
    expect(String(payRes.nextState.lastPaymentId)).toMatch(/^PAY-/);

    const invRes = executeSimulatorRequest(
      env,
      { method: 'POST', path: '/inventory/reserve', body: '{"sku":"ITEM-1"}' },
      { state: payRes.nextState },
    );
    expect(invRes.status).toBe(200);
    expect(invRes.nextState.inventoryStock).toBe(9);
    expect(JSON.parse(invRes.body).paymentId).toBe(payRes.nextState.lastPaymentId);
  });

  it('supports Payment OK -> Inventory unavailable scenario via orchestrated flow', () => {
    const env = applySimulatorScenario(createStarterOrderSimulator('ws-1'), 'scn-payment-ok-inv-fail');
    const flow = env.flows[0]!;
    const run = runSimulatorFlow(env, flow);

    expect(run.outcome).toBe('partial');
    expect(run.steps).toHaveLength(2);
    expect(run.steps[0]!.serviceId).toBe('svc-payment');
    expect(run.steps[0]!.status).toBe(200);
    expect(run.steps[1]!.serviceId).toBe('svc-inventory');
    expect(run.steps[1]!.status).toBe(409);
    expect(run.finalState.paymentStatus).toBe('SUCCESS');
    expect(run.finalState.orderStatus).toBe('REFUND_REQUIRED');
  });

  it('supports Delivery 10s slow and Notification down scenarios', () => {
    const slowEnv = applySimulatorScenario(createStarterOrderSimulator('ws-1'), 'scn-delivery-slow');
    const slowRun = runSimulatorFlow(slowEnv, slowEnv.flows[0]!);
    expect(slowRun.outcome).toBe('success');
    const delStep = slowRun.steps.find((s) => s.serviceId === 'svc-delivery')!;
    expect(delStep.latencyMs).toBeGreaterThanOrEqual(10_000);
    expect(delStep.fault).toBe('delay');

    const downEnv = applySimulatorScenario(createStarterOrderSimulator('ws-1'), 'scn-notification-down');
    const downRun = runSimulatorFlow(downEnv, downEnv.flows[0]!);
    expect(downRun.outcome).toBe('partial');
    const notifStep = downRun.steps.find((s) => s.serviceId === 'svc-notification')!;
    expect(notifStep.status).toBe(503);
    expect(notifStep.fault).toBe('down');
  });

  it('supports degraded probabilistic failure and timeout modes', () => {
    const base = createStarterOrderSimulator('ws-1');
    base.services = base.services.map((s) =>
      s.id === 'svc-payment' ? { ...s, mode: 'degraded', errorRatePercent: 50, errorStatus: 502 } : s,
    );
    const failHit = executeSimulatorRequest(base, { method: 'POST', path: '/payment/charge' }, { rng: () => 0.1 });
    expect(failHit.status).toBe(502);
    expect(failHit.fault).toBe('degraded');

    const okHit = executeSimulatorRequest(base, { method: 'POST', path: '/payment/charge' }, { rng: () => 0.9 });
    expect(okHit.status).toBe(200);

    const timeoutEnv = applySimulatorScenario(createStarterOrderSimulator('ws-1'), 'scn-payment-timeout');
    const tHit = executeSimulatorRequest(timeoutEnv, { method: 'POST', path: '/payment/charge' });
    expect(tHit.status).toBe(504);
    expect(tHit.timedOut).toBe(true);
    expect(tHit.fault).toBe('timeout');
  });
});
