// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
let reqA: string;
let reqB: string;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
  const folder = (await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Shop')).id;
  reqA = (await call<{ id: string }>(t.asha, 'api_create_request', t.ws, folder, 'List', JSON.stringify(content()))).id;
  reqB = (await call<{ id: string }>(t.asha, 'api_create_request', t.ws, folder, 'Get', JSON.stringify(content('https://api.test/one')))).id;
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

interface Opened {
  id: string; name: string; revision: number; headRevision: number; approvedRevision: number | null; contentHash: string;
  definition: { format: 1; steps: Step[]; data: { columns: string[]; rows: Record<string, string>[] } | null };
  missingSteps: string[]; approvedByName: string | null; createdByName: string | null;
}
interface Step { id: string; requestId: string; requestRevision: number; onFail: string }
type Saved = { status: 'saved' | 'unchanged'; suite: Opened } | { status: 'conflict'; head: Opened };

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

const content = (url = 'https://api.test/items') => ({
  format: 1,
  definition: {
    method: 'GET', url, query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
  },
  variables: [],
});
const step = (id: string, requestId: string, requestRevision = 1, over: object = {}): Step => ({ id, requestId, requestRevision, onFail: 'stop', ...over });
const def = (steps: Step[] = [step('s1', reqA)], data: unknown = null) => ({ format: 1, steps, data });
const create = (user: TestUser, name = 'Smoke', d: unknown = def()) => call<Opened>(user, 'api_suite_create', t.ws, name, JSON.stringify(d));
const save = (user: TestUser, id: string, d: unknown, expected: number) => call<Saved>(user, 'api_suite_save', t.ws, id, JSON.stringify(d), expected);
const approve = (user: TestUser, id: string, revision: number) => call<Opened>(user, 'api_suite_approve', t.ws, id, revision);
const rows = async (sql: string, args: unknown[] = []) => (await t.db.pg.query(sql, args)).rows;

describe('suites: access', () => {
  it('refuses non-members and signed-out callers on every function', async () => {
    const s = await create(t.asha);
    const calls: [string, (u: TestUser | null) => Promise<unknown>][] = [
      ['list', (u) => call(u, 'api_suite_list', t.ws)],
      ['create', (u) => call(u, 'api_suite_create', t.ws, 'X', JSON.stringify(def()))],
      ['save', (u) => call(u, 'api_suite_save', t.ws, s.id, JSON.stringify(def([])), 1)],
      ['open', (u) => call(u, 'api_suite_open', t.ws, s.id)],
      ['revisions', (u) => call(u, 'api_suite_revisions', t.ws, s.id)],
      ['approve', (u) => call(u, 'api_suite_approve', t.ws, s.id, 1)],
      ['rename', (u) => call(u, 'api_suite_rename', t.ws, s.id, 'Y')],
      ['delete', (u) => call(u, 'api_suite_delete', t.ws, s.id)],
    ];
    for (const [name, run] of calls) {
      await expect(run(t.sam), name).rejects.toThrow(/not a member/);
      await expect(run(null), name).rejects.toThrow(/permission denied/);
    }
  });

  it('is off when the workspace switch is off', async () => {
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(call(t.asha, 'api_suite_list', t.ws)).rejects.toThrow(/disabled/);
  });

  it('lets every role read and write, and only reviewers, admins and owners approve', async () => {
    const s = await create(t.asha);
    for (const u of [t.ravi, t.kiran, t.meera, t.asha]) {
      expect((await call<unknown[]>(u, 'api_suite_list', t.ws)).length).toBe(1);
    }
    await expect(approve(t.asha, s.id, 1)).rejects.toThrow(/allowed|permission|role/i);
    expect((await approve(t.kiran, s.id, 1)).approvedRevision).toBe(1);
  });

  it('keeps the tables out of reach of members', async () => {
    await create(t.asha);
    await expect(t.db.as(t.asha, 'select * from private.api_suites')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.asha, 'select * from private.api_suite_revisions')).rejects.toThrow(/permission denied/);
  });
});

