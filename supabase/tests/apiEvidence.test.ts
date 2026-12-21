// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
const HASH = 'a'.repeat(64);
const OPS = [
  { method: 'POST', pathTemplate: '/orders', operationId: 'createOrder', tags: ['orders'] },
  { method: 'GET', pathTemplate: '/orders/{id}', operationId: 'getOrder' },
];

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
}, 30_000);
afterEach(async () => {
  await t?.db.pg.close();
});

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}
interface Kept { revisionId: string; created: boolean; operationCount: number }
const keep = (u: TestUser, hash = HASH, ops: unknown = OPS, ws = t.ws) =>
  call<Kept>(u, 'api_keep_spec', ws, 'shop', 'Shop API', hash, JSON.stringify(ops));
const ops = (u: TestUser | null) => call<{ id: string; method: string }[]>(u, 'api_operations_list', t.ws, null);
async function firstOp(): Promise<string> {
  await keep(t.asha);
  return (await ops(t.asha)).find((o) => o.method === 'POST')!.id;
}
const confirm = (u: TestUser, op: string, step = 'step-1', conf = 0.9) =>
  call<{ id: string }>(u, 'api_confirm_evidence_link', t.ws, op, step, conf, 'method and path match', null);

describe('evidence: access gate', () => {
  const calls: [string, (u: TestUser | null) => Promise<unknown>][] = [
    ['api_keep_spec', (u) => keep(u as TestUser)],
    ['api_operations_list', (u) => ops(u)],
    ['api_confirm_evidence_link', (u) => call(u, 'api_confirm_evidence_link', t.ws, crypto.randomUUID(), 's', 0.5, 'r', null)],
    ['api_remove_evidence_link', (u) => call(u, 'api_remove_evidence_link', t.ws, crypto.randomUUID())],
    ['api_evidence_links_list', (u) => call(u, 'api_evidence_links_list', t.ws, null)],
    ['api_evidence_coverage', (u) => call(u, 'api_evidence_coverage', t.ws)],
  ];
  it.each(calls)('%s refuses a non-member and signed-out callers', async (_n, run) => {
    await expect(run(t.sam)).rejects.toThrow(/not a member/);
    await expect(run(null)).rejects.toThrow(/permission denied/);
  });
  it.each(calls)('%s refuses while the Workbench is off', async (_n, run) => {
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(run(t.asha)).rejects.toThrow(/Workbench is disabled/);
  });
  it('cannot be read or written directly', async () => {
    await keep(t.asha);
    await expect(t.db.as(t.asha, 'select * from private.api_operations')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.asha, 'select * from private.api_evidence_links')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.asha, 'delete from private.api_spec_revisions')).rejects.toThrow(/permission denied/);
  });
});

describe('evidence: keeping a spec', () => {
  it('keeps operations, and the same file again is the same revision', async () => {
    const first = await keep(t.asha);
    expect(first).toMatchObject({ created: true, operationCount: 2 });
    const again = await keep(t.meera);
    expect(again).toMatchObject({ created: false, revisionId: first.revisionId });
    expect(await ops(t.kiran)).toHaveLength(2);
  });
  it('keeps the spec details that matching and drafts need, and refuses details that are not an object', async () => {
    const details = { bodyKeys: ['sku'], statuses: ['201'], example: { body: '{"sku":"A"}' } };
    await keep(t.asha, HASH, [{ method: 'POST', pathTemplate: '/orders', details }]);
    expect(await call<{ details: unknown }[]>(t.asha, 'api_operations_list', t.ws, null)).toEqual([expect.objectContaining({ details })]);
    await expect(keep(t.asha, 'b'.repeat(64), [{ method: 'POST', pathTemplate: '/x', details: [1] }])).rejects.toThrow();
  });
  it('lists only the newest revision of a spec by default', async () => {
    await keep(t.asha);
    await new Promise((r) => setTimeout(r, 5));
    await keep(t.asha, 'b'.repeat(64), [{ method: 'GET', pathTemplate: '/health' }]);
    expect((await ops(t.asha)).map((o) => o.method)).toEqual(['GET']);
  });
  it('lets owner, admin and tester keep a spec but not a reviewer', async () => {
    await keep(t.ravi, 'c'.repeat(64));
    await keep(t.meera, 'd'.repeat(64));
    await keep(t.asha, 'e'.repeat(64));
    await expect(keep(t.kiran, 'f'.repeat(64))).rejects.toThrow(/permission|role/i);
  });
  it('refuses a bad hash, a bad method and a non-list', async () => {
    await expect(keep(t.asha, 'nothex')).rejects.toThrow();
    await expect(keep(t.asha, HASH, [{ method: 'TRACEX', pathTemplate: '/x' }])).rejects.toThrow();
    await expect(keep(t.asha, HASH, { a: 1 })).rejects.toThrow(/list/);
  });
  it('writes ids only to the activity log', async () => {
    const kept = await keep(t.asha);
    const [row] = await t.db.as<{ message: string; detail: Record<string, unknown> }>(
      t.ravi, "select message, detail from public.activity_log where workspace_id = $1 and message like 'Kept an API spec%'", [t.ws]);
    expect(row!.detail).toEqual({ specRevision: kept.revisionId });
    expect(row!.message).not.toMatch(/Shop|orders/);
  });
});

