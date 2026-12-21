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

// WB-EXE-05
const cc = {
  grant: 'client_credentials', tokenUrl: 'https://auth.test/oauth/token', authUrl: '', clientId: '{{client_id}}',
  clientSecret: { secret: 'client_secret' }, scopes: 'read write', audience: '', clientAuth: 'basic',
};
const code = {
  grant: 'authorization_code', tokenUrl: 'https://auth.test/oauth/token', authUrl: 'https://auth.test/oauth/authorize',
  clientId: 'workbench', clientSecret: null, scopes: '', audience: 'https://api.test', clientAuth: 'body',
};
const oauth = (values: Record<string, unknown>) => ({ type: 'oauth2', values });

describe('saved requests: OAuth 2.0 settings', () => {
  it('saves both grants for every role and reads them back unchanged', async () => {
    const cases: [TestUser, unknown][] = [
      [t.asha, oauth(cc)],
      [t.kiran, oauth(code)],
      [t.meera, oauth({ ...code, clientSecret: { secret: 'client_secret' }, scopes: 'openid profile offline_access' })],
      [t.ravi, oauth({ ...cc, clientAuth: 'body', audience: 'https://api.test' })],
    ];
    for (const [user, auth] of cases) {
      const saved = await create(user, `R ${JSON.stringify(auth).length}`, withAuth(auth));
      expect((saved.content.definition as { auth: unknown }).auth).toEqual(auth);
    }
  });

  it('still accepts every older authentication shape', async () => {
    for (const auth of [
      { type: 'none' },
      { type: 'bearer', values: { token: { secret: 'token' } } },
      { type: 'basic', values: { username: 'a', password: { secret: 'password' } } },
    ]) await create(t.asha, `Old ${auth.type}`, withAuth(auth));
  });

  it('refuses a client secret that is not a name, or a missing one for client credentials', async () => {
    await refused(oauth({ ...cc, clientSecret: 'sk_live_123' }));
    await refused(oauth({ ...cc, clientSecret: { secret: 'Sk_Live_123' } }));
    await refused(oauth({ ...cc, clientSecret: { secret: 'x'.repeat(41) } }));
    await refused(oauth({ ...cc, clientSecret: { secret: 'client_secret', value: 'abc' } }));
    await refused(oauth({ ...cc, clientSecret: null }));
    await refused(oauth({ ...code, clientSecret: 'abc' }));
  });

  it('refuses an empty authorization URL for authorization code', async () => {
    await refused(oauth({ ...code, authUrl: '' }));
    await refused(oauth({ ...code, authUrl: '   ' }));
  });

  it('refuses missing keys, extra keys and a token field', async () => {
    const { audience: _audience, ...withoutAudience } = cc;
    await refused(oauth(withoutAudience));
    await refused(oauth({ ...cc, accessToken: 'eyJ' }));
    await refused(oauth({ ...cc, refreshToken: 'abc' }));
    await refused({ type: 'oauth2' });
    await refused({ ...oauth(cc), extra: 1 });
  });

  it('refuses unknown grants and client authentication', async () => {
    await refused(oauth({ ...cc, grant: 'password' }));
    await refused(oauth({ ...cc, grant: 'implicit' }));
    await refused(oauth({ ...cc, grant: null }));
    await refused(oauth({ ...cc, clientAuth: 'jwt' }));
  });

  it('refuses a credential in the token or authorization URL', async () => {
    for (const tokenUrl of [
      'https://auth.test/token?client_secret=abc', 'https://auth.test/token?a=1&PASSWORD=abc',
      'https://auth.test/token?access_token=abc', 'https://auth.test/token?refresh_token=abc',
    ]) await refused(oauth({ ...cc, tokenUrl }));
    await refused(oauth({ ...code, authUrl: 'https://auth.test/authorize?client_secret=abc' }));
    await create(t.asha, 'Plain query', withAuth(oauth({ ...cc, tokenUrl: 'https://auth.test/token?tenant=acme' })));
  });

  it('checks lengths and scope characters', async () => {
    await refused(oauth({ ...cc, tokenUrl: '' }));
    await refused(oauth({ ...cc, tokenUrl: 'https://a.test/' + 'x'.repeat(2048) }));
    await refused(oauth({ ...cc, clientId: '  ' }));
    await refused(oauth({ ...cc, clientId: 'x'.repeat(257) }));
    await refused(oauth({ ...cc, audience: 'x'.repeat(257) }));
    await refused(oauth({ ...cc, scopes: 'x'.repeat(1025) }));
    await refused(oauth({ ...cc, scopes: 'a  b' }));
    await refused(oauth({ ...cc, scopes: ' a' }));
    await refused(oauth({ ...cc, scopes: 'a"b' }));
    await refused(oauth({ ...cc, scopes: 'a\\b' }));
    await refused(oauth({ ...cc, scopes: 'caf\u00e9' }));
    await create(t.asha, 'Longest', withAuth(oauth({ ...cc, clientId: 'x'.repeat(256), audience: 'y'.repeat(256), scopes: 'a '.repeat(10).trim() })));
  });

  it('refuses values of the wrong type', async () => {
    await refused(oauth({ ...cc, tokenUrl: 1 }));
    await refused(oauth({ ...cc, scopes: ['read'] }));
    await refused(oauth({ ...cc, clientId: null }));
    await refused({ type: 'oauth2', values: 'abc' });
    await refused({ type: 'oauth2', values: [] });
  });

  it('applies the same rule to a later save, which makes a new revision', async () => {
    const request = await create(t.asha, 'Items', withAuth({ type: 'none' }));
    const saved = await call<{ status: string; request: Opened }>(t.asha, 'api_save_request', t.ws, request.id, JSON.stringify(withAuth(oauth(cc))), 1);
    expect(saved).toMatchObject({ status: 'saved', request: { revision: 2 } });
    await expect(call(t.asha, 'api_save_request', t.ws, request.id, JSON.stringify(withAuth(oauth({ ...cc, clientSecret: 'abc' }))), 2))
      .rejects.toThrow(/Authentication can only name a secret/);
  });

  it('does not write OAuth settings or the secret name into the activity log', async () => {
    await create(t.asha, 'Items', withAuth(oauth(cc)));
    const log = await t.db.pg.query('select * from public.activity_log');
    expect(JSON.stringify(log.rows)).toContain('Items');
    for (const text of ['client_secret', 'auth.test', 'oauth']) expect(JSON.stringify(log.rows)).not.toContain(text);
  });
});
