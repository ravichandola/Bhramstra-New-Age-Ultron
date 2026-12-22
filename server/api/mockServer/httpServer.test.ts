// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { applySimulatorScenario, createStarterOrderSimulator } from '@bhramastra/api-core';
import { startLocalMockServer, type LocalMockServerHandle } from './httpServer.ts';

let handle: LocalMockServerHandle | null = null;

afterEach(async () => {
  if (handle) {
    await handle.close();
    handle = null;
  }
});

describe('Local HTTP mock and simulator server', () => {
  it('serves standalone mock routes and logs redacted history', async () => {
    handle = await startLocalMockServer({ port: 0, skipRealDelay: true });

    const res = await fetch(`${handle.url}/mock/payment-api/payments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer top-secret' },
      body: JSON.stringify({ amount: 500 }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as { paymentId: string; status: string };
    expect(json.paymentId).toBe('PAY1');
    expect(json.status).toBe('SUCCESS');

    const history = handle.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0]!.requestHeaders.authorization).toBe('[REDACTED]');
  });

  it('routes simulator requests across services and persists shared state across calls', async () => {
    const sim = applySimulatorScenario(createStarterOrderSimulator('ws-1'), 'scn-payment-ok-inv-fail');
    handle = await startLocalMockServer({ port: 0, simulators: [sim], skipRealDelay: true });

    const payRes = await fetch(`${handle.url}/sim/order-ecosystem/payment/charge`, { method: 'POST' });
    expect(payRes.status).toBe(200);

    const invRes = await fetch(`${handle.url}/sim/order-ecosystem/inventory/reserve`, { method: 'POST' });
    expect(invRes.status).toBe(409);
    const invBody = (await invRes.json()) as { error: string };
    expect(invBody.error).toBe('INVENTORY_UNAVAILABLE');

    expect(handle.getState('order-ecosystem').orderStatus).toBe('REFUND_REQUIRED');
  });

  it('supports live config upload and reset over the control API', async () => {
    handle = await startLocalMockServer({ port: 0, skipRealDelay: true });
    const statusRes = await fetch(`${handle.url}/__bhramastra__/status`);
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as { ok: boolean; mockServers: unknown[]; simulators: unknown[] };
    expect(status.ok).toBe(true);
    expect(status.mockServers.length).toBeGreaterThanOrEqual(1);
    expect(status.simulators.length).toBeGreaterThanOrEqual(1);

    await fetch(`${handle.url}/mock/payment-api/payments`, { method: 'POST' });
    expect(handle.getHistory().length).toBe(1);

    const resetRes = await fetch(`${handle.url}/__bhramastra__/reset`, { method: 'POST' });
    expect(resetRes.status).toBe(200);
    expect(handle.getHistory().length).toBe(0);
  });
});
