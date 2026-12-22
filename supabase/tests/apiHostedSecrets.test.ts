// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WORKBENCH_ACTIONS, WORKBENCH_ROLES, roleAllows } from '../../packages/api-contracts/src/workbenchRoles';
import type { TestUser } from './db';
import { teamDb } from './team';

const CANARY = 'canary-s3cr3t-VALUE-9f2c1';

let t: Awaited<ReturnType<typeof teamDb>>;
let env: string;

/**
 * PGlite has no Supabase Vault, so the three private doors to it are replaced by a fake table. The migration's
 * own versions only run on Supabase (see the comment in the migration).
 */
const FAKE_VAULT = `
  create table private.fake_vault (id uuid primary key default gen_random_uuid(), name text, value text);
  create or replace function private.api_vault_put(p_name text, p_value text, p_existing uuid) returns uuid
  language plpgsql security definer set search_path = '' as $f$
  declare v_id uuid;
  begin
    if p_existing is null then
      insert into private.fake_vault (name, value) values (p_name, p_value) returning id into v_id;
    else
      update private.fake_vault set value = p_value where id = p_existing;
      v_id := p_existing;
    end if;
    return v_id;
  end $f$;
  create or replace function private.api_vault_get(p_id uuid) returns text
  language sql security definer set search_path = '' as $f$ select value from private.fake_vault where id = p_id $f$;
  create or replace function private.api_vault_remove(p_id uuid) returns void
  language sql security definer set search_path = '' as $f$ delete from private.fake_vault where id = p_id $f$;
`;

