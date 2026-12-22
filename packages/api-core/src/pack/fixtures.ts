import type { PackInput } from './writePack.ts';

export const REQ_A = '11111111-1111-4111-8111-aaaaaaaaaaaa';
export const REQ_B = '11111111-1111-4111-8111-bbbbbbbbbbbb';
export const SUITE = '22222222-2222-4222-8222-222222222222';
export const ENV = '33333333-3333-4333-8333-333333333333';

const settings = { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } };

export function samplePack(): PackInput {
  return {
    name: 'Shop API',
    requests: [
      {
        id: REQ_B, name: 'Create order', revision: 3,
        content: {
          format: 1,
          definition: {
            method: 'POST', url: '{{baseUrl}}/orders', query: [], headers: [{ key: 'Content-Type', value: 'application/json', enabled: true }],
            auth: { type: 'bearer', values: { token: { secret: 'shop_token' } } },
            body: { kind: 'raw', mime: 'application/json', text: '{"sku":"{{data.sku}}"}' }, settings, source: { kind: 'manual' },
          },
          variables: [],
          assertions: [{ type: 'status', op: 'eq', value: 201 }],
        },
      },
      {
        id: REQ_A, name: 'List orders', revision: 1,
        content: {
          format: 1,
          definition: { method: 'GET', url: '{{baseUrl}}/orders', query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' }, settings, source: { kind: 'manual' } },
          variables: [],
        },
      },
    ],
    suites: [{
      id: SUITE, name: 'Smoke', revision: 2, approvedRevision: 2,
      steps: [
        { id: 'list', requestId: REQ_A, requestRevision: 1, onFail: 'stop' },
        { id: 'create', requestId: REQ_B, requestRevision: 3, onFail: 'continue' },
      ],
      data: { columns: ['sku', 'note'], rows: [{ sku: 'A-1', note: 'plain' }, { sku: 'B,2', note: 'say "hi"' }] },
    }],
    environments: [{
      id: ENV, name: 'Staging', revision: 1, kind: 'staging', allowedHosts: [],
      values: [{ key: 'baseUrl', value: 'https://staging.example.com', enabled: true }, { key: 'api_pass', value: { secret: 'shop_token' }, enabled: true }],
      authProfiles: {},
    }],
  };
}
