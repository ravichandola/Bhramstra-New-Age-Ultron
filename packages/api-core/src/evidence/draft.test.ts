import type { RedactedExchange, SpecOperation } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { draftFromCandidate } from './draft.ts';
import { matchStep } from './match.ts';

const CANARY = { token: 'tok_CANARY_8f3a91', id: 'ord_CANARY_77', cookie: 'sid=CANARY_COOKIE_55' };

const op: SpecOperation = {
  id: 'update', method: 'PUT', pathTemplate: '/orders/{id}', tags: [], bodyKeys: ['qty'], statuses: ['200'],
  example: {
    query: { dryRun: 'true', api_key: 'EXAMPLE_KEY' },
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer EXAMPLE', 'X-Trace': 'abc' },
    body: '{"qty": 1}',
  },
};
// A recording that carries real-looking values in every place a redacted exchange can: the path, a query name, body names.
const recorded: RedactedExchange = {
  id: 'e1', stepRef: 's1', method: 'PUT', url: `https://shop.test/orders/${CANARY.id}?${CANARY.token}=***`,
  status: 200, startedAt: 1, durationMs: 5, requestBodyKeys: ['qty'],
};

describe('draftFromCandidate', () => {
  it('builds the draft from the spec example only, with path parameters as variables by default', () => {
    const [candidate] = matchStep([recorded], [op], { hosts: [] });
    const draft = draftFromCandidate(candidate!, [op]);
    expect(draft).toMatchObject({
      method: 'PUT', url: '{{baseUrl}}/orders/{{id}}', name: 'PUT /orders/{id}',
      body: { kind: 'raw', mime: 'application/json', text: '{"qty": 1}' },
      variables: { baseUrl: '', id: '' },
    });
    expect(draft!.query).toEqual([{ key: 'dryRun', value: 'true', enabled: true }]);
    expect(draft!.source).toEqual({ stepOperation: 'update', fromExchange: 'e1' });
  });

  it('drops credential-looking names from the example, so no secret is carried', () => {
    const draft = draftFromCandidate({ operationId: 'update', exchangeId: 'e1' }, [op])!;
    const names = [...draft.headers, ...draft.query].map((f) => f.key.toLowerCase());
    expect(names).not.toContain('authorization');
    expect(names).not.toContain('api_key');
    expect(names).toContain('x-trace');
  });

  it('uses the test data the person chose: a variable or a literal', () => {
    const draft = draftFromCandidate({ operationId: 'update', exchangeId: 'e1' }, [op], {
      testData: { id: { kind: 'literal', value: '42' } }, baseUrlVariable: 'shopUrl',
    })!;
    expect(draft.url).toBe('{{shopUrl}}/orders/42');
    expect(draft.variables).toEqual({ shopUrl: '' });
    const named = draftFromCandidate({ operationId: 'update', exchangeId: 'e1' }, [op], {
      testData: { id: { kind: 'variable', value: 'orderId' } },
    })!;
    expect(named.url).toBe('{{baseUrl}}/orders/{{orderId}}');
  });

  it('refuses a literal that is not a safe path segment', () => {
    const draft = draftFromCandidate({ operationId: 'update', exchangeId: 'e1' }, [op], {
      testData: { id: { kind: 'literal', value: 'x\r\ny' } },
    });
    expect(draft).toBeNull();
  });

  it('returns null for an operation that is not kept', () => {
    expect(draftFromCandidate({ operationId: 'gone', exchangeId: 'e1' }, [op])).toBeNull();
  });

  it('never contains a recorded token, id or cookie (canary)', () => {
    const exchange: RedactedExchange = { ...recorded };
    const candidates = matchStep([exchange], [op], { hosts: ['shop.test'] });
    const draft = draftFromCandidate(candidates[0]!, [op]);
    const text = JSON.stringify(draft);
    for (const value of Object.values(CANARY)) expect(text).not.toContain(value);
    expect(text).not.toContain('shop.test');
  });
});
