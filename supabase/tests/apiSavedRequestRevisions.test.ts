// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
let shop: string;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
  shop = (await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Shop')).id;
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

interface Opened {
  id: string; name: string; folderId: string; revision: number; headRevision: number; contentHash: string;
  createdByName: string | null; content: Content;
}
interface Content { format: 1; definition: Record<string, unknown>; variables: { key: string; value: string }[] }
type Saved = { status: 'saved' | 'unchanged'; request: Opened } | { status: 'conflict'; head: Opened };

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

const content = (url = 'https://api.test/items', over: Record<string, unknown> = {}): Content => ({
  format: 1,
  definition: {
    method: 'GET', url, query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
    ...over,
  },
  variables: [{ key: 'host', value: 'api.test' }],
});

const create = (user: TestUser, name = 'List items', c: unknown = content(), folder = shop) =>
  call<Opened>(user, 'api_create_request', t.ws, folder, name, JSON.stringify(c));
const save = (user: TestUser, id: string, c: unknown, expected: number) =>
  call<Saved>(user, 'api_save_request', t.ws, id, JSON.stringify(c), expected);
const open = (user: TestUser | null, id: string, revision: number | null = null) =>
  call<Opened>(user, 'api_open_request', t.ws, id, revision);
const tree = (user: TestUser) => call<{ requests: { id: string; name: string; method: string; revision: number }[] }>(user, 'api_saved_tree', t.ws);
const row = async (sql: string, args: unknown[] = []) => (await t.db.pg.query(sql, args)).rows;

describe('saved requests: access gate', () => {
  async function seeded() {
    const request = await create(t.asha);
    const calls: [string, (u: TestUser | null) => Promise<unknown>][] = [
      ['api_create_request', (u) => call(u, 'api_create_request', t.ws, shop, 'X', JSON.stringify(content()))],
      ['api_save_request', (u) => call(u, 'api_save_request', t.ws, request.id, JSON.stringify(content('https://x.test')), 1)],
      ['api_open_request', (u) => open(u, request.id)],
      ['api_request_revisions', (u) => call(u, 'api_request_revisions', t.ws, request.id)],
      ['api_rename_request', (u) => call(u, 'api_rename_request', t.ws, request.id, 'Y')],
      ['api_move_request', (u) => call(u, 'api_move_request', t.ws, request.id, shop)],
      ['api_duplicate_request', (u) => call(u, 'api_duplicate_request', t.ws, request.id, 'Y')],
      ['api_delete_request', (u) => call(u, 'api_delete_request', t.ws, request.id)],
    ];
    return calls;
  }

  it('refuses people who are not members, and anyone signed out', async () => {
    for (const [name, run] of await seeded()) {
      await expect(run(t.sam), name).rejects.toThrow(/not a member/);
      await expect(run(null), name).rejects.toThrow(/permission denied/);
    }
  });

  it('refuses while the Workbench is off', async () => {
    const calls = await seeded();
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    for (const [name, run] of calls) await expect(run(t.asha), name).rejects.toThrow(/Workbench is disabled/);
  });

  it('lets every role do everything', async () => {
    const request = await create(t.kiran, 'By reviewer');
    for (const user of [t.ravi, t.meera, t.kiran, t.asha]) {
      const head = await open(user, request.id);
      const saved = await save(user, request.id, content(`https://${user.email.split('@')[0]}.test`), head.headRevision);
      expect(saved.status).toBe('saved');
      await call(user, 'api_rename_request', t.ws, request.id, `Edited by ${user.email}`);
    }
    expect((await open(t.sam as TestUser, request.id).catch((e: Error) => e.message))).toMatch(/not a member/);
    const copy = await call<Opened>(t.kiran, 'api_duplicate_request', t.ws, request.id, 'Copy');
    await call(t.kiran, 'api_delete_request', t.ws, copy.id);
  });

  it('cannot be read directly', async () => {
    await expect(t.db.as(t.asha, 'select * from private.api_request_revisions')).rejects.toThrow(/permission denied/);
  });
});

describe('saved requests: creating and opening', () => {
  it('makes revision 1 with a hash and the author name', async () => {
    const request = await create(t.asha, '  List items ');
    expect(request).toMatchObject({ name: 'List items', folderId: shop, revision: 1, headRevision: 1, createdByName: 'Asha Rao' });
    expect(request.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(request.content.definition.url).toBe('https://api.test/items');
    expect(await open(t.kiran, request.id)).toEqual(request);
  });

  it('shows up in the tree with its method and revision', async () => {
    const request = await create(t.asha, 'Create', content('https://api.test/items', { method: 'POST' }));
    expect((await tree(t.meera)).requests).toEqual([{
      id: request.id, folderId: shop, name: 'Create', revision: 1, method: 'POST',
      updatedAt: expect.any(String), updatedByName: 'Asha Rao',
    }]);
  });

  it('refuses a missing folder, a blank name and a request in another workspace', async () => {
    await expect(create(t.asha, 'X', content(), crypto.randomUUID())).rejects.toThrow(/folder no longer exists/);
    await expect(create(t.asha, '  ')).rejects.toThrow(/name of 1 to 200/);
    const [other] = await t.db.as<{ id: string }>(t.ravi, "select public.create_workspace('Other QA') as id");
    await expect(open(t.ravi, crypto.randomUUID())).rejects.toThrow(/no longer exists/);
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [other!.id]);
    const elsewhere = await call<{ id: string }>(t.ravi, 'api_create_folder', other!.id, null, 'Elsewhere');
    await expect(create(t.asha, 'X', content(), elsewhere.id)).rejects.toThrow(/folder no longer exists/);
  });

  it('stops at 2000 requests', async () => {
    await t.db.pg.query(
      `insert into private.api_requests (workspace_id, collection_id, name) select $1, $2, 'R' || g from generate_series(1, 2000) g`,
      [t.ws, shop]);
    await expect(create(t.asha)).rejects.toThrow(/2000/);
  });
});

describe('saved requests: what may be saved', () => {
  const refused = (c: unknown, message: RegExp) => expect(create(t.asha, 'X', c)).rejects.toThrow(message);

  it('accepts text and form bodies', async () => {
    await create(t.asha, 'A', content('https://a.test', { body: { kind: 'raw', mime: 'text/plain', text: 'hi' } }));
    await create(t.asha, 'B', content('https://b.test', { body: { kind: 'urlencoded', fields: [] } }));
  });

  it('refuses file bytes and other unsupported shapes', async () => {
    await refused(content('https://a.test', { auth: { type: 'basic', values: {} } }), /Authentication can only name a secret/);
    await refused(content('https://a.test', { body: { kind: 'multipart', parts: [{ kind: 'file', key: 'f', fileRef: 'f', enabled: true, dataBase64: 'YWJj' }] } }), /multipart body or a binary body with file metadata only/);
    await refused(content('https://a.test', { body: { kind: 'binary', fileRef: 'f', bytes: '123' } }), /multipart body or a binary body with file metadata only/);
    await refused(content('https://a.test', { body: { kind: 'xml' } }), /multipart body or a binary body with file metadata only/);
    await refused(content('https://a.test', { id: 'x' }), /own id or revision/);
    await refused(content('https://a.test', { revision: 2 }), /own id or revision/);
    await refused({ ...content(), format: 2 }, /not a saved request/);
    await refused({ ...content(), variables: {} }, /not a saved request/);
    await refused('text', /not a saved request/);
  });

  it('allows 100 variables and refuses 101', async () => {
    const withVariables = (n: number) => ({ ...content(), variables: Array.from({ length: n }, (_, i) => ({ key: `v${i}`, value: '' })) });
    await create(t.asha, 'Many', withVariables(100));
    await refused(withVariables(101), /100 variables/);
  });

  it('refuses content over 288 KiB', async () => {
    const big = (n: number) => content('https://a.test', { body: { kind: 'raw', mime: 'text/plain', text: 'x'.repeat(n) } });
    await create(t.asha, 'Large', big(250 * 1024));
    await refused(big(300 * 1024), /too large/);
  });

  it('refuses a missing or invalid null content', async () => {
    await expect(call(t.asha, 'api_create_request', t.ws, shop, 'X', null)).rejects.toThrow(/not a saved request/);
  });
});

describe('saved requests: saving revisions', () => {
  it('adds revision 2, keeps revision 1 readable, and moves the head', async () => {
    const request = await create(t.asha);
    const saved = await save(t.kiran, request.id, content('https://api.test/v2'), 1);
    expect(saved).toMatchObject({ status: 'saved', request: { revision: 2, headRevision: 2, createdByName: 'Kiran Shah' } });
    expect((await open(t.asha, request.id)).content.definition.url).toBe('https://api.test/v2');
    expect((await open(t.asha, request.id, 1)).content.definition.url).toBe('https://api.test/items');
    expect((await tree(t.asha)).requests[0]).toMatchObject({ revision: 2 });
    await expect(open(t.asha, request.id, 3)).rejects.toThrow(/revision does not exist/);
  });

  it('makes no revision when the content is the same, whatever the key order', async () => {
    const request = await create(t.asha);
    const reordered = { variables: content().variables, definition: content().definition, format: 1 };
    const result = await save(t.asha, request.id, reordered, 1);
    expect(result).toMatchObject({ status: 'unchanged', request: { headRevision: 1 } });
    expect(await row('select count(*)::int as n from private.api_request_revisions')).toEqual([{ n: 1 }]);
    expect(await row("select count(*)::int as n from public.activity_log where kind = 'workbench' and message like 'Saved%'")).toEqual([{ n: 1 }]);
  });

  it('tells the second writer there is a conflict, with the head, and changes nothing', async () => {
    const request = await create(t.asha);
    await save(t.asha, request.id, content('https://api.test/asha'), 1);
    const lost = await save(t.kiran, request.id, content('https://api.test/kiran'), 1);
    expect(lost).toMatchObject({ status: 'conflict', head: { headRevision: 2, createdByName: 'Asha Rao' } });
    expect((lost as { head: Opened }).head.content.definition.url).toBe('https://api.test/asha');
    expect(await row('select count(*)::int as n from private.api_request_revisions')).toEqual([{ n: 2 }]);

    const retried = await save(t.kiran, request.id, content('https://api.test/kiran'), 2);
    expect(retried).toMatchObject({ status: 'saved', request: { headRevision: 3 } });
  });

  it('serialises two saves that start from the same revision', async () => {
    const request = await create(t.asha);
    const results = await Promise.all([
      save(t.asha, request.id, content('https://api.test/a'), 1),
      save(t.kiran, request.id, content('https://api.test/b'), 1),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['conflict', 'saved']);
    expect(await row('select head_revision from private.api_requests')).toEqual([{ head_revision: 2 }]);
  });

  it('needs a starting revision and refuses unsaveable content', async () => {
    const request = await create(t.asha);
    await expect(call(t.asha, 'api_save_request', t.ws, request.id, JSON.stringify(content('https://x.test')), null)).rejects.toThrow(/which revision/);
    await expect(save(t.asha, request.id, content('https://x.test', { auth: { type: 'basic', values: {} } }), 1)).rejects.toThrow(/Authentication can only name a secret/);
    await expect(save(t.asha, crypto.randomUUID(), content(), 1)).rejects.toThrow(/no longer exists/);
  });

  it('gives the same content the same hash on two requests', async () => {
    const a = await create(t.asha, 'A');
    const b = await create(t.asha, 'B');
    expect(a.contentHash).toBe(b.contentHash);
  });

  it('lists revisions newest first, without the content, in pages', async () => {
    const request = await create(t.asha);
    for (let n = 2; n <= 4; n++) await save(t.asha, request.id, content(`https://api.test/v${n}`), n - 1);
    const page = await call<{ revision: number; contentHash: string; content?: unknown }[]>(t.kiran, 'api_request_revisions', t.ws, request.id, null, 2);
    expect(page.map((r) => r.revision)).toEqual([4, 3]);
    expect(page[0]).toMatchObject({ createdByName: 'Asha Rao', bytes: expect.any(Number) });
    expect(page[0]).not.toHaveProperty('content');
    const older = await call<{ revision: number }[]>(t.kiran, 'api_request_revisions', t.ws, request.id, 3, 50);
    expect(older.map((r) => r.revision)).toEqual([2, 1]);
  });
});

describe('saved requests: rename, move, duplicate, delete', () => {
  it('renames and moves without making a revision', async () => {
    const request = await create(t.asha);
    const other = await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Admin');
    await call(t.kiran, 'api_rename_request', t.ws, request.id, ' Get items ');
    await call(t.kiran, 'api_move_request', t.ws, request.id, other.id);
    expect(await open(t.asha, request.id)).toMatchObject({ name: 'Get items', folderId: other.id, headRevision: 1 });
    await expect(call(t.asha, 'api_move_request', t.ws, request.id, crypto.randomUUID())).rejects.toThrow(/folder no longer exists/);
    await expect(call(t.asha, 'api_rename_request', t.ws, request.id, '')).rejects.toThrow(/name of 1 to 200/);
  });

  it('duplicates the head as revision 1 of a new request in the same folder', async () => {
    const request = await create(t.asha);
    await save(t.asha, request.id, content('https://api.test/v2'), 1);
    const copy = await call<Opened>(t.kiran, 'api_duplicate_request', t.ws, request.id, 'List items copy');
    expect(copy).toMatchObject({ name: 'List items copy', folderId: shop, revision: 1, headRevision: 1, createdByName: 'Kiran Shah' });
    expect(copy.content.definition.url).toBe('https://api.test/v2');
    expect(copy.id).not.toBe(request.id);
  });

  it('hides a deleted request but keeps every revision', async () => {
    const request = await create(t.asha);
    await save(t.asha, request.id, content('https://api.test/v2'), 1);
    await call(t.meera, 'api_delete_request', t.ws, request.id);
    expect((await tree(t.asha)).requests).toEqual([]);
    await expect(open(t.asha, request.id)).rejects.toThrow(/no longer exists/);
    await expect(save(t.asha, request.id, content('https://api.test/v3'), 2)).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_delete_request', t.ws, request.id)).rejects.toThrow(/no longer exists/);
    expect(await row('select count(*)::int as n from private.api_request_revisions')).toEqual([{ n: 2 }]);
  });

  it('removes the requests of a deleted folder from the tree', async () => {
    const request = await create(t.asha);
    expect(await call(t.asha, 'api_delete_folder', t.ws, shop)).toBe(1);
    expect((await tree(t.asha)).requests).toEqual([]);
    await expect(open(t.asha, request.id)).rejects.toThrow(/no longer exists/);
  });
});

describe('saved requests: audit and accounts', () => {
  it('logs each change once with the actor', async () => {
    const request = await create(t.asha, 'List');
    await save(t.kiran, request.id, content('https://api.test/v2'), 1);
    await call(t.kiran, 'api_rename_request', t.ws, request.id, 'List all');
    await call(t.meera, 'api_delete_request', t.ws, request.id);
    const entries = await t.db.as(t.ravi, "select actor_id, message from public.activity_log where kind = 'workbench' and message not like '%collection%' order by id");
    expect(entries).toEqual([
      { actor_id: t.asha.id, message: 'Saved the API request "List"' },
      { actor_id: t.kiran.id, message: 'Saved the API request "List" (revision 2)' },
      { actor_id: t.kiran.id, message: 'Renamed the API request "List" to "List all"' },
      { actor_id: t.meera.id, message: 'Deleted the API request "List all"' },
    ]);
  });

  it('keeps a person\'s revisions, under their name, after they delete their account', async () => {
    const request = await create(t.asha);
    await t.db.as(t.asha, 'select public.delete_my_account()');
    expect(await row('select created_by, created_by_name from private.api_request_revisions')).toEqual([{ created_by: null, created_by_name: 'Asha Rao' }]);
    expect(await open(t.kiran, request.id)).toMatchObject({ createdByName: 'Asha Rao' });
    expect(await row('select created_by from private.api_requests')).toEqual([{ created_by: null }]);
  });
});

describe('another workspace', () => {
  it('cannot be reached with its request or folder ids from this workspace', async () => {
    const [other] = await t.db.as<{ id: string }>(t.ravi, "select public.create_workspace('Other QA') as id");
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [other!.id]);
    const theirFolder = await call<{ id: string }>(t.ravi, 'api_create_folder', other!.id, null, 'Theirs');
    const theirs = await call<Opened>(t.ravi, 'api_create_request', other!.id, theirFolder.id, 'Theirs', content());
    const mine = await call<Opened>(t.asha, 'api_create_request', t.ws, shop, 'Mine', content());

    // Asha is a member of her workspace only; every call names her workspace and the other one's ids.
    await expect(call(t.asha, 'api_open_request', t.ws, theirs.id)).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_save_request', t.ws, theirs.id, content('https://api.test/x'), 1)).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_request_revisions', t.ws, theirs.id)).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_rename_request', t.ws, theirs.id, 'Mine now')).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_duplicate_request', t.ws, theirs.id, 'Copy')).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_delete_request', t.ws, theirs.id)).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_move_request', t.ws, theirs.id, shop)).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_move_request', t.ws, mine.id, theirFolder.id)).rejects.toThrow(/folder no longer exists/);
    await expect(call(t.asha, 'api_rename_folder', t.ws, theirFolder.id, 'Mine now')).rejects.toThrow(/no longer exists/);
    await expect(call(t.asha, 'api_delete_folder', t.ws, theirFolder.id)).rejects.toThrow(/no longer exists/);
    // Naming the other workspace itself is refused outright.
    await expect(call(t.asha, 'api_open_request', other!.id, theirs.id)).rejects.toThrow();

    const tree = await call<{ folders: { name: string }[]; requests: { name: string }[] }>(t.asha, 'api_saved_tree', t.ws);
    expect(tree.folders.map((f) => f.name)).toEqual(['Shop']);
    expect(tree.requests.map((r) => r.name)).toEqual(['Mine']);
    expect((await call<Opened>(t.ravi, 'api_open_request', other!.id, theirs.id)).name).toBe('Theirs');
  });
});

