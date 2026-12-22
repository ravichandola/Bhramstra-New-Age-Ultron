// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

const readAudit = (name: string) =>
  readFileSync(join(import.meta.dirname, '..', '..', '.agents', 'skills', 'supabase-enterprise', 'scripts', name), 'utf8');

describe('database audit hardening (20270117090000)', () => {
  it('enables RLS on every table in public and private schemas', async () => {
    const res = await t.db.pg.exec(readAudit('audit-rls.sql'));
    const rlsDisabled = res[0]?.rows ?? [];
    expect(rlsDisabled).toEqual([]);
  });

  it('indexes workspace_id on every tenant-scoped table in public and private schemas', async () => {
    const res = await t.db.pg.exec(readAudit('audit-schema.sql'));
    const unindexedWorkspace = res[2]?.rows ?? [];
    expect(unindexedWorkspace).toEqual([]);
  });

  it('revokes PUBLIC/anon execute from all private schema functions', async () => {
    const res = await t.db.pg.exec(readAudit('audit-permissions.sql'));
    const publicExec = (res[2]?.rows ?? []).filter((r) => (r as { schema_name: string }).schema_name === 'private');
    expect(publicExec).toEqual([]);
  });

  it('denies direct client reads on hardened private tables while keeping RPCs functional', async () => {
    const tables = [
      'private.ci_tokens',
      'private.disabled_features',
      'private.features',
      'private.jira_apps',
      'private.jira_connections',
      'private.jira_oauth_states',
      'private.mcp_calls',
      'private.mcp_tokens',
      'private.run_agents',
      'private.run_requests',
    ];
    for (const tbl of tables) {
      await expect(t.db.as(t.ravi, `select * from ${tbl}`)).rejects.toThrow(/permission denied/i);
      await expect(t.db.as(null, `select * from ${tbl}`)).rejects.toThrow(/permission denied/i);
    }

    await expect(t.db.as(t.ravi, 'select private.require_member($1)', [t.ws])).rejects.toThrow(/permission denied/i);
    await expect(t.db.as(null, 'select private.require_member($1)', [t.ws])).rejects.toThrow(/permission denied/i);

    await expect(t.db.as(t.asha, 'select public.my_features($1)', [t.ws])).resolves.toBeDefined();
    await expect(t.db.as(t.ravi, 'select * from public.list_ci_tokens($1)', [t.ws])).resolves.toEqual([]);
    await expect(t.db.as(t.ravi, 'select public.get_connector_settings($1)', [t.ws])).resolves.toBeDefined();
  });
});