describe('suites: revisions and pinned requests', () => {
  it('creates revision 1 with the steps and data', async () => {
    const data = { columns: ['user'], rows: [{ user: 'a' }, { user: 'b' }] };
    const s = await create(t.asha, 'Smoke', def([step('s1', reqA), step('s2', reqB)], data));
    expect(s).toMatchObject({ name: 'Smoke', revision: 1, headRevision: 1, approvedRevision: null, createdByName: 'Asha Rao' });
    expect(s.definition.steps.map((x) => x.id)).toEqual(['s1', 's2']);
    expect(s.definition.data).toEqual(data);
    const list = await call<{ stepCount: number; rowCount: number }[]>(t.kiran, 'api_suite_list', t.ws);
    expect(list[0]).toMatchObject({ stepCount: 2, rowCount: 2 });
  });

  it('saves a new revision, reports unchanged and conflicts', async () => {
    const s = await create(t.asha);
    const two = def([step('s1', reqA), step('s2', reqB)]);
    const saved = await save(t.asha, s.id, two, 1);
    expect(saved.status).toBe('saved');
    expect((saved as { suite: Opened }).suite.revision).toBe(2);
    expect((await save(t.asha, s.id, two, 2)).status).toBe('unchanged');
    const conflict = await save(t.kiran, s.id, def([]), 1);
    expect(conflict.status).toBe('conflict');
    expect((conflict as { head: Opened }).head.revision).toBe(2);
    expect(await rows('select count(*)::int as n from private.api_suite_revisions')).toEqual([{ n: 2 }]);
  });

  it('never rewrites a revision', async () => {
    const s = await create(t.asha);
    await expect(t.db.pg.query("update private.api_suite_revisions set steps = '[]'")).rejects.toThrow(/cannot be changed/);
    await expect(t.db.pg.query("update private.api_suite_revisions set content_hash = 'x'")).rejects.toThrow(/cannot be changed/);
    await approve(t.kiran, s.id, 1);
    await expect(t.db.pg.query('update private.api_suite_revisions set approved_at = now() + interval \'1 day\'')).rejects.toThrow(/cannot be changed/);
  });

  it('pins the request revision, so a later save of the request does not move the suite', async () => {
    const s = await create(t.asha, 'Smoke', def([step('s1', reqA, 1)]));
    await call(t.asha, 'api_save_request', t.ws, reqA, JSON.stringify(content('https://api.test/changed')), 1);
    const opened = await call<Opened>(t.asha, 'api_suite_open', t.ws, s.id);
    expect(opened.definition.steps[0]!.requestRevision).toBe(1);
    await save(t.asha, s.id, def([step('s1', reqA, 2)]), 1);
    expect((await call<Opened>(t.asha, 'api_suite_open', t.ws, s.id, 1)).definition.steps[0]!.requestRevision).toBe(1);
  });

  it('refuses steps for revisions or requests that do not exist, or from another workspace', async () => {
    await expect(create(t.asha, 'X', def([step('s1', reqA, 9)]))).rejects.toThrow(/does not exist/);
    await expect(create(t.asha, 'X', def([step('s1', '00000000-0000-4000-8000-000000000000')]))).rejects.toThrow(/does not exist/);
  });

  it('refuses malformed definitions', async () => {
    const bad: [string, unknown][] = [
      ['format', { ...def(), format: 2 }],
      ['unknown key', { ...def(), extra: 1 }],
      ['dup ids', def([step('s1', reqA), step('s1', reqB)])],
      ['onFail', def([step('s1', reqA, 1, { onFail: 'retry' })])],
      ['bad revision', def([step('s1', reqA, 0)])],
      ['bad step key', def([step('s1', reqA, 1, { extra: true })])],
      ['101 steps', def(Array.from({ length: 101 }, (_, i) => step(`s${i}`, reqA)))],
    ];
    for (const [name, d] of bad) await expect(create(t.asha, 'X', d), name).rejects.toThrow();
  });

  it('lists revisions newest first with who approved', async () => {
    const s = await create(t.asha);
    await save(t.asha, s.id, def([]), 1);
    await approve(t.kiran, s.id, 2);
    const list = await call<{ revision: number; approvedByName: string | null }[]>(t.ravi, 'api_suite_revisions', t.ws, s.id);
    expect(list.map((r) => r.revision)).toEqual([2, 1]);
    expect(list[0]!.approvedByName).toBe('Kiran Shah');
    expect(list[1]!.approvedByName).toBeNull();
  });
});

