// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

const locator = { version: 1, selector: 'testId="login"', selectedId: 'c0', frames: [], documentId: 'd', candidates: [{ id: 'c0', steps: [{ kind: 'testId', value: 'login' }], matchCount: 1, fragile: false, reason: '' }] };
const el = (over: Record<string, unknown> = {}) => ({ id: 'el-1', name: 'Sign in button', origin: 'https://shop.test', locator, selector: 'testId="login"', frame_selector: null, ...over });
const add = (user: typeof t.asha, elements: unknown[]) =>
  t.db.as<{ id: string; name: string; created_by: string }>(user, 'select * from public.add_shared_elements($1, $2)', [t.ws, JSON.stringify(elements)]);

describe('shared elements', () => {
  it('members add linked elements; a second add keeps the workspace copy and returns it', async () => {
    expect((await add(t.asha, [el()])).map((r) => [r.id, r.name, r.created_by])).toEqual([['el-1', 'Sign in button', t.asha.id]]);
    const again = await add(t.kiran, [el({ name: 'Other name' }), el({ id: 'el-2', name: 'Cart link' })]);
    expect(again.map((r) => [r.id, r.name]).sort()).toEqual([['el-1', 'Sign in button'], ['el-2', 'Cart link']]);
    expect(await t.db.as(t.meera, 'select id from public.shared_elements order by id')).toEqual([{ id: 'el-1' }, { id: 'el-2' }]);
  });

  it('strangers neither read nor add', async () => {
    await add(t.asha, [el()]);
    expect(await t.db.as(t.sam, 'select * from public.shared_elements')).toEqual([]);
    await expect(add(t.sam, [el({ id: 'x' })])).rejects.toThrow();
    await expect(t.db.as(t.sam, `insert into public.shared_elements (workspace_id, id, name, locator) values ($1, 'x', 'X', $2)`, [t.ws, JSON.stringify(locator)]))
      .rejects.toThrow(/row-level security/);
  });

  it('any member changes an element (last write wins) and who and when are set by the database', async () => {
    await add(t.asha, [el()]);
    const [row] = await t.db.as<{ name: string; updated_by: string; created_by: string }>(t.kiran,
      "insert into public.shared_elements (workspace_id, id, name, locator, selector) values ($1, 'el-1', 'Login', $2, 'role=button') on conflict (workspace_id, id) do update set name = excluded.name, selector = excluded.selector returning name, updated_by, created_by",
      [t.ws, JSON.stringify(locator)]);
    expect(row).toEqual({ name: 'Login', updated_by: t.kiran.id, created_by: t.asha.id });
    await expect(t.db.as(t.kiran, `update public.shared_elements set workspace_id = gen_random_uuid()`)).rejects.toThrow();
  });

  it('refuses elements without a name or locator, credentials in the origin, and oversized batches', async () => {
    await expect(add(t.asha, [el({ name: ' ' })])).rejects.toThrow(/not valid/);
    await expect(add(t.asha, [el({ locator: 'x' })])).rejects.toThrow(/not valid/);
    await expect(add(t.asha, [el({ origin: 'https://u:p@shop.test' })])).rejects.toThrow(/not valid/);
    await expect(add(t.asha, Array.from({ length: 501 }, (_, i) => el({ id: `el-${i}` })))).rejects.toThrow(/at most 500/);
    await expect(t.db.as(t.asha, 'select * from public.add_shared_elements($1, $2)', [t.ws, '{}'])).rejects.toThrow(/must be a list/);
  });
});
