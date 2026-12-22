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
  name: string;
  runner: string;
  allowedHosts: string[];
  kind: string;
  disposable: boolean;
  revision: number;
  headRevision: number;
  createdByName: string | null;
  values: Array<{ key: string; value: string | { secret: string }; enabled: boolean }>;
}

const saveEnv = (
  user: TestUser | null,
  over: {
    id?: string | null;
    name?: string;
    runner?: string;
    allowedHosts?: string[];
    kind?: string;
    disposable?: boolean;
    values?: unknown[];
    expected?: number | null;
  } = {},
) => call<{ status: 'saved' | 'unchanged' | 'conflict'; environment?: EnvOpened; head?: EnvOpened }>(
  user,
  'api_environment_save',
  t.ws,
  over.id ?? null,
  over.name ?? 'Staging',
  over.runner ?? 'browser',
  over.allowedHosts ?? [],
  over.kind ?? 'staging',
  over.disposable ?? false,
  JSON.stringify(over.values ?? [{ key: 'baseUrl', value: 'https://api.staging.test', enabled: true }]),
  over.expected ?? null,
);

describe('shared API environments & allowed hosts (WB-ENV-01, WB-ADM-01)', () => {
  it('blocks direct table reads and enforces workspace gate', async () => {
    await expect(t.db.as(t.asha, 'select * from private.api_environments')).rejects.toThrow();
    await expect(t.db.as(null, 'select public.api_environment_list($1)', [t.ws])).rejects.toThrow();
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(call(t.ravi, 'api_environment_list', t.ws)).rejects.toThrow(/disabled/i);
  });

  it('lets testers edit values, but restricts runner and allowed_hosts changes and deleting host-restricted envs to admin/owner', async () => {
    // Tester can create a default browser environment with no host restriction.
    const testerCreated = await saveEnv(t.asha, { name: 'Dev' });
    expect(testerCreated.status).toBe('saved');
    const devId = testerCreated.environment!.id;

    // Tester CANNOT set allowedHosts or non-browser runner on create or update.
    await expect(saveEnv(t.asha, { name: 'Locked', allowedHosts: ['api.staging.test'] })).rejects.toThrow(/role/i);
    await expect(saveEnv(t.asha, { name: 'Comp', runner: 'companion' })).rejects.toThrow(/role/i);
    await expect(saveEnv(t.asha, { id: devId, name: 'Dev', allowedHosts: ['api.dev.test'], expected: 1 })).rejects.toThrow(/role/i);

    // Admin sets allowed hosts and runner.
    const adminUpdated = await saveEnv(t.ravi, {
      id: devId, name: 'Dev', runner: 'companion', allowedHosts: ['api.dev.test', '*.dev.test'], expected: 1,
    });
    expect(adminUpdated.status).toBe('saved');
    expect(adminUpdated.environment!.allowedHosts).toEqual(['api.dev.test', '*.dev.test']);

    // Tester can still edit values while keeping runner/allowedHosts unchanged, but cannot delete it.
    const testerValueEdit = await saveEnv(t.asha, {
      id: devId, name: 'Dev', runner: 'companion', allowedHosts: ['api.dev.test', '*.dev.test'],
      values: [{ key: 'baseUrl', value: 'https://v2.dev.test', enabled: true }],
      expected: 2,
    });
    expect(testerValueEdit.status).toBe('saved');
    await expect(call(t.asha, 'api_environment_delete', t.ws, devId)).rejects.toThrow(/role/i);

    // Admin can delete it.
    await call(t.ravi, 'api_environment_delete', t.ws, devId);
    expect(await call<unknown[]>(t.asha, 'api_environment_list', t.ws)).toEqual([]);
  });

  it('refuses credential-named plain values, accepts {secret} slots, and validates allowed host patterns', async () => {
    await expect(saveEnv(t.ravi, {
      values: [{ key: 'token', value: 'leaked-value', enabled: true }],
    })).rejects.toThrow(/credential/i);
    await expect(saveEnv(t.ravi, { allowedHosts: ['*'] })).rejects.toThrow(/Invalid allowed host/i);
    await expect(saveEnv(t.ravi, { allowedHosts: ['https://api.test'] })).rejects.toThrow(/Invalid allowed host/i);
    await expect(saveEnv(t.ravi, { allowedHosts: ['api.test/v1'] })).rejects.toThrow(/Invalid allowed host/i);

    const ok = await saveEnv(t.ravi, {
      allowedHosts: ['api.staging.test', '*.internal.test', 'localhost:3000'],
      values: [
        { key: 'baseUrl', value: 'https://api.staging.test', enabled: true },
        { key: 'token', value: { secret: 'staging_token' }, enabled: true },
      ],
    });
    expect(ok.status).toBe('saved');
  });

  it('returns conflict on stale expectedRevision, keeps revisions immutable, and logs IDs only', async () => {
    const first = await saveEnv(t.ravi, {
      values: [{ key: 'baseUrl', value: 'https://env-canary.example.test', enabled: true }],
    });
    const envId = first.environment!.id;

    const unchanged = await saveEnv(t.ravi, {
      id: envId, values: [{ key: 'baseUrl', value: 'https://env-canary.example.test', enabled: true }], expected: 1,
    });
    expect(unchanged.status).toBe('unchanged');

    await saveEnv(t.ravi, { id: envId, values: [{ key: 'baseUrl', value: 'https://v2.example.test', enabled: true }], expected: 1 });
    const conflict = await saveEnv(t.asha, { id: envId, values: [{ key: 'baseUrl', value: 'https://mine.example.test', enabled: true }], expected: 1 });
    expect(conflict.status).toBe('conflict');
    expect(conflict.head!.headRevision).toBe(2);

    await expect(t.db.pg.query("update private.api_environment_revisions set content_hash = 'tampered'")).rejects.toThrow(/cannot be changed/i);

    const logs = (await t.db.as<{ message: string; detail: Record<string, unknown> }>(
      t.ravi,
      "select message, detail from public.activity_log where kind = 'workbench' and detail->>'event' like 'workbench.environment.%' order by id",
    ));
    expect(logs.map((l) => l.detail.event)).toEqual(['workbench.environment.created', 'workbench.environment.updated']);
    expect(JSON.stringify(logs)).not.toContain('env-canary.example.test');
  });
});
