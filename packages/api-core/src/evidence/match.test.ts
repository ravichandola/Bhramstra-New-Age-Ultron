import type { RedactedExchange, SpecOperation } from '@bhramastra/api-contracts';
import { describe, expect, it } from 'vitest';
import { CONFIDENCE, matchStep, pathMatch, statusFamilyMatches, type MatchContext } from './match.ts';

const op = (o: Partial<SpecOperation> & Pick<SpecOperation, 'id' | 'method' | 'pathTemplate'>): SpecOperation =>
  ({ tags: [], bodyKeys: [], statuses: [], ...o });
const ex = (o: Partial<RedactedExchange> = {}): RedactedExchange => ({
  id: 'e1', stepRef: 's1', method: 'POST', url: 'https://shop.test/orders', status: 201, startedAt: 10_000, durationMs: 50, ...o,
});

const OPS: SpecOperation[] = [
  op({ id: 'create', method: 'POST', pathTemplate: '/orders', bodyKeys: ['sku', 'qty'], statuses: ['201', '4xx'] }),
  op({ id: 'get', method: 'GET', pathTemplate: '/orders/{id}', statuses: ['200', '404'] }),
  op({ id: 'latest', method: 'GET', pathTemplate: '/orders/latest', statuses: ['200'] }),
  op({ id: 'list', method: 'GET', pathTemplate: '/orders' }),
];
const CTX: MatchContext = { hosts: ['shop.test'], window: { startedAt: 9_000, endedAt: 11_000 } };

describe('pathMatch', () => {
  it.each([
    ['/orders', '/orders', true], ['/orders/', '/orders', true], ['/orders/42', '/orders/{id}', true],
    ['/orders/42/items', '/orders/{id}', false], ['/orders', '/orders/{id}', false], ['/Orders', '/orders', false],
    ['/a/1/b/2', '/a/{x}/b/{y}', true], ['/orders/%2F', '/orders/{id}', true],
  ])('%s against %s is %s', (path, tpl, expected) => {
    expect(pathMatch(path, tpl).matched).toBe(expected);
  });
  it('counts literal segments so a fixed path is more specific than a parameter', () => {
    expect(pathMatch('/orders/latest', '/orders/latest').literal).toBe(2);
    expect(pathMatch('/orders/latest', '/orders/{id}').literal).toBe(1);
  });
});

describe('statusFamilyMatches', () => {
  it.each([[201, ['201'], 'exact'], [404, ['4xx'], 'family'], [500, ['2xx'], 'none'], [200, [], 'unknown']])(
    '%s against %j is %s', (status, declared, expected) => {
      expect(statusFamilyMatches(status, declared)).toBe(expected);
    });
});

