// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { generateCases, importApiText } from '../../apiImport';
import { pairwise } from '../../apiImport/generate/rules';
import { compare, learn } from '../baseline';
import { compile, holds } from '../expression';
import { buildFlows } from '../flows';
import type { HttpClient, HttpRequest } from '../http';
import { runSuite, type RunOptions } from '../runner';
import { rebaseBodies, upsertSuite, withLearned } from '../suite';
import type { ApiSuite } from '../types';

const SPEC = `
openapi: 3.0.0
info: { title: Shop, version: "1" }
servers: [{ url: "https://api.test" }]
security: [{ auth: [] }]
components: { securitySchemes: { auth: { type: http, scheme: bearer } } }
paths:
  /orders:
    post:
      requestBody: { content: { application/json: { schema: { type: object, properties: { qty: { type: integer, minimum: 1, maximum: 9 }, note: { type: string }, gift: { type: boolean }, size: { type: string, enum: [S, M, L] }, couponId: { type: string } } } } } }
      responses: { "201": { description: ok } }
  /orders/{orderId}:
    get: { parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }], responses: { "200": { description: ok } } }
    delete: { parameters: [{ name: orderId, in: path, required: true, schema: { type: string } }], responses: { "204": { description: ok } } }
`;

const build = (depth: 'quick' | 'normal' | 'deep' = 'normal') => {
  const inv = importApiText(SPEC);
  return upsertSuite(undefined, inv, generateCases(inv, new Set(inv.operations.map((o) => o.key)), 0, depth).map((c) => c.item), 0);
};

/** Keeps orders in memory; user B can wrongly read everyone's. */
function shop(options: { leaks: boolean }) {
  const orders = new Map<string, { owner: string; body: object }>();
  const sent: HttpRequest[] = [];
  let next = 0;
  const http: HttpClient = {
    async send(request) {
      sent.push(request);
      const reply = (status: number, body: unknown = {}) => ({ status, headers: {}, body: JSON.stringify(body), ms: 1 });
      const user = request.headers.Authorization?.replace('Bearer ', '');
      if (user !== 'A' && user !== 'B') return reply(401);
      const id = new URL(request.url).pathname.split('/')[2];
      if (request.method === 'POST') {
        const body = JSON.parse(request.body!) as { qty?: number };
        if (body.qty !== undefined && !(Number.isInteger(body.qty) && body.qty >= 1 && body.qty <= 9)) return reply(400);
        const made = `o${++next}`;
        orders.set(made, { owner: user, body });
        return reply(201, { id: made, ...body });
      }
      const order = orders.get(id ?? '');
      if (!order || (!options.leaks && order.owner !== user)) return reply(404);
      if (request.method === 'DELETE') {
        orders.delete(id!);
        return reply(204);
      }
      return reply(200, { id, total: 20, items: [{ price: 5, qty: 4 }], ...order.body });
    },
  };
  return { http, orders, sent };
}

const options = (http: HttpClient, extra: Partial<RunOptions> = {}): RunOptions => ({
  http, secrets: { token: 'A', 'other.token': 'B' }, allowWrites: true, openSignIn: async () => '', redirectUrl: '', runTag: 'r', ...extra,
});

describe('request data', () => {
  it('sends every writable field, leaving out an optional id nobody supplied', () => {
    const happy = build().items.find((i) => i.kind === 'happy' && i.method === 'POST')!;
    expect(happy.body).toEqual({ qty: 1, note: 'Created by an automated test', gift: true, size: 'S' });
  });

  it('rebases every case on a body the tester fixed', () => {
    const fixed = rebaseBodies(build(), 'POST /orders', { qty: 2, note: 'hi', gift: false, size: 'M', couponId: 'C1' });
    const bodies = Object.fromEntries(fixed.items.filter((i) => i.method === 'POST').map((i) => [i.title.split(': ')[1], i.body]));
    expect(bodies['valid request succeeds']).toEqual({ qty: 2, note: 'hi', gift: false, size: 'M', couponId: 'C1' });
    expect(bodies['qty below the minimum 1 (0)']).toMatchObject({ qty: 0, note: 'hi', couponId: 'C1' });
  });

  it('covers every pair of values with far fewer rows than every combination', () => {
    const sizes = [3, 3, 3, 3, 2];
    const rows = pairwise(sizes);
    expect(rows.length).toBeLessThan(30);
    sizes.forEach((a, i) => sizes.forEach((b, j) => {
      if (j > i) for (let x = 0; x < a; x++) for (let y = 0; y < b; y++) expect(rows.some((r) => r[i] === x && r[j] === y)).toBe(true);
    }));
  });

  it('adds cases with the depth', () => {
    expect(build('quick').items.length).toBeLessThan(build('normal').items.length);
    expect(build('deep').items.some((i) => i.kind === 'robust')).toBe(true);
    expect(build('deep').items.some((i) => i.kind === 'pairwise')).toBe(true);
  });
});

