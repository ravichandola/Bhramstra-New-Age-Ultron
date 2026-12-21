// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

interface Folder { id: string; parentId: string | null; name: string }

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}
const folder = (user: TestUser, name: string, parent: string | null = null, ws = t.ws) =>
  call<Folder>(user, 'api_create_folder', ws, parent, name);
const tree = (user: TestUser | null, ws = t.ws) =>
  call<{ folders: Folder[]; requests: unknown[] }>(user, 'api_saved_tree', ws);

describe('saved requests: access gate (WB-ACC-01)', () => {
  const calls: [string, (u: TestUser | null) => Promise<unknown>][] = [
    ['api_saved_tree', (u) => tree(u)],
    ['api_create_folder', (u) => folder(u as TestUser, 'X')],
    ['api_rename_folder', (u) => call(u, 'api_rename_folder', t.ws, crypto.randomUUID(), 'X')],
    ['api_delete_folder', (u) => call(u, 'api_delete_folder', t.ws, crypto.randomUUID())],
  ];

  it.each(calls)('%s refuses a person who is not a member, and anyone signed out', async (_name, run) => {
    await expect(run(t.sam)).rejects.toThrow(/not a member/);
    await expect(run(null)).rejects.toThrow(/permission denied/);
  });

  it.each(calls)('%s refuses while the Workbench is off', async (_name, run) => {
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(run(t.asha)).rejects.toThrow(/Workbench is disabled/);
  });

  it('lets every role create and see folders', async () => {
    for (const user of [t.ravi, t.meera, t.kiran, t.asha]) {
      await folder(user, `By ${user.email}`);
    }
    expect((await tree(t.kiran)).folders).toHaveLength(4);
  });

  it('cannot be read or written directly, by a member or by anyone else', async () => {
    await folder(t.asha, 'Mine');
    await expect(t.db.as(t.asha, 'select * from private.api_collections')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.asha, "update private.api_collections set name = 'x'")).rejects.toThrow(/permission denied/);
    await expect(t.db.as(null, 'select * from private.api_requests')).rejects.toThrow(/permission denied/);
  });
});