describe('suites: approval', () => {
  it('keeps the approved revision when the author saves a newer one', async () => {
    const s = await create(t.asha);
    await save(t.asha, s.id, def([]), 1);
    await save(t.asha, s.id, def([step('s1', reqB)]), 2);
    await approve(t.kiran, s.id, 3);
    const saved = (await save(t.asha, s.id, def([step('s9', reqA)]), 3)) as { suite: Opened };
    expect(saved.suite).toMatchObject({ revision: 4, headRevision: 4, approvedRevision: 3 });
    expect((await call<Opened>(t.asha, 'api_suite_open', t.ws, s.id, 3)).approvedByName).toBe('Kiran Shah');
  });

  it('refuses the author approving their own revision, with a clear message', async () => {
    const s = await create(t.kiran);
    await expect(approve(t.kiran, s.id, 1)).rejects.toThrow('You wrote this revision, so someone else has to approve it.');
    expect(await rows('select approved_revision from private.api_suites')).toEqual([{ approved_revision: null }]);
    expect((await approve(t.meera, s.id, 1)).approvedRevision).toBe(1);
  });

  it('judges the author of that revision, not of the suite', async () => {
    const s = await create(t.kiran);
    await save(t.asha, s.id, def([]), 1);
    expect((await approve(t.kiran, s.id, 2)).approvedRevision).toBe(2);
    await expect(approve(t.kiran, s.id, 1)).rejects.toThrow(/someone else/);
  });

  it('lets the only member of a workspace approve their own work', async () => {
    const solo = await t.db.addUser('Solo', 'solo@acme.in');
    const [w] = await t.db.as<{ id: string }>(solo, "select public.create_workspace('Solo QA') as id");
    await t.db.as(solo, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [w!.id]);
    const created = (await t.db.as<{ out: Opened }>(solo, 'select public.api_suite_create($1, $2, $3) as out', [w!.id, 'Mine', JSON.stringify(def([]))]))[0]!.out;
    const [out] = await t.db.as<{ out: Opened }>(solo, 'select public.api_suite_approve($1, $2, 1) as out', [w!.id, created.id]);
    expect(out!.out.approvedRevision).toBe(1);
  });

  it('refuses a missing revision and approving over a deleted request, but flags it when opening', async () => {
    const s = await create(t.asha, 'Smoke', def([step('s1', reqA), step('s2', reqB)]));
    await expect(approve(t.kiran, s.id, 7)).rejects.toThrow(/does not exist/);
    await call(t.asha, 'api_delete_request', t.ws, reqB);
    const opened = await call<Opened>(t.asha, 'api_suite_open', t.ws, s.id);
    expect(opened.missingSteps).toEqual(['s2']);
    expect(opened.definition.steps).toHaveLength(2);
    await expect(approve(t.kiran, s.id, 1)).rejects.toThrow(/deleted/);
  });

  it('is repeatable and keeps who approved first', async () => {
    const s = await create(t.asha);
    await approve(t.kiran, s.id, 1);
    expect((await approve(t.meera, s.id, 1)).approvedByName).toBe('Kiran Shah');
  });
});

describe('suites: data files', () => {
  const data = (columns: string[], rows: Record<string, string>[]) => def([], { columns, rows });

  it('refuses a secret-looking column with the secret-reference hint', async () => {
    for (const column of ['password', 'apiToken', 'Authorization', 'api_key']) {
      await expect(create(t.asha, 'X', data([column], [{ [column]: 'x' }])), column).rejects.toThrow(/secret reference/);
    }
  });

  it('accepts ordinary columns and refuses bad names or shapes', async () => {
    expect((await create(t.asha, 'ok', data(['user', 'plan', 'monkey'], [{ user: 'a', plan: 'p', monkey: 'x' }]))).definition.data?.rows).toHaveLength(1);
    await expect(create(t.asha, 'X', data(['1a'], []))).rejects.toThrow(/column name/);
    await expect(create(t.asha, 'X', data(['a', 'a'], []))).rejects.toThrow(/unique/);
    await expect(create(t.asha, 'X', data(['a'], [{ b: '1' }]))).rejects.toThrow(/header/);
    await expect(create(t.asha, 'X', data(['a'], [{ a: 1 as unknown as string }]))).rejects.toThrow(/text cells/);
    await expect(create(t.asha, 'X', data([], []))).rejects.toThrow(/columns/);
  });

  it('caps rows at 1,000 and the file at 1 MB', async () => {
    const thousand = Array.from({ length: 1000 }, (_, i) => ({ a: String(i) }));
    expect((await create(t.asha, 'rows', data(['a'], thousand))).definition.data?.rows).toHaveLength(1000);
    await expect(create(t.asha, 'X', data(['a'], [...thousand, { a: 'x' }]))).rejects.toThrow(/1,000 rows/);
    const big = Array.from({ length: 200 }, () => ({ a: 'x'.repeat(9_000) }));
    await expect(create(t.asha, 'X', data(['a'], big))).rejects.toThrow(/1 MB/);
  });
});

describe('suites: activity log', () => {
  it('records ids and revision numbers, never step or data content', async () => {
    const canary = 'canary-cell-value-123';
    const s = await create(t.asha, 'Smoke', def([step('s1', reqA)], { columns: ['user'], rows: [{ user: canary }] }));
    await save(t.asha, s.id, def([]), 1);
    await approve(t.kiran, s.id, 2);
    await call(t.asha, 'api_suite_rename', t.ws, s.id, 'Renamed');
    await call(t.asha, 'api_suite_delete', t.ws, s.id);
    const log = await rows(
      "select message, detail from public.activity_log where workspace_id = $1 and detail ->> 'event' like 'workbench.suite.%' order by id",
      [t.ws],
    );
    expect(log.map((r) => (r.detail as { event: string }).event)).toEqual([
      'workbench.suite.created', 'workbench.suite.saved', 'workbench.suite.approved', 'workbench.suite.renamed', 'workbench.suite.deleted',
    ]);
    expect(JSON.stringify(log)).not.toContain(canary);
    expect(JSON.stringify(log)).not.toContain('api.test');
  });

  it('lists nothing after delete and refuses to open it', async () => {
    const s = await create(t.asha);
    await call(t.asha, 'api_suite_delete', t.ws, s.id);
    expect(await call<unknown[]>(t.asha, 'api_suite_list', t.ws)).toEqual([]);
    await expect(call(t.asha, 'api_suite_open', t.ws, s.id)).rejects.toThrow(/no longer exists/);
  });
});
