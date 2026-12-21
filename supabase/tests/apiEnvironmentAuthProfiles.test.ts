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

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

interface EnvOpened {
  id: string;
  headRevision: number;
  authProfiles: Record<string, unknown>;
}

const saveEnv = (
  user: TestUser | null,
  over: {
    id?: string | null;
    name?: string;
    expected?: number | null;
    authProfiles?: Record<string, unknown>;
  } = {},
) => call<{ status: 'saved' | 'unchanged' | 'conflict'; environment?: EnvOpened; head?: EnvOpened }>(
  user,
  'api_environment_save',
  t.ws,
  over.id ?? null,
  over.name ?? 'Staging',
  'browser',
  [],
  'staging',
  false,
  JSON.stringify([{ key: 'baseUrl', value: 'https://api.staging.test', enabled: true }]),
  over.expected ?? null,
  JSON.stringify(over.authProfiles ?? {}),
);

describe('environment auth profiles & saved profile auth (WB-EXT-01)', () => {
  it('saves valid authProfiles with secret slots only and restricts changes to admin/owner', async () => {
    // Tester cannot create an environment with auth profiles (secret_ref.write).
    await expect(saveEnv(t.asha, {
      authProfiles: { admin: { type: 'bearer', values: { token: { secret: 'admin_token' } } } },
    })).rejects.toThrow(/role/i);

    const saved = await saveEnv(t.ravi, {
      authProfiles: {
        admin: { type: 'bearer', values: { token: { secret: 'admin_token' } } },
        user: { type: 'api_key', values: { location: 'header', name: 'X-Api-Key', value: { secret: 'user_key' } } },
      },
    });
    expect(saved.status).toBe('saved');
    expect(saved.environment!.authProfiles).toEqual({
      admin: { type: 'bearer', values: { token: { secret: 'admin_token' } } },
      user: { type: 'api_key', values: { location: 'header', name: 'X-Api-Key', value: { secret: 'user_key' } } },
    });

    // Tester can keep existing authProfiles unchanged while saving, but cannot alter them.
    const unchanged = await saveEnv(t.asha, {
      id: saved.environment!.id,
      expected: 1,
      authProfiles: saved.environment!.authProfiles,
    });
    expect(unchanged.status).toBe('unchanged');

    await expect(saveEnv(t.asha, {
      id: saved.environment!.id,
      expected: 1,
      authProfiles: { admin: { type: 'none' } },
    })).rejects.toThrow(/role/i);
  });

  it('refuses credential values, nested profile cycles, bad names, and oversized/too-many profiles', async () => {
    await expect(saveEnv(t.ravi, {
      authProfiles: { admin: { type: 'bearer', values: { token: 'leaked-secret-value' } } },
    })).rejects.toThrow(/only name secrets/i);

    await expect(saveEnv(t.ravi, {
      authProfiles: { admin: { type: 'profile', values: { name: 'user' } } },
    })).rejects.toThrow(/cannot reference another profile/i);

    await expect(saveEnv(t.ravi, {
      authProfiles: { 'BadName!': { type: 'none' } },
    })).rejects.toThrow(/Invalid auth profile name/i);

    const tooMany = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`p${i}`, { type: 'none' }]));
    await expect(saveEnv(t.ravi, { authProfiles: tooMany })).rejects.toThrow(/up to 20 auth profiles/i);

    const oversized = {
      big: { type: 'api_key', values: { location: 'header', name: 'X'.repeat(33 * 1024), value: { secret: 'k' } } },
    };
    await expect(saveEnv(t.ravi, { authProfiles: oversized })).rejects.toThrow(/only name secrets|too large/i);
    // Construct valid profiles each under 256-char name limit that total > 32 KiB? 20 profiles * 2048-char oauth2 URL exceeds 32 KiB!
    const largeOAuth = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [
      `p${i}`,
      {
        type: 'oauth2',
        values: {
          grant: 'authorization_code',
          tokenUrl: `https://auth.test/${'a'.repeat(1800)}`,
          authUrl: `https://login.test/${'b'.repeat(1800)}`,
          clientId: 'client',
          clientSecret: null,
          scopes: 'read',
          audience: '',
          clientAuth: 'basic',
        },
      },
    ]));
    await expect(saveEnv(t.ravi, { authProfiles: largeOAuth })).rejects.toThrow(/too large/i);
  });

  it('preserves profiles when an older client saves without the profile argument', async () => {
    const authProfiles = { staging: { type: 'bearer', values: { token: { secret: 'staging_token' } } } };
    const saved = await saveEnv(t.ravi, { authProfiles });
    const id = saved.environment!.id;

    const updated = await call<{ status: string; environment: EnvOpened }>(
      t.asha, 'api_environment_save', t.ws, id, 'Staging renamed', 'browser', [], 'staging', false,
      JSON.stringify([{ key: 'baseUrl', value: 'https://api.staging.test', enabled: true }]), 1,
    );
    expect(updated).toMatchObject({ status: 'saved', environment: { headRevision: 2, authProfiles } });

    await expect(saveEnv(t.asha, { id, expected: 2, authProfiles: {} })).rejects.toThrow(/role/i);
    const cleared = await saveEnv(t.ravi, { id, expected: 2, authProfiles: {} });
    expect(cleared).toMatchObject({ status: 'saved', environment: { headRevision: 3, authProfiles: {} } });
  });

  it('rejects profile text that the Console cannot read before creating a revision', async () => {
    const saved = await saveEnv(t.ravi);
    const id = saved.environment!.id;
    const name = '\t\u00a0';
    const values = { location: 'header', name, value: { secret: 'api_key' } };
    await expect(saveEnv(t.ravi, { id, expected: 1, authProfiles: {
      staging: { type: 'api_key', values },
    } })).rejects.toThrow(/invalid auth profile fields/i);
    await expect(saveEnv(t.ravi, { id, expected: 1, authProfiles: {
      staging: { type: 'basic', values: { username: '😀'.repeat(129), password: { secret: 'password' } } },
    } })).rejects.toThrow(/invalid auth profile fields/i);
    expect(await call(t.ravi, 'api_environment_get', t.ws, id)).toMatchObject({ headRevision: 1, authProfiles: {} });
  });

  it('keeps an unchanged pre-profile environment at its original revision', async () => {
    const legacyContent = {
      name: 'Staging', runner: 'browser', allowedHosts: [], kind: 'staging', disposable: false,
      values: [{ key: 'baseUrl', value: 'https://api.staging.test', enabled: true }],
    };
    const { rows: [legacy] } = await t.db.pg.query<{ environment_id: string; content_hash: string }>(`
      with env as (
        insert into private.api_environments (workspace_id, name, runner, kind, disposable, head_revision)
        values ($1, 'Staging', 'browser', 'staging', false, 1)
        returning id
      )
      insert into private.api_environment_revisions (workspace_id, environment_id, revision, values, content_hash, created_by)
      select $1, env.id, 1, $2::jsonb -> 'values', private.api_content_hash($2::jsonb), $3 from env
      returning environment_id, content_hash
    `, [t.ws, JSON.stringify(legacyContent), t.ravi.id]);

    expect(await saveEnv(t.asha, { id: legacy!.environment_id, expected: 1 })).toMatchObject({
      status: 'unchanged', environment: { headRevision: 1, authProfiles: {}, contentHash: legacy!.content_hash },
    });
  });

  it('requires profile management permission to delete an environment with saved auth profiles', async () => {
    const authProfiles = { staging: { type: 'bearer', values: { token: { secret: 'staging_token' } } } };
    const saved = await saveEnv(t.ravi, { authProfiles });
    const id = saved.environment!.id;

    await expect(call(t.asha, 'api_environment_delete', t.ws, id)).rejects.toThrow(/role/i);
    expect(await call(t.asha, 'api_environment_get', t.ws, id)).toMatchObject({ id, authProfiles });

    await call(t.meera, 'api_environment_delete', t.ws, id);
    await expect(call(t.asha, 'api_environment_get', t.ws, id)).rejects.toThrow(/no longer exists/i);
  });

  it('allows a tester to delete an environment after an admin clears its current auth profiles', async () => {
    const saved = await saveEnv(t.ravi, { authProfiles: { staging: { type: 'none' } } });
    const id = saved.environment!.id;
    await saveEnv(t.meera, { id, expected: 1, authProfiles: {} });

    await call(t.asha, 'api_environment_delete', t.ws, id);
    await expect(call(t.asha, 'api_environment_get', t.ws, id)).rejects.toThrow(/no longer exists/i);
  });

  it('does not echo a credential-shaped value put in a misshapen profile name', async () => {
    const canary = 'synthetic.invalid.profile.key';
    try {
      await saveEnv(t.ravi, { authProfiles: { [canary]: { type: 'none' } } });
      expect.unreachable('An invalid profile name must be rejected');
    } catch (error) {
      expect(String(error)).toMatch(/Invalid auth profile name/i);
      expect(String(error)).not.toContain(canary);
    }
  });

  it('allows saved requests to store { type: "profile", values: { name } } and refuses bad profile shapes', async () => {
    const folder = await call<{ id: string }>(t.ravi, 'api_create_folder', t.ws, null, 'Profiles');
    const baseContent = (auth: unknown) => JSON.stringify({
      format: 1,
      definition: {
        method: 'GET',
        url: 'https://api.staging.test/me',
        query: [],
        headers: [],
        auth,
        body: { kind: 'none' },
        settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 1000, headersMs: 2000, totalMs: 3000 } },
      },
      variables: [],
    });

    const created = await call<{ id: string; content: { definition: { auth: unknown } } }>(
      t.ravi, 'api_create_request', t.ws, folder.id, 'Profiled',
      baseContent({ type: 'profile', values: { name: 'admin' } }),
    );
    expect(created.content.definition.auth).toEqual({ type: 'profile', values: { name: 'admin' } });

    await expect(call(
      t.ravi, 'api_create_request', t.ws, folder.id, 'BadToken',
      baseContent({ type: 'profile', values: { name: 'eyJhbGciOiJIUzI1NiJ9' } }),
    )).rejects.toThrow(/Authentication/i);

    await expect(call(
      t.ravi, 'api_create_request', t.ws, folder.id, 'ExtraKey',
      baseContent({ type: 'profile', values: { name: 'admin', token: 'secret' } }),
    )).rejects.toThrow(/Authentication/i);
  });
});