describe('saved requests: folders', () => {
  it('creates a collection and nested folders and lists them by name', async () => {
    const shop = await folder(t.asha, 'Shop');
    const orders = await folder(t.asha, 'Orders', shop.id);
    await folder(t.asha, 'Admin');
    const { folders } = await tree(t.asha);
    expect(folders.map((f) => f.name)).toEqual(['Admin', 'Orders', 'Shop']);
    expect(folders.find((f) => f.id === orders.id)?.parentId).toBe(shop.id);
    expect(shop.parentId).toBeNull();
  });

  it('trims names and refuses blank or long ones', async () => {
    expect((await folder(t.asha, '  Shop  ')).name).toBe('Shop');
    await expect(folder(t.asha, '   ')).rejects.toThrow(/name of 1 to 200/);
    await expect(folder(t.asha, 'x'.repeat(201))).rejects.toThrow(/name of 1 to 200/);
    expect((await folder(t.asha, 'x'.repeat(200))).name).toHaveLength(200);
  });

  it('allows 6 levels and refuses a 7th', async () => {
    let parent: string | null = null;
    for (let level = 1; level <= 6; level++) parent = (await folder(t.asha, `L${level}`, parent)).id;
    await expect(folder(t.asha, 'L7', parent)).rejects.toThrow(/6 levels/);
  });

  it('refuses a parent that is missing, gone, or in another workspace', async () => {
    await expect(folder(t.asha, 'X', crypto.randomUUID())).rejects.toThrow(/no longer exists/);
    const [other] = await t.db.as<{ id: string }>(t.ravi, "select public.create_workspace('Other QA') as id");
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [other!.id]);
    const foreign = await folder(t.ravi, 'Elsewhere', null, other!.id);
    await expect(folder(t.asha, 'X', foreign.id)).rejects.toThrow(/no longer exists/);
    const gone = await folder(t.asha, 'Gone');
    await call(t.asha, 'api_delete_folder', t.ws, gone.id);
    await expect(folder(t.asha, 'X', gone.id)).rejects.toThrow(/no longer exists/);
  });

  it('stops at 500 collections and folders', async () => {
    await t.db.pg.query(
      `insert into private.api_collections (workspace_id, name) select $1, 'F' || g from generate_series(1, 500) g`, [t.ws]);
    await expect(folder(t.asha, 'One more')).rejects.toThrow(/500/);
  });

  it('renames, and refuses a missing folder or a blank name', async () => {
    const shop = await folder(t.asha, 'Shop');
    await call(t.kiran, 'api_rename_folder', t.ws, shop.id, ' Store ');
    expect((await tree(t.asha)).folders[0]?.name).toBe('Store');
    await expect(call(t.asha, 'api_rename_folder', t.ws, crypto.randomUUID(), 'X')).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_rename_folder', t.ws, shop.id, '')).rejects.toThrow(/name of 1 to 200/);
  });

  it('removes a folder with the folders inside it, and says how many requests went', async () => {
    const shop = await folder(t.asha, 'Shop');
    const orders = await folder(t.asha, 'Orders', shop.id);
    const keep = await folder(t.asha, 'Keep');
    await t.db.pg.query(
      `insert into private.api_requests (workspace_id, collection_id, name)
       select $1, c, 'R' from unnest($2::uuid[]) c`, [t.ws, [shop.id, orders.id, keep.id]]);
    expect(await call(t.meera, 'api_delete_folder', t.ws, shop.id)).toBe(2);
    expect((await tree(t.asha)).folders.map((f) => f.name)).toEqual(['Keep']);
    await expect(call(t.asha, 'api_delete_folder', t.ws, shop.id)).rejects.toThrow(/no longer exists/);
    const rows = (await t.db.pg.query('select count(*)::int as n from private.api_requests where deleted_at is null')).rows;
    expect(rows).toEqual([{ n: 1 }]);
  });

  it('records who changed what in the activity log, with the new kind', async () => {
    const shop = await folder(t.asha, 'Shop');
    await call(t.asha, 'api_rename_folder', t.ws, shop.id, 'Store');
    await call(t.asha, 'api_delete_folder', t.ws, shop.id);
    const entries = await t.db.as(t.ravi, `
      select actor_id, message, detail->>'event' as event
      from public.activity_log
      where kind = 'workbench' and detail->>'event' like 'workbench.collection.%'
      order by id
    `);
    expect(entries).toEqual([
      { actor_id: t.asha.id, message: 'Created the API collection "Shop"', event: 'workbench.collection.created' },
      { actor_id: t.asha.id, message: 'Renamed the API folder "Shop" to "Store"', event: 'workbench.collection.updated' },
      { actor_id: t.asha.id, message: 'Deleted the API folder "Store" and 0 requests', event: 'workbench.collection.deleted' },
    ]);
  });
});

describe('saved requests: revisions are immutable', () => {
  async function seed() {
    const shop = await folder(t.asha, 'Shop');
    const { rows } = await t.db.pg.query<{ id: string }>(
      `insert into private.api_requests (workspace_id, collection_id, name) values ($1, $2, 'R') returning id`, [t.ws, shop.id]);
    await t.db.pg.query(
      `insert into private.api_request_revisions (workspace_id, request_id, revision, content, content_hash, bytes, created_by)
       values ($1, $2, 1, '{"format":1}', 'h', 12, $3)`, [t.ws, rows[0]!.id, t.asha.id]);
    return rows[0]!.id;
  }

  it('refuses any change, even from the database owner', async () => {
    await seed();
    await expect(t.db.pg.query(`update private.api_request_revisions set content = '{"format":2}'`)).rejects.toThrow(/cannot be changed/);
    await expect(t.db.pg.query(`update private.api_request_revisions set revision = 2`)).rejects.toThrow(/cannot be changed/);
    await expect(t.db.pg.query(`update private.api_request_revisions set created_by = $1`, [t.kiran.id])).rejects.toThrow(/cannot be changed/);
  });

  it('keeps the revision, with no author, when its author deletes their account', async () => {
    await seed();
    await t.db.as(t.asha, 'select public.delete_my_account()');
    const rows = (await t.db.pg.query('select created_by, content_hash from private.api_request_revisions')).rows;
    expect(rows).toEqual([{ created_by: null, content_hash: 'h' }]);
  });
});
