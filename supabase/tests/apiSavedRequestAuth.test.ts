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

const create = (user: TestUser, name: string, c: unknown) => call<Opened>(user, 'api_create_request', t.ws, shop, name, JSON.stringify(c));
const withAuth = (auth: unknown) => content('https://api.test/items', { auth });
const refused = (auth: unknown) => expect(create(t.asha, 'X', withAuth(auth))).rejects.toThrow(/Authentication can only name a secret/);

describe('saved requests: authentication names a secret', () => {
  it('saves each type with secret references, for every role, and reads them back unchanged', async () => {
    const cases: [TestUser, unknown][] = [
      [t.asha, { type: 'none' }],
      [t.asha, { type: 'bearer', values: { token: { secret: 'token' } } }],
      [t.kiran, { type: 'api_key', values: { location: 'header', name: 'X-Api-Key', value: { secret: 'api_key' } } }],
      [t.meera, { type: 'api_key', values: { location: 'query', name: 'key', value: { secret: 'key2' } } }],
      [t.ravi, { type: 'basic', values: { username: '{{user}}', password: { secret: 'password' } } }],
    ];
    for (const [user, auth] of cases) {
      const saved = await create(user, `R ${JSON.stringify(auth).length}`, withAuth(auth));
      expect((saved.content.definition as { auth: unknown }).auth).toEqual(auth);
    }
  });

  it('refuses a value where a secret reference belongs', async () => {
    await refused({ type: 'bearer', values: { token: 'eyJhbGciOiJIUzI1NiJ9' } });
    await refused({ type: 'bearer', values: { token: { secret: 'token', value: 'eyJ' } } });
    await refused({ type: 'bearer', values: { token: { value: 'eyJ' } } });
    await refused({ type: 'basic', values: { username: 'a', password: 'hunter2' } });
    await refused({ type: 'api_key', values: { location: 'header', name: 'X-Key', value: 'sk_live_123' } });
  });

  it('refuses a token pasted as the name', async () => {
    for (const secret of ['Token', 'eyJhbGciOiJIUzI1NiJ9.e30', 'api-key', '1abc', '', 'x'.repeat(41), 'has space']) {
      await refused({ type: 'bearer', values: { token: { secret } } });
    }
    await create(t.asha, 'Longest', withAuth({ type: 'bearer', values: { token: { secret: 'a' + 'b'.repeat(39) } } }));
  });

  it('refuses extra keys, missing parts, bad locations and unknown types', async () => {
    await refused({ type: 'none', values: {} });
    await refused({ type: 'bearer' });
    await refused({ type: 'bearer', values: {} });
    await refused({ type: 'bearer', values: { token: { secret: 'token' }, extra: 1 } });
    await refused({ type: 'bearer', values: { token: { secret: 'token' } }, extra: 1 });
    await refused({ type: 'basic', values: { password: { secret: 'p' } } });
    await refused({ type: 'basic', values: { username: 1, password: { secret: 'p' } } });
    await refused({ type: 'basic', values: { username: 'x'.repeat(257), password: { secret: 'p' } } });
    await refused({ type: 'api_key', values: { location: 'cookie', name: 'k', value: { secret: 'k' } } });
    await refused({ type: 'api_key', values: { location: 'header', name: '  ', value: { secret: 'k' } } });
    await refused({ type: 'api_key', values: { location: 'header', name: 'x'.repeat(257), value: { secret: 'k' } } });
    await refused({ type: 'oauth2', values: {} });
    await refused('bearer');
    await refused(null);
    await expect(create(t.asha, 'X', { ...withAuth(null), definition: { ...(withAuth(null).definition), auth: undefined } })).rejects.toThrow();
  });

  it('applies the same rule to a later save, which makes a new revision', async () => {
    const request = await create(t.asha, 'Items', withAuth({ type: 'none' }));
    const auth = { type: 'bearer', values: { token: { secret: 'token' } } };
    const saved = await call<{ status: string; request: Opened }>(t.asha, 'api_save_request', t.ws, request.id, JSON.stringify(withAuth(auth)), 1);
    expect(saved).toMatchObject({ status: 'saved', request: { revision: 2 } });
    await expect(call(t.asha, 'api_save_request', t.ws, request.id, JSON.stringify(withAuth({ type: 'bearer', values: { token: 'eyJ' } })), 2))
      .rejects.toThrow(/Authentication can only name a secret/);
  });

  it('does not write the secret name into the activity log, only the request name', async () => {
    await create(t.asha, 'Items', withAuth({ type: 'bearer', values: { token: { secret: 'token' } } }));
    const log = await t.db.pg.query('select * from public.activity_log');
    expect(JSON.stringify(log.rows)).toContain('Items');
    expect(JSON.stringify(log.rows)).not.toContain('secret');
  });
});