describe('baseline', () => {
  const answer = (at: string, price: unknown, currency = 'INR') => ({ requestId: at, currency, items: Array.from({ length: 50 }, () => ({ price })), email: 'a@b.co' });

  it('tells dynamic from static and reports only differences', () => {
    const rules = learn([answer('1', 5), answer('2', 5)], { email: 'a@b.co' });
    expect(Object.fromEntries(rules.map((r) => [r.path, r.mode]))).toEqual({ requestId: 'type', currency: 'type', 'items[*].price': 'type', email: 'echo' });
    expect(rules.find((r) => r.path === 'currency')!.maybeStatic).toBe('INR');
    expect(compare(rules, answer('3', 7, 'USD'), { email: 'a@b.co' })[0]!.verdict).toBe('passed');
    expect(compare(rules, answer('3', 'seven'), { email: 'a@b.co' })[0]!.detail).toContain('items[*].price was number, is string');
    const exact = rules.map((r) => (r.path === 'currency' ? { ...r, mode: 'exact' as const, values: ['INR'] } : r));
    expect(compare(exact, answer('3', 5, 'USD'), { email: 'a@b.co' })[0]!.detail).toContain('currency is "USD"');
  });

  it('handles a response with thousands of fields', () => {
    const big = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`f${i}`, i]));
    const rules = learn([big, big], undefined);
    expect(rules).toHaveLength(3000);
    expect(compare(rules, { ...big, f2999: 'x' }, undefined)[0]!.detail).toContain('f2999');
  });

  it('is learned on the first run and compared on the next', async () => {
    const { http } = shop({ leaks: false });
    const suite: ApiSuite = { ...build(), flows: false, auth: { type: 'bearer', values: {} } };
    const first = await runSuite(suite, options(http));
    expect(first.some((r) => r.learned?.length)).toBe(true);
    const learned = withLearned(suite, first);
    const second = await runSuite(learned, options(http));
    expect(second.find((r) => r.title === 'POST /orders: valid request succeeds')!.checks.map((c) => c.label).join()).toContain('matches the baseline');
  });
});

describe('business rules', () => {
  const body = { total: 20, items: [{ price: 5, qty: 4 }] };
  it('computes over lists and reads the request', () => {
    expect(holds('total == sum(items[*].price * items[*].qty)', body, {})).toBe(true);
    expect(holds('len(items) > 0 && total >= request.min', body, { min: 30 })).toBe(false);
  });
  it('cannot run code', () => {
    expect(() => compile('alert(1)')).toThrow();
    expect(() => compile('x; y')).toThrow();
    expect(holds('constructor.name == "Object"', body, {})).toBe(false);
  });
});

describe('flows', () => {
  it('creates, reads, deletes and cleans up', async () => {
    const { http, orders } = shop({ leaks: false });
    const suite: ApiSuite = { ...build(), auth: { type: 'bearer', values: {} }, items: build().items.filter((i) => i.kind === 'happy') };
    expect(buildFlows(suite.items, true)[0]!.steps.map((s) => s.label)).toEqual([
      'create', 'read what was created', 'another user cannot read it', 'creating the same again does not break', 'delete it', 'it is gone',
    ]);
    const results = await runSuite(suite, options(http));
    const flow = results.filter((r) => r.title.startsWith('Flow'));
    expect(flow.map((r) => r.verdict)).toEqual(['passed', 'passed', 'passed', 'passed', 'passed', 'passed']);
    // The one record the plain create case made stays unless its delete case took it; flows leave none.
    expect(orders.size).toBe(0);
  });

  it('compares a read with what was really sent, also when the value is new in every step', async () => {
    const { http } = shop({ leaks: false });
    const base: ApiSuite = { ...build(), auth: { type: 'bearer', values: {} }, items: build().items.filter((i) => i.kind === 'happy') };
    const suite = rebaseBodies(base, 'POST /orders', { qty: 1, note: 'n {{$run}}', gift: true, size: 'S' });
    const results = await runSuite(suite, options(http));
    expect(results.filter((r) => r.title.startsWith('Flow') && r.verdict !== 'passed')).toEqual([]);
  });

  it('finds that another user can read the record', async () => {
    const { http } = shop({ leaks: true });
    const suite: ApiSuite = { ...build(), auth: { type: 'bearer', values: {} }, items: build().items.filter((i) => i.kind === 'happy') };
    const results = await runSuite(suite, options(http));
    expect(results.find((r) => r.title.endsWith('another user cannot read it'))!.verdict).toBe('failed');
  });

  it('does not run without permission to change data', async () => {
    const { http, sent } = shop({ leaks: false });
    await runSuite({ ...build(), auth: { type: 'bearer', values: {} } }, options(http, { allowWrites: false }));
    expect(sent.every((r) => r.method === 'GET')).toBe(true);
  });
});
