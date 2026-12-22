// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
}, 30_000);
afterEach(async () => { await t?.db.pg.close(); });

const content = (over: Record<string, unknown> = {}) => ({
  format: 1,
  definition: {
    method: 'GET', url: 'https://api.example.test/users', query: [], headers: [],
    auth: { type: 'bearer', values: { token: { secret: 'prodtoken' } } },
    body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5000, headersMs: 15000, totalMs: 30000 } },
    ...over,
  },
  variables: [],
});

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}
const share = (user: TestUser, extra: { include?: boolean; ref?: unknown; content?: unknown } = {}) => call<{ id: string }>(
  user, 'api_history_share', t.ws, JSON.stringify(extra.content ?? content()), 200, JSON.stringify({ totalMs: 120 }), 'browser',
  extra.include ?? false, extra.ref === undefined ? null : JSON.stringify(extra.ref));
const setRetention = (days: number) => t.db.pg.query('update public.workspace_settings set api_retention_days = $1 where workspace_id = $2', [days, t.ws]);
const ref = () => ({ path: `${t.ws}/api-history/a1.bin`, size: 1234, contentType: 'application/json' });

describe('api_history (plan 15)', () => {
  it('stores a shared entry with who and when, and lists it for every member', async () => {
    const { id } = await share(t.asha);
    const list = await call<{ id: string; createdByName: string; mine: boolean; method: string; status: number; bodyState: string }[]>(t.kiran, 'api_history_list', t.ws, null, 50);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, createdByName: 'Asha Rao', mine: false, method: 'GET', status: 200, bodyState: 'none' });
    const mine = await call<{ mine: boolean }[]>(t.asha, 'api_history_list', t.ws, null, 50);
    expect(mine[0]!.mine).toBe(true);
    const opened = await call<{ content: { definition: { url: string } } }>(t.kiran, 'api_history_get', t.ws, id);
    expect(opened.content.definition.url).toBe('https://api.example.test/users');
  });

  it('is closed to non-members, direct table access and a disabled workbench', async () => {
    await expect(share(t.sam)).rejects.toThrow();
    await expect(call(t.sam, 'api_history_list', t.ws, null, 10)).rejects.toThrow();
    await share(t.asha);
    await expect(t.db.as(t.asha, 'select * from private.api_history')).rejects.toThrow(/permission denied/i);
    await expect(call(null, 'api_history_list', t.ws, null, 10)).rejects.toThrow();
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(share(t.asha)).rejects.toThrow(/disabled/i);
  });

  it('applies the saved-request content check to the snapshot', async () => {
    await expect(share(t.asha, { content: content({ auth: { type: 'bearer', values: { token: 'eyJhbGciOiJIUzI1NiJ9' } } }) })).rejects.toThrow(/secret/i);
    await expect(share(t.asha, { content: content({ body: { kind: 'file' } }) })).rejects.toThrow(/body/i);
    await expect(share(t.asha, { content: { nope: true } })).rejects.toThrow(/not a saved request/i);
  });

  it('canary: a bearer secret value never lands in any row or the activity log', async () => {
    const canary = 'eyJCANARYbearer.value.123';
    await expect(share(t.asha, { content: content({ auth: { type: 'bearer', values: { token: canary } } }) })).rejects.toThrow();
    await share(t.asha);
    const rows = await t.db.pg.query(`select to_jsonb(h) as h from private.api_history h`);
    const log = await t.db.pg.query(`select detail, message from public.activity_log`);
    const everything = JSON.stringify([rows.rows, log.rows]);
    expect(everything).not.toContain(canary);
    expect(everything).toContain('prodtoken');
  });

  it('roles: every member who can run may share; only the owner or an admin delete another person\'s entry', async () => {
    for (const user of [t.asha, t.kiran, t.meera, t.ravi]) await share(user);
    const { id } = await share(t.asha);
    await expect(call(t.kiran, 'api_history_delete', t.ws, id)).rejects.toThrow(/own/i);
    await call(t.asha, 'api_history_delete', t.ws, id);
    const other = await share(t.asha);
    await call(t.meera, 'api_history_delete', t.ws, other.id);
    const third = await share(t.kiran);
    await call(t.ravi, 'api_history_delete', t.ws, third.id);
    await expect(call(t.asha, 'api_history_delete', t.ws, third.id)).rejects.toThrow(/no longer exists/i);
  });

  it('retention gate: no body at 0 days, body reference with expiry when above 0 and ticked', async () => {
    await expect(share(t.asha, { include: true, ref: ref() })).rejects.toThrow(/not stored/i);
    await setRetention(7);
    const noTick = await share(t.asha, { include: false });
    expect((await call<{ bodyState: string }[]>(t.asha, 'api_history_list', t.ws, null, 50))
      .find((e) => (e as unknown as { id: string }).id === noTick.id)!.bodyState).toBe('none');
    await expect(share(t.asha, { include: false, ref: ref() })).rejects.toThrow(/include/i);
    await expect(share(t.asha, { include: true })).rejects.toThrow(/body/i);
    await expect(share(t.asha, { include: true, ref: { ...ref(), path: 'other-ws/api-history/x' } })).rejects.toThrow(/body/i);
    const withBody = await share(t.asha, { include: true, ref: ref() });
    const opened = await call<{ body: { path: string; expiresAt: string; expired: boolean } }>(t.kiran, 'api_history_get', t.ws, withBody.id);
    expect(opened.body.path).toBe(ref().path);
    expect(opened.body.expired).toBe(false);
    const days = await t.db.pg.query<{ d: number }>(`select extract(epoch from (expires_at - created_at)) / 86400 as d from private.api_history_bodies`);
    expect(Math.round(days.rows[0]!.d)).toBe(7);
  });

  it('an expired body keeps the entry and says so', async () => {
    await setRetention(1);
    const { id } = await share(t.asha, { include: true, ref: ref() });
    await t.db.pg.query(`update private.api_history_bodies set expires_at = now() - interval '1 minute'`);
    const [entry] = await call<{ bodyState: string }[]>(t.asha, 'api_history_list', t.ws, null, 50);
    expect(entry!.bodyState).toBe('expired');
    const opened = await call<{ body: { expired: boolean; path: string | null } }>(t.asha, 'api_history_get', t.ws, id);
    expect(opened.body.expired).toBe(true);
    expect(opened.body.path).toBeNull();
  });

  it('retention is bounded 0 to 90 and the column exists with a safe default', async () => {
    const [row] = (await t.db.pg.query<{ api_retention_days: number }>('select api_retention_days from public.workspace_settings where workspace_id = $1', [t.ws])).rows;
    expect(row!.api_retention_days).toBe(0);
    await expect(setRetention(91)).rejects.toThrow();
  });

  it('tells members the retention so the share dialog can disable the body option', async () => {
    expect(await call(t.asha, 'api_history_settings', t.ws)).toEqual({ retentionDays: 0 });
    await setRetention(14);
    expect(await call(t.kiran, 'api_history_settings', t.ws)).toEqual({ retentionDays: 14 });
    await expect(call(t.sam, 'api_history_settings', t.ws)).rejects.toThrow();
  });

  it('activity entries carry ids only', async () => {
    const { id } = await share(t.asha);
    await call(t.asha, 'api_history_delete', t.ws, id);
    const rows = await t.db.as<{ detail: Record<string, unknown>; message: string }>(
      t.ravi, "select message, detail from public.activity_log where detail ->> 'event' like 'workbench.history.%' order by id");
    expect(rows.map((r) => r.detail.event)).toEqual(['workbench.history.shared', 'workbench.history.deleted']);
    expect(JSON.stringify(rows)).not.toContain('api.example.test');
    expect(rows[0]!.detail).toMatchObject({ history: id });
  });

  it('shared history is capped per workspace', async () => {
    await t.db.pg.query(`insert into private.api_history (workspace_id, content, runner, created_by)
      select $1, $2::jsonb, 'browser', null from generate_series(1, 1000)`, [t.ws, JSON.stringify(content())]);
    await expect(share(t.asha)).rejects.toThrow(/1000/);
  });

  it('deleting a shared history entry with a body queues its storage object in storage_trash', async () => {
    await setRetention(7);
    const { id } = await share(t.asha, { include: true, ref: ref() });
    await call(t.asha, 'api_history_delete', t.ws, id);

    const trash = await t.db.pg.query<{ path: string }>('select * from public.take_storage_trash(10) as path');
    expect(trash.rows.map((r) => r.path)).toEqual([ref().path]);
  });

  it('run_retention queues expired history bodies once while preserving expired status', async () => {
    await setRetention(1);
    const { id } = await share(t.asha, { include: true, ref: ref() });
    await t.db.pg.query(`update private.api_history_bodies set expires_at = now() - interval '1 minute'`);

    await expect(t.db.as(t.ravi, 'select public.run_retention()')).rejects.toThrow(/permission denied/i);
    await expect(t.db.as(t.ravi, 'select private.purge_expired_api_history_bodies()')).rejects.toThrow(/permission denied/i);

    const first = (await t.db.pg.query<{ r: { history_bodies: number } }>('select public.run_retention() as r')).rows[0]!.r;
    expect(first.history_bodies).toBe(1);

    const second = (await t.db.pg.query<{ r: { history_bodies: number } }>('select public.run_retention() as r')).rows[0]!.r;
    expect(second.history_bodies).toBe(0);

    const trash = await t.db.pg.query<{ path: string }>('select * from public.take_storage_trash(10) as path');
    expect(trash.rows.map((r) => r.path)).toEqual([ref().path]);

    const [entry] = await call<{ bodyState: string }[]>(t.asha, 'api_history_list', t.ws, null, 50);
    expect(entry!.bodyState).toBe('expired');
    const opened = await call<{ body: { expired: boolean; path: string | null } }>(t.asha, 'api_history_get', t.ws, id);
    expect(opened.body.expired).toBe(true);
    expect(opened.body.path).toBeNull();

    await call(t.asha, 'api_history_delete', t.ws, id);
    const afterDeleteTrash = await t.db.pg.query<{ path: string }>('select * from public.take_storage_trash(10) as path');
    expect(afterDeleteTrash.rows).toEqual([]);
  });
});