describe('matchStep: fixture recordings', () => {
  it('ranks POST /orders first with every reason shown', () => {
    const [top] = matchStep([ex({ requestBodyKeys: ['sku', 'qty'] })], OPS, CTX);
    expect(top).toMatchObject({ operationId: 'create', exchangeId: 'e1', preselected: true });
    expect(top!.confidence).toBeGreaterThanOrEqual(CONFIDENCE.preselect);
    expect(top!.reasons.join(' | ')).toMatch(/method POST/);
    expect(top!.reasons.join(' | ')).toMatch(/path \/orders matches \/orders/);
    expect(top!.reasons.join(' | ')).toMatch(/host shop\.test is an environment host/);
    expect(top!.reasons.join(' | ')).toMatch(/inside the step time window/);
    expect(top!.reasons.join(' | ')).toMatch(/body fields sku, qty/);
    expect(top!.reasons.join(' | ')).toMatch(/status 201 is documented/);
  });

  it('never lists an operation with another method or path', () => {
    const out = matchStep([ex({ method: 'DELETE' })], OPS, CTX);
    expect(out).toEqual([]);
    expect(matchStep([ex({ url: 'https://shop.test/cart' })], OPS, CTX)).toEqual([]);
  });

  it('prefers the fixed path /orders/latest over /orders/{id}', () => {
    const out = matchStep([ex({ method: 'GET', url: 'https://shop.test/orders/latest', status: 200 })], OPS, CTX);
    expect(out.map((c) => c.operationId)).toEqual(['latest', 'get']);
    expect(out[0]!.confidence).toBeGreaterThan(out[1]!.confidence);
  });

  it('lists but does not pre-select a call to a host that is not in the environment', () => {
    const [c] = matchStep([ex({ url: 'https://cdn.other.test/orders' })], OPS, CTX);
    expect(c!.operationId).toBe('create');
    expect(c!.preselected).toBe(false);
    expect(c!.reasons.join(' ')).toMatch(/host cdn\.other\.test is not an environment host/);
  });

  it('lowers confidence outside the time window and says so', () => {
    const inside = matchStep([ex()], OPS, CTX)[0]!;
    const outside = matchStep([ex({ startedAt: 60_000 })], OPS, CTX)[0]!;
    expect(outside.confidence).toBeLessThan(inside.confidence);
    expect(outside.reasons.join(' ')).toMatch(/outside the step time window/);
  });

  it('lowers confidence when the body fields do not fit the schema, or the status is undocumented', () => {
    const fits = matchStep([ex({ requestBodyKeys: ['sku', 'qty'] })], OPS, CTX)[0]!;
    const off = matchStep([ex({ requestBodyKeys: ['foo'], status: 500 })], OPS, CTX)[0]!;
    expect(off.confidence).toBeLessThan(fits.confidence);
    expect(off.reasons.join(' ')).toMatch(/none of the body fields/);
    expect(off.reasons.join(' ')).toMatch(/status 500 is not documented/);
  });

  it('does not pre-select a path-only match, and never two candidates that are close', () => {
    const [bare] = matchStep([ex()], [OPS[0]!], { hosts: [] });
    expect(bare!.confidence).toBeLessThan(CONFIDENCE.preselect);
    expect(bare!.preselected).toBe(false);
    const twin = matchStep([ex()], [OPS[0]!, op({ id: 'create2', method: 'POST', pathTemplate: '/orders', bodyKeys: ['sku'], statuses: ['201'] })], CTX);
    expect(twin.some((c) => c.preselected)).toBe(false);
  });

  it('strips a base path from the exchange before matching', () => {
    const out = matchStep([ex({ url: 'https://shop.test/v1/orders' })], OPS, { ...CTX, basePath: '/v1' });
    expect(out[0]!.operationId).toBe('create');
  });

  it('keeps the best exchange per operation and sorts by confidence', () => {
    const out = matchStep(
      [ex({ id: 'far', startedAt: 90_000 }), ex({ id: 'near', requestBodyKeys: ['sku'] })], OPS, CTX);
    const create = out.filter((c) => c.operationId === 'create');
    expect(create).toHaveLength(1);
    expect(create[0]!.exchangeId).toBe('near');
    expect(out.map((c) => c.confidence)).toEqual([...out.map((c) => c.confidence)].sort((a, b) => b - a));
  });

  it('keeps confidence in 0..1 and is deterministic', () => {
    const run = () => matchStep([ex({ requestBodyKeys: ['sku', 'qty'] }), ex({ id: 'e2', method: 'GET' })], OPS, CTX);
    expect(run()).toEqual(run());
    for (const c of run()) {
      expect(c.confidence).toBeGreaterThanOrEqual(0);
      expect(c.confidence).toBeLessThanOrEqual(1);
    }
  });
});

describe('CONFIDENCE constants', () => {
  it('are ordered so a path-only match is listed but not pre-selected, and the best case stays within 1', () => {
    expect(CONFIDENCE.list).toBeLessThan(CONFIDENCE.preselect);
    expect(CONFIDENCE.methodAndPath).toBeGreaterThanOrEqual(CONFIDENCE.list);
    expect(CONFIDENCE.methodAndPath).toBeLessThan(CONFIDENCE.preselect);
    const best = CONFIDENCE.methodAndPath + CONFIDENCE.pathLiteralBonus + CONFIDENCE.host + CONFIDENCE.window
      + CONFIDENCE.body + CONFIDENCE.status;
    expect(best).toBeCloseTo(1, 10);
  });
});
