// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
let folder: string;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
  folder = (await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Checks')).id;
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

interface Opened { id: string; content: Record<string, unknown>; headRevision: number }

const content = (extra: Record<string, unknown> = {}) => ({
  format: 1,
  definition: {
    method: 'GET', url: 'https://api.test/x', query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
  },
  variables: [],
  ...extra,
});
let n = 0;
const create = (extra: Record<string, unknown> = {}) =>
  call<Opened>(t.asha, 'api_create_request', t.ws, folder, `R${++n}`, JSON.stringify(content(extra)));
const refused = (extra: Record<string, unknown>, message = /not valid|can have|not a saved request/) =>
  expect(create(extra)).rejects.toThrow(message);
const bad = (assertion: unknown) => refused({ assertions: [assertion] }, /A check is not valid/);
const good = async (assertion: unknown) => {
  const saved = await create({ assertions: [assertion] });
  expect(saved.content.assertions).toEqual([assertion]);
};

// WB-AST-01
describe('saved requests: checks and extractions', () => {
  it('saves every kind of check and reads it back unchanged', async () => {
    for (const a of [
      { type: 'status', op: 'eq', value: 200 },
      { type: 'status', op: 'in', values: [200, 204] },
      { type: 'status', op: 'range', min: 200, max: 299 },
      { type: 'header', name: 'etag', op: 'exists' },
      { type: 'header', name: 'x-trace', op: 'matches', value: '^a' },
      { type: 'header', name: 'Authorization', op: 'exists' },
      { type: 'jsonPath', path: '$.id', op: 'exists' },
      { type: 'jsonPath', path: '$.id', op: 'gte', value: 1 },
      { type: 'jsonPath', path: '$.a', op: 'eq', value: null },
      { type: 'jsonPath', path: '$.a', op: 'eq', value: 'Bearer {{token}}' },
      { type: 'jsonSchema', schema: { type: 'object', required: ['id'] } },
      { type: 'responseTime', maxMs: 500 },
      { type: 'bodyContains', text: 'ok', caseSensitive: false },
    ]) await good(a);
    const ex = [{ name: 'token', from: 'jsonPath', expr: '$.access_token' }, { name: 'etag', from: 'header', expr: 'ETag' }];
    expect((await create({ extractions: ex })).content.extractions).toEqual(ex);
  });

  it('a request without checks saves exactly as before and has no check keys', async () => {
    const saved = await create();
    expect(saved.content).not.toHaveProperty('assertions');
    expect(saved.content).not.toHaveProperty('extractions');
  });

  it('refuses extra keys, missing keys, wrong types and out-of-range numbers', async () => {
    await bad({ type: 'status', op: 'eq', value: 200, extra: 1 });
    await bad({ type: 'status', op: 'eq' });
    await bad({ type: 'status', op: 'eq', value: 99 });
    await bad({ type: 'status', op: 'eq', value: '200' });
    await bad({ type: 'status', op: 'in', values: [] });
    await bad({ type: 'status', op: 'range', min: 300, max: 200 });
    await bad({ type: 'status', op: 'between', value: 1 });
    await bad({ type: 'header', name: 'bad name', op: 'exists' });
    await bad({ type: 'header', name: 'etag', op: 'eq' });
    await bad({ type: 'header', name: 'etag', op: 'exists', value: 'x' });
    await bad({ type: 'jsonPath', path: 'id', op: 'exists' });
    await bad({ type: 'jsonPath', path: '$.a', op: 'exists', value: 1 });
    await bad({ type: 'jsonPath', path: '$.a', op: 'eq', value: { a: 1 } });
    await bad({ type: 'jsonSchema', schema: [] });
    await bad({ type: 'responseTime', maxMs: 0 });
    await bad({ type: 'responseTime', maxMs: 3_600_001 });
    await bad({ type: 'bodyContains', text: 'ok' });
    await bad({ type: 'leaksSecret', needle: 'x' });
    await bad('status');
  });

  it('refuses credentials: a credential header with a value, and pasted credential values', async () => {
    await bad({ type: 'header', name: 'Set-Cookie', op: 'eq', value: 'a=1' });
    await bad({ type: 'header', name: 'x-api-key', op: 'contains', value: 'a' });
    await bad({ type: 'header', name: 'x-note', op: 'eq', value: 'Bearer abcdefgh12345678' });
    await bad({ type: 'jsonPath', path: '$.a', op: 'eq', value: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.sig' });
    await bad({ type: 'bodyContains', text: 'sk_live_abcdefgh1234', caseSensitive: true });
    await bad({ type: 'bodyContains', text: 'AKIAABCDEFGHIJKLMNOP', caseSensitive: true });
  });

  it('enforces limits: 50 checks, 20 extractions, schema size, unique extraction names', async () => {
    await expect(create({ assertions: Array(51).fill({ type: 'responseTime', maxMs: 5 }) })).rejects.toThrow(/50 checks/);
    expect((await create({ assertions: Array(50).fill({ type: 'responseTime', maxMs: 5 }) })).id).toBeTruthy();
    const ex = (i: number) => ({ name: `v${i}`, from: 'header', expr: 'x' });
    await expect(create({ extractions: Array.from({ length: 21 }, (_, i) => ex(i)) })).rejects.toThrow(/20 extractions/);
    await refused({ extractions: [ex(1), ex(1)] }, /Names must be unique/);
    await refused({ extractions: [{ name: '1bad', from: 'header', expr: 'x' }] }, /extraction is not valid/);
    await refused({ extractions: [{ name: 'a', from: 'cookie', expr: 'x' }] }, /extraction is not valid/);
    await refused({ extractions: [{ name: 'a', from: 'header', expr: 'x', extra: 1 }] }, /extraction is not valid/);
    await bad({ type: 'jsonSchema', schema: { d: 'x'.repeat(73 * 1024) } });
  });

  it('refuses a top-level key it does not know', async () => {
    await refused({ tests: [] }, /not a saved request/);
  });

  it('a new revision can add and remove checks', async () => {
    const saved = await create({ assertions: [{ type: 'status', op: 'eq', value: 200 }] });
    const save = (extra: Record<string, unknown>, expected: number) =>
      call<{ status: string; request?: Opened; head?: Opened }>(t.asha, 'api_save_request', t.ws, saved.id, JSON.stringify(content(extra)), expected);
    const removed = await save({}, saved.headRevision);
    expect(removed.status).toBe('saved');
    expect(removed.request?.content).not.toHaveProperty('assertions');
    const added = await save({ extractions: [{ name: 'a', from: 'header', expr: 'x' }] }, saved.headRevision + 1);
    expect(added.status).toBe('saved');
    await expect(save({ assertions: [{ type: 'status', op: 'eq', value: 5 }] }, saved.headRevision + 2)).rejects.toThrow(/A check is not valid/);
    expect((await save({}, saved.headRevision)).status).toBe('conflict');
  });
});