beforeEach(async () => {
  // Historical migration contract: these success paths precede the security release gate.
  // securityFoundation.test.ts exercises current API denial and upgrade of already queued jobs.
  t = await teamDb({ throughMigration: '20270109090000_api_artifacts_created_at.sql' });
  await t.db.pg.exec(FAKE_VAULT);
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
  const [row] = await t.db.as<{ out: { environment: { id: string } } }>(
    t.ravi,
    `select public.api_environment_save($1, null, 'Staging', 'cloud', '{}', 'staging', false, '[]', null) as out`,
    [t.ws],
  );
  env = row!.out.environment.id;
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

/** The service role: a Postgres role with its own grants, not a person. */
async function asService<T = unknown>(fn: string, ...args: unknown[]): Promise<T> {
  const { pg } = t.db;
  await pg.query('reset role');
  await pg.query('set role service_role');
  try {
    const params = args.map((_, i) => `$${i + 1}`).join(', ');
    return (await pg.query<{ out: T }>(`select public.${fn}(${params}) as out`, args)).rows[0]!.out;
  } finally {
    await pg.query('reset role');
  }
}

const setSecret = (user: TestUser | null, key = 'API_TOKEN', value = CANARY) => call(user, 'api_secret_set', t.ws, env, key, value);

describe('historical pre-security hosted secrets (WB-ENV-03)', () => {
  it('stores a value, lists only names and has_value, replaces and deletes', async () => {
    await setSecret(t.ravi);
    await setSecret(t.meera, 'OTHER', 'another');
    const listed = await call<Array<{ key: string; hasValue: boolean; updatedAt: string }>>(t.ravi, 'api_secret_list', t.ws, env);
    expect(listed.map((s) => s.key)).toEqual(['API_TOKEN', 'OTHER']);
    expect(listed.every((s) => s.hasValue === true && Object.keys(s).sort().join() === 'hasValue,key,updatedAt,updatedByName')).toBe(true);

    await setSecret(t.ravi, 'API_TOKEN', 'replaced-value');
    expect(await call<unknown[]>(t.ravi, 'api_secret_list', t.ws, env)).toHaveLength(2);
    const [vault] = await t.db.pg.query<{ n: number }>('select count(*)::int as n from private.fake_vault').then((r) => r.rows);
    expect(vault!.n).toBe(2);

    await call(t.ravi, 'api_secret_delete', t.ws, env, 'API_TOKEN');
    expect((await call<unknown[]>(t.ravi, 'api_secret_list', t.ws, env)).length).toBe(1);
    expect((await t.db.pg.query('select 1 from private.fake_vault')).rows).toHaveLength(1);
    await expect(call(t.ravi, 'api_secret_delete', t.ws, env, 'API_TOKEN')).rejects.toThrow(/no longer exists/);
  });

  it.each(WORKBENCH_ROLES)('role matrix: %s may set secrets only if the matrix says so', async (role) => {
    const user = { owner: t.ravi, admin: t.meera, reviewer: t.kiran, tester: t.asha }[role];
    const allowed = roleAllows(role, 'secret_ref.write');
    expect(WORKBENCH_ACTIONS).toContain('secret_ref.write');
    if (allowed) {
      await expect(setSecret(user)).resolves.toMatchObject({ hasValue: true });
      await expect(call(user, 'api_secret_list', t.ws, env)).resolves.toHaveLength(1);
    } else {
      await expect(setSecret(user)).rejects.toThrow(/cannot do that/);
      await expect(call(user, 'api_secret_list', t.ws, env)).rejects.toThrow(/cannot do that/);
      await expect(call(user, 'api_secret_delete', t.ws, env, 'x')).rejects.toThrow(/cannot do that/);
    }
  });

  it('rejects outsiders, signed-out callers, empty values and missing environments', async () => {
    await expect(setSecret(t.sam)).rejects.toThrow();
    await expect(setSecret(null)).rejects.toThrow();
    await expect(call(t.ravi, 'api_secret_set', t.ws, env, 'K', '')).rejects.toThrow(/Enter a value/);
    await expect(call(t.ravi, 'api_secret_set', t.ws, '00000000-0000-4000-8000-0000000000ff', 'K', 'v')).rejects.toThrow(/no longer exists/);
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(setSecret(t.ravi)).rejects.toThrow(/disabled/i);
  });

  it('never leaves the value in any table a person can read, in the activity log or in an error', async () => {
    await setSecret(t.ravi);
    const log = await t.db.as(t.ravi, 'select kind, message, detail from public.activity_log where workspace_id = $1', [t.ws]);
    expect(JSON.stringify(log)).not.toContain(CANARY);
    expect(JSON.stringify(log)).toContain('API_TOKEN');
    const outputs = [
      await call(t.ravi, 'api_secret_list', t.ws, env),
      await call(t.ravi, 'api_environment_list', t.ws),
      await call(t.ravi, 'api_environment_get', t.ws, env),
      await call(t.ravi, 'api_usage_list', t.ws),
    ];
    expect(JSON.stringify(outputs)).not.toContain(CANARY);
    // The tables behind it are closed to every role that signs in.
    for (const table of ['api_secret_refs', 'api_secret_resolutions', 'fake_vault']) {
      await expect(t.db.as(t.ravi, `select * from private.${table}`)).rejects.toThrow();
    }
    // A Vault failure does not echo the value either.
    await t.db.pg.exec(`create or replace function private.api_vault_put(p_name text, p_value text, p_existing uuid) returns uuid
      language plpgsql as $f$ begin raise exception 'vault exploded with %', p_value; end $f$`);
    const failure = await setSecret(t.ravi, 'NEW', CANARY).catch((e: Error) => e.message);
    expect(String(failure)).not.toContain(CANARY);
    expect(String(failure)).toMatch(/could not be stored/);
  });

  it('the service role resolves values, logs names and the run, and reports missing names', async () => {
    await setSecret(t.ravi);
    const run = '00000000-0000-4000-8000-0000000000aa';
    const out = await asService<{ values: Record<string, string>; missing: string[] }>(
      'api_secret_resolve', t.ws, env, run, ['API_TOKEN', 'NOPE'],
    );
    expect(out).toEqual({ values: { API_TOKEN: CANARY }, missing: ['NOPE'] });
    const rows = (await t.db.pg.query<Record<string, unknown>>('select * from private.api_secret_resolutions')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'API_TOKEN', run_id: run, workspace_id: t.ws });
    expect(JSON.stringify(rows)).not.toContain(CANARY);
  });

  it('nobody who signs in can call the resolver, usage increments, cleanup or proof recording', async () => {
    await setSecret(t.ravi);
    const run = '00000000-0000-4000-8000-0000000000aa';
    await expect(call(t.ravi, 'api_secret_resolve', t.ws, env, run, ['API_TOKEN'])).rejects.toThrow(/permission denied/);
    await expect(call(t.ravi, 'api_usage_add', t.ws, 1, 1, 1, null)).rejects.toThrow(/permission denied/);
    await expect(call(t.ravi, 'api_retention_cleanup', new Date().toISOString())).rejects.toThrow(/permission denied/);
    await expect(call(t.ravi, 'api_domain_proof_record', t.ws, 'api.example.com', true, 'dns')).rejects.toThrow(/permission denied/);
    await expect(call(null, 'api_secret_resolve', t.ws, env, run, ['API_TOKEN'])).rejects.toThrow(/permission denied/);
    await expect(call(t.ravi, 'api_vault_get', env)).rejects.toThrow();
  });

  it('scan: no function a person can run returns a secret value', async () => {
    const { rows } = await t.db.pg.query<{ name: string; def: string; returns: string }>(`
      select p.proname as name, pg_get_functiondef(p.oid) as def, pg_get_function_result(p.oid) as returns
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'api\\_%'
         and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`);
    expect(rows.length).toBeGreaterThan(10);
    const names = rows.map((r) => r.name);
    expect(names).not.toContain('api_secret_resolve');
    for (const r of rows) {
      // No path to Vault, to the decrypted view, or to the fake table, and no return named like a value.
      expect(r.def, r.name).not.toMatch(/api_vault_get|decrypted_secret|vault\./);
      expect(r.returns, r.name).not.toMatch(/value|secret/i);
    }
    // The service-only functions are exactly the ones people cannot run.
    const service = await t.db.pg.query<{ name: string }>(`
      select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'api\\_%' and not has_function_privilege('authenticated', p.oid, 'execute')
         and has_function_privilege('service_role', p.oid, 'execute') order by 1`);
    // Other plans add their own service-only functions (the run queue), so check that these five are among them.
    expect(service.rows.map((r) => r.name)).toEqual(expect.arrayContaining([
      'api_domain_proof_record', 'api_host_verified', 'api_retention_cleanup', 'api_secret_resolve', 'api_usage_add',
    ]));
  });

  it('the migration names Vault only inside the three private doors', () => {
    const sql = readFileSync(join(import.meta.dirname, '..', 'migrations', '20270102090000_api_hosted_secrets_usage.sql'), 'utf8');
    const outside = sql.split(/create or replace function private\.api_vault_\w+[\s\S]*?end \$\$;/).join('');
    expect(outside.replace(/--.*$/gm, '')).not.toMatch(/\bvault\.(secrets|decrypted_secrets|create_secret|update_secret)/);
  });
});

describe('usage (WB-ADM-03, NFR-COST-01)', () => {
  it('adds up per day with an on-conflict upsert and lists newest first for admins only', async () => {
    await asService('api_usage_add', t.ws, 2, 30, 0, '2027-01-01');
    await asService('api_usage_add', t.ws, 3, 45, 0, '2027-01-01');
    await asService('api_usage_add', t.ws, 1, 0, 0, null);
    const rows = (await t.db.pg.query<{ sends: string }>('select sends from private.api_usage order by sends desc')).rows;
    expect(rows.map((r) => Number(r.sends))).toEqual([5, 1]);
    const listed = await call<Array<{ day: string; sends: number; runSeconds: number }>>(t.meera, 'api_usage_list', t.ws, 366);
    expect(listed[0]!.day >= listed[1]!.day).toBe(true);
    expect(listed.find((r) => r.day === '2027-01-01')).toMatchObject({ sends: 5, runSeconds: 75 });
    await expect(call(t.kiran, 'api_usage_list', t.ws)).rejects.toThrow(/cannot do that/);
    await expect(call(t.asha, 'api_usage_list', t.ws)).rejects.toThrow(/cannot do that/);
    await expect(asService('api_usage_add', t.ws, -1, 0, 0, null)).rejects.toThrow(/only go up/);
  });

  it('counts stored bytes only when retention keeps bodies (retention 0 keeps stored_bytes at 0)', async () => {
    await asService('api_usage_add', t.ws, 1, 0, 500, '2027-01-02');
    expect((await t.db.pg.query<{ b: number }>('select stored_bytes as b from private.api_usage')).rows[0]!.b).toEqual(0);
    await call(t.ravi, 'api_retention_set', t.ws, 30);
    await asService('api_usage_add', t.ws, 0, 0, 500, '2027-01-02');
    expect((await t.db.pg.query<{ b: number }>('select stored_bytes as b from private.api_usage')).rows[0]!.b).toEqual(500);
  });
});

describe('retention (WB-ADM-02)', () => {
  it('defaults to 0, is 0 to 90, admin only, and writes an activity entry when it changes', async () => {
    expect(await call(t.ravi, 'api_retention_get', t.ws)).toBe(0);
    expect(await call(t.meera, 'api_retention_set', t.ws, 14)).toBe(14);
    await expect(call(t.ravi, 'api_retention_set', t.ws, 91)).rejects.toThrow(/0 to 90/);
    await expect(call(t.ravi, 'api_retention_set', t.ws, -1)).rejects.toThrow(/0 to 90/);
    await expect(call(t.kiran, 'api_retention_set', t.ws, 5)).rejects.toThrow(/cannot do that/);
    await expect(call(t.asha, 'api_retention_get', t.ws)).rejects.toThrow(/cannot do that/);
    await expect(t.db.pg.query('update public.workspace_settings set api_retention_days = 120')).rejects.toThrow();
    const log = await t.db.as<{ detail: { event?: string; days?: number } }>(
      t.ravi, "select detail from public.activity_log where workspace_id = $1 and detail->>'event' = 'workbench.settings.updated'", [t.ws]);
    expect(log.some((l) => l.detail.days === 14)).toBe(true);
  });

  it('cleanup deletes bodies older than each workspace setting, with a fake clock', async () => {
    await call(t.ravi, 'api_retention_set', t.ws, 7);
    const old = '2027-01-01T00:00:00Z';
    const fresh = '2027-01-09T00:00:00Z';
    await t.db.pg.query(`insert into private.api_artifacts (workspace_id, object_key, media_type, sha256, created_at, bytes)
      values ($1,'a','text/plain','x',$2,100),($1,'b','text/plain','x',$3,50)`, [t.ws, old, fresh]);
    expect(await asService('api_retention_cleanup', '2027-01-05T00:00:00Z')).toEqual({ deleted: 0, bytes: 0 });
    expect(await asService('api_retention_cleanup', '2027-01-10T00:00:00Z')).toEqual({ deleted: 1, bytes: 100 });
    expect((await t.db.pg.query('select 1 from private.api_artifacts')).rows).toHaveLength(1);
    // Retention 0 means nothing is kept: everything left is removed.
    await call(t.ravi, 'api_retention_set', t.ws, 0);
    expect(await asService('api_retention_cleanup', '2027-01-10T00:00:00Z')).toEqual({ deleted: 1, bytes: 50 });
  });

  it('cleanup does nothing when no artifact is kept', async () => {
    expect(await asService('api_retention_cleanup', '2027-01-10T00:00:00Z')).toEqual({ deleted: 0, bytes: 0 });
  });
});

describe('proof of domain control (WB-ADM-04)', () => {
  type Proof = { id: string; host: string; status: string; txtName: string; txtValue: string; wellKnownUrl: string; expiresAt: string | null };

  it('starts with a random token and instructions, and is admin only', async () => {
    const a = await call<Proof>(t.meera, 'api_domain_proof_start', t.ws, ' API.Example.com ');
    expect(a).toMatchObject({ host: 'api.example.com', status: 'pending', txtName: '_bhramastra-verify.api.example.com' });
    expect(a.txtValue).toMatch(/^bhramastra-verify=[0-9a-f]{64}$/);
    expect(a.wellKnownUrl).toBe('https://api.example.com/.well-known/bhramastra-verify.txt');
    const b = await call<Proof>(t.ravi, 'api_domain_proof_start', t.ws, 'other.example.com');
    expect(b.txtValue).not.toBe(a.txtValue);
    expect(await call<Proof[]>(t.ravi, 'api_domain_proof_list', t.ws)).toHaveLength(2);
    await expect(call(t.kiran, 'api_domain_proof_start', t.ws, 'x.example.com')).rejects.toThrow(/cannot do that/);
    await expect(call(t.asha, 'api_domain_proof_list', t.ws)).rejects.toThrow(/cannot do that/);
    for (const bad of ['https://x.example.com', 'x.example.com:8443', 'localhost', '10.0.0.1', 'bad host.com', '']) {
      await expect(call(t.ravi, 'api_domain_proof_start', t.ws, bad)).rejects.toThrow(/host name/);
    }
  });

  it('the gateway records a result: verified for 30 days, then expired; a failed check keeps nothing', async () => {
    const p = await call<Proof>(t.ravi, 'api_domain_proof_start', t.ws, 'api.example.com');
    expect(await asService('api_host_verified', t.ws, 'api.example.com')).toBe(false);
    expect(await asService<Proof>('api_domain_proof_record', t.ws, 'api.example.com', false)).toMatchObject({ status: 'failed' });
    await expect(asService('api_domain_proof_record', t.ws, 'api.example.com', true)).rejects.toThrow(/dns or well-known/);
    const ok = await asService<Proof>('api_domain_proof_record', t.ws, 'api.example.com', true, 'dns');
    expect(ok.status).toBe('verified');
    expect(await asService('api_host_verified', t.ws, 'api.example.com')).toBe(true);
    const days = (await t.db.pg.query<{ d: number }>(
      "select extract(epoch from (expires_at - verified_at)) / 86400 as d from private.api_domain_proofs where id = $1", [p.id])).rows[0]!.d;
    expect(Number(days)).toBe(30);

    // A failure while verified does not remove the proof; time does.
    expect(await asService<Proof>('api_domain_proof_record', t.ws, 'api.example.com', false)).toMatchObject({ status: 'verified' });
    await t.db.pg.query("update private.api_domain_proofs set expires_at = now() - interval '1 second' where id = $1", [p.id]);
    expect(await asService('api_host_verified', t.ws, 'api.example.com')).toBe(false);
    expect((await call<Proof[]>(t.ravi, 'api_domain_proof_list', t.ws))[0]!.status).toBe('expired');
    // Starting again gives a fresh token.
    const again = await call<Proof>(t.ravi, 'api_domain_proof_start', t.ws, 'api.example.com');
    expect(again.status).toBe('pending');
    expect(again.txtValue).not.toBe(p.txtValue);
    await expect(asService('api_domain_proof_record', t.ws, 'unknown.example.com', true, 'dns')).rejects.toThrow(/not waiting/);
  });

  it('removes a host', async () => {
    await call(t.ravi, 'api_domain_proof_start', t.ws, 'api.example.com');
    await call(t.meera, 'api_domain_proof_remove', t.ws, 'api.example.com');
    expect(await call<Proof[]>(t.ravi, 'api_domain_proof_list', t.ws)).toEqual([]);
    await expect(call(t.ravi, 'api_domain_proof_remove', t.ws, 'api.example.com')).rejects.toThrow(/not on the list/);
  });
});
