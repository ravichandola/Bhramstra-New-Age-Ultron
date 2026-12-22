import { describe, expect, it } from 'vitest';
import type { MockHistoryEntry } from '@bhramastra/api-contracts';
import {
  buildBlankMockServer,
  extractPortFromBaseUrl,
  filterHistory,
  formatLatency,
  mockServerUrl,
  simulatorGatewayUrl,
  simulatorServiceUrl,
} from './mockServer';

describe('mockServer domain helpers', () => {
  it('builds mock and simulator URLs cleanly', () => {
    expect(mockServerUrl({ baseUrl: 'http://127.0.0.1:4010/', slug: 'payment-api' })).toBe(
      'http://127.0.0.1:4010/mock/payment-api',
    );
    expect(simulatorGatewayUrl({ baseUrl: 'http://127.0.0.1:4010/', slug: 'order-ecosystem' })).toBe(
      'http://127.0.0.1:4010/sim/order-ecosystem',
    );
    expect(
      simulatorServiceUrl(
        { baseUrl: 'http://127.0.0.1:4010', slug: 'order-ecosystem' },
        { basePath: '/payment/' },
      ),
    ).toBe('http://127.0.0.1:4010/sim/order-ecosystem/payment');
    expect(extractPortFromBaseUrl('http://127.0.0.1:5055')).toBe(5055);
  });

  it('formats latency and creates blank mock server with health route', () => {
    expect(formatLatency(120)).toBe('120 ms');
    expect(formatLatency(10000)).toBe('10 s');
    expect(formatLatency(1500)).toBe('1.5 s');

    const server = buildBlankMockServer('ws-1', 'Demo API', 'demo-api');
    expect(server.routes).toHaveLength(1);
    expect(server.routes[0]!.path).toBe('/health');
  });

  it('filters history by status group, faults, and search query', () => {
    const entries: MockHistoryEntry[] = [
      {
        id: '1', timestamp: '2026-01-01T00:00:00Z', method: 'POST', path: '/payment/charge',
        query: {}, requestHeaders: {}, requestBodyPreview: '', status: 200, responseHeaders: {},
        responseBodyPreview: '', latencyMs: 50, simulatedDelayMs: 50, fault: 'none', timedOut: false, stateChanges: [],
        serviceName: 'Payment Service',
      },
      {
        id: '2', timestamp: '2026-01-01T00:00:01Z', method: 'POST', path: '/inventory/reserve',
        query: {}, requestHeaders: {}, requestBodyPreview: '', status: 409, responseHeaders: {},
        responseBodyPreview: '', latencyMs: 60, simulatedDelayMs: 60, fault: 'none', timedOut: false, stateChanges: [],
        serviceName: 'Inventory Service',
      },
      {
        id: '3', timestamp: '2026-01-01T00:00:02Z', method: 'POST', path: '/delivery/schedule',
        query: {}, requestHeaders: {}, requestBodyPreview: '', status: 504, responseHeaders: {},
        responseBodyPreview: '', latencyMs: 10000, simulatedDelayMs: 10000, fault: 'timeout', timedOut: true, stateChanges: [],
        serviceName: 'Delivery Service',
      },
    ];

    expect(filterHistory(entries, '', '2xx')).toHaveLength(1);
    expect(filterHistory(entries, '', '4xx')).toHaveLength(1);
    expect(filterHistory(entries, '', '5xx')).toHaveLength(1);
    expect(filterHistory(entries, '', 'faults')).toHaveLength(1);
    expect(filterHistory(entries, 'inventory', 'all')).toHaveLength(1);
  });
});
