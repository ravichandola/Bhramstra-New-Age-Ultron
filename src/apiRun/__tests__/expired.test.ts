import { describe, expect, it } from 'vitest';
import { tokenExpiry } from '../expired';
import type { HttpClient, HttpRequest } from '../http';
import { runSuite, type RunOptions } from '../runner';
import type { ApiSuite, ApiSuiteItem } from '../types';

const get = (method: string): ApiSuiteItem => ({
  id: method, title: `${method} /orders`, operationKey: `${method} /orders`, kind: 'happy', method, path: '/orders',
  pathValues: {}, query: {}, headers: {}, expect: { status: '200' }, secured: true,
});
const suite: ApiSuite = { id: 's', name: 'S', sourceKey: 'k', baseUrl: 'https://a.test', auth: { type: 'bearer', values: {} }, variables: {}, authSchemes: [], items: [get('GET'), get('DELETE')], createdAt: 1, flows: false };

async function run(acceptsOld: boolean, secrets: Record<string, string>) {
  const sent: HttpRequest[] = [];
  const http: HttpClient = { send: async (r) => (sent.push(r), { status: r.headers.Authorization === 'Bearer old' && !acceptsOld ? 401 : 200, headers: {}, body: '', ms: 1 }) };
  const options: RunOptions = { http, secrets, allowWrites: true, openSignIn: async () => '', redirectUrl: '' };
  return { results: await runSuite(suite, options), sent };
}

describe('expired tokens', () => {
  it('reads the expiry of a JWT only', () => {
    expect(tokenExpiry(`x.${btoa('{"exp":100}')}.y`)).toBe(100_000);
    expect(tokenExpiry('opaque-token')).toBeNull();
  });

  it('must be refused by reads, and are never sent on a write', async () => {
    const { results, sent } = await run(false, { token: 'new', 'expired.token': 'old' });
    expect(results.find((r) => r.itemId === 'expired:GET')!.verdict).toBe('passed');
    expect(sent.filter((r) => r.headers.Authorization === 'Bearer old').map((r) => r.method)).toEqual(['GET']);
    expect((await run(true, { token: 'new', 'expired.token': 'old' })).results.find((r) => r.itemId === 'expired:GET')!.verdict).toBe('failed');
  });

  it('add nothing when there is none', async () => {
    expect((await run(false, { token: 'new' })).results).toHaveLength(2);
  });
});