describe('evidence: reviewed links', () => {
  it('lets every role confirm, records who reviewed, and confirming again updates the same link', async () => {
    const op = await firstOp();
    const a = await confirm(t.kiran, op);
    const b = await confirm(t.asha, op, 'step-1', 0.7);
    expect(b.id).toBe(a.id);
    const links = await call<{ confidence: number; reviewedByName: string }[]>(t.ravi, 'api_evidence_links_list', t.ws, 'step-1');
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ confidence: 0.7, reviewedByName: 'Asha Rao' });
  });
  it('refuses a confidence outside 0 to 1 and an unknown operation', async () => {
    const op = await firstOp();
    await expect(confirm(t.asha, op, 's', 1.5)).rejects.toThrow();
    await expect(confirm(t.asha, crypto.randomUUID())).rejects.toThrow(/no longer exists/);
  });
  it('removes a link by its author or an admin, not by someone else', async () => {
    const op = await firstOp();
    const link = await confirm(t.asha, op);
    await expect(call(t.kiran, 'api_remove_evidence_link', t.ws, link.id)).rejects.toThrow(/Only an owner/);
    await call(t.asha, 'api_remove_evidence_link', t.ws, link.id);
    const again = await confirm(t.asha, op);
    await call(t.meera, 'api_remove_evidence_link', t.ws, again.id);
    expect(await call<unknown[]>(t.asha, 'api_evidence_links_list', t.ws, null)).toHaveLength(0);
  });
  it('logs the link id only', async () => {
    const op = await firstOp();
    const link = await confirm(t.asha, op, 'secret-step-name');
    const [row] = await t.db.as<{ detail: Record<string, unknown>; message: string }>(
      t.ravi, "select message, detail from public.activity_log where workspace_id = $1 and message like 'Confirmed%'", [t.ws]);
    expect(row!.detail).toEqual({ link: link.id, operation: op });
    expect(JSON.stringify(row)).not.toContain('secret-step-name');
  });
});

describe('evidence: coverage and the WB-EXT-10 read', () => {
  it('counts reviewed links per operation', async () => {
    const op = await firstOp();
    await confirm(t.asha, op, 's1');
    await confirm(t.kiran, op, 's2');
    const cov = await call<{ operationId: string; linkCount: number; stepRefs: string[] }[]>(t.asha, 'api_evidence_coverage', t.ws);
    expect(cov.find((c) => c.operationId === op)).toMatchObject({ linkCount: 2, stepRefs: ['s1', 's2'] });
    expect(cov.filter((c) => c.linkCount === 0)).toHaveLength(1);
  });
  it('lets another feature read through its own security-definer function, in the caller\'s workspace only', async () => {
    const op = await firstOp();
    await confirm(t.asha, op);
    await t.db.pg.exec(`create function public.other_feature_reads(p uuid) returns jsonb language sql security definer
      set search_path = '' as $$ select private.api_evidence_read(p) $$;
      grant execute on function public.other_feature_reads(uuid) to authenticated`);
    const out = await call<{ operationId: string; linkCount: number }[]>(t.kiran, 'other_feature_reads', t.ws);
    expect(out.find((o) => o.operationId === op)?.linkCount).toBe(1);
    await expect(call(t.sam, 'other_feature_reads', t.ws)).rejects.toThrow(/not a member/);
    await expect(t.db.as(t.asha, 'select private.api_evidence_read($1)', [t.ws])).rejects.toThrow(/permission denied/);
  });
});
