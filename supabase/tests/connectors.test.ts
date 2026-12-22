// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const sql = async <T = Record<string, unknown>>(query: string, params: unknown[] = []) => (await t.db.pg.query<T>(query, params)).rows;
const save = (user: TestUser, patch: Record<string, unknown>) =>
  t.db.as(user, 'select public.save_connector_settings($1, $2)', [t.ws, JSON.stringify(patch)]);
const newToken = async (user: TestUser) =>
  (await t.db.trustedFixtureAs<{ id: string; token: string }>(user, 'select * from private.security_original_create_mcp_token($1, $2)', [t.ws, 'Laptop']))[0]!;
const authorize = async (token: string, tool: string | null = 'runs') =>
  (await sql<{ a: { ok: boolean; code?: string } }>('select public.mcp_authorize($1, $2) as a', [hash(token), tool]))[0]!.a;

describe('connector settings', () => {
  it('members read them; only owners and admins change them, with known values', async () => {
    await expect(save(t.asha, { mcpEnabled: true })).rejects.toThrow(/role/);
    await save(t.meera, { mcpEnabled: true });
    const [row] = await t.db.as<{ s: { mcpEnabled: boolean; jiraConnection: { status: string } } }>(t.asha, 'select public.get_connector_settings($1) as s', [t.ws]);
    expect(row!.s).toMatchObject({ mcpEnabled: true, jiraConnection: { status: 'not_connected' } });
    await expect(save(t.ravi, { jiraAllowedRoles: ['root'] })).rejects.toThrow(/Unknown role/);
    await expect(save(t.ravi, { mcpAllowedTools: ['everything'] })).rejects.toThrow(/Unknown AI tool/);
    await expect(t.db.as(t.sam, 'select public.get_connector_settings($1)', [t.ws])).rejects.toThrow(/not a member/);
  });

  it('server functions are closed to signed-in people', async () => {
    await expect(t.db.as(t.ravi, 'select * from public.jira_get_connection($1)', [t.ws])).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.ravi, 'select public.mcp_list_runs($1)', [t.ws])).rejects.toThrow(/permission denied/);
  });
});

describe('what the Edge Functions read directly', () => {
  it('is open to the service role', async () => {
    await t.db.pg.query('set role service_role');
    try {
      await expect(t.db.pg.query('select role from public.workspace_members')).resolves.toBeDefined();
      await expect(t.db.pg.query('select issue_key from public.jira_issue_links')).resolves.toBeDefined();
    } finally {
      await t.db.pg.query('reset role');
    }
  });
});

describe('preexisting MCP tokens (trusted issuer fixture; public issuance is tested in securityFoundation)', () => {
  it('can be created before any setting was saved, and work once an admin turns MCP on', async () => {
    const { token } = await newToken(t.asha);
    expect(await authorize(token)).toMatchObject({ ok: false, code: 'mcp_disabled' });
    await save(t.ravi, { mcpEnabled: true });
    expect(await authorize(token)).toMatchObject({ ok: true, userId: t.asha.id });
    expect(await authorize(token, 'screenshots')).toMatchObject({ ok: false, code: 'tool_disabled' });
  });

  it('end for good when the person is removed, even if they join again', async () => {
    await save(t.ravi, { mcpEnabled: true });
    const { token } = await newToken(t.asha);
    // Trusted deprovisioning fixture; the public admin endpoint requires unavailable fresh MFA.
    await t.db.trustedFixtureAs(t.ravi, 'select private.security_original_remove_member($1, $2)', [t.ws, t.asha.id]);
    await t.join(t.asha, 'tester');
    expect(await authorize(token)).toMatchObject({ ok: false, code: 'invalid_token' });
  });

  it('are revoked by their owner or an admin, and are rate limited', async () => {
    await save(t.ravi, { mcpEnabled: true });
    const mine = await newToken(t.asha);
    await expect(t.db.as(t.kiran, 'select public.revoke_mcp_token($1, $2)', [t.ws, mine.id])).rejects.toThrow(/only your own/);
    for (let i = 0; i < 60; i += 1) expect((await authorize(mine.token)).ok).toBe(true);
    expect(await authorize(mine.token)).toMatchObject({ ok: false, code: 'rate_limited' });
    await t.db.as(t.meera, 'select public.revoke_mcp_token($1, $2)', [t.ws, mine.id]);
    expect(await authorize(mine.token)).toMatchObject({ ok: false, code: 'invalid_token' });
  });
});

describe('MCP read functions', () => {
  it('return only this workspace, and hide deleted runs and scans', async () => {
    await t.db.as(t.asha, `insert into public.regression_runs (workspace_id, id, suite_id, started_at, outcome) values ($1, 'r1', 's1', now(), 'completed')`, [t.ws]);
    await t.db.as(t.asha, `insert into public.scan_reports (workspace_id, id, origin, mode, status, started_at) values ($1, 'sc1', 'https://shop.test', 'quick', 'completed', now())`, [t.ws]);
    const call = async <T>(query: string, params: unknown[]) => (await sql<{ v: T }>(query, params))[0]!.v;

    expect(await call('select public.mcp_list_runs($1) as v', [t.ws])).toMatchObject([{ id: 'r1', ran_by: 'Asha Rao' }]);
    expect(await call('select public.mcp_get_run($1, $2) as v', [t.ws, 'r1'])).toMatchObject({ id: 'r1' });
    expect(await call('select public.mcp_list_scans($1) as v', [t.ws])).toMatchObject([{ id: 'sc1' }]);
    expect(await call('select public.mcp_get_scan($1, $2) as v', [t.ws, 'sc1'])).toMatchObject({ origin: 'https://shop.test' });
    expect(await call('select public.mcp_list_test_cases($1) as v', [t.ws])).toEqual([]);
    expect(await call('select public.mcp_list_suites($1) as v', [t.ws])).toEqual([]);
    expect(await call('select public.mcp_get_run($1, $2) as v', ['00000000-0000-4000-8000-000000000999', 'r1'])).toBeNull();

    await sql('update public.regression_runs set deleted_at = now()');
    expect(await call('select public.mcp_list_runs($1) as v', [t.ws])).toEqual([]);
  });
});

describe('Jira storage', () => {
  const reserve = (requestId: string) =>
    sql('select * from public.jira_reserve_request($1, $2, $3, $4, $5, $6, $7)', [t.ws, requestId, 'fp', 'Summary', 'bug_report', t.asha.id, 'Asha']);
  const connect = (cloud: string) =>
    sql('select public.jira_save_connection($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())', [t.ws, t.ravi.id, 'connected', cloud, 'https://a.atlassian.net', 'A', null, '[]', 'x', 'y']);

  it('keeps one Atlassian app per workspace, and disconnects when it changes', async () => {
    const saveApp = (clientId: string) => sql('select public.jira_save_app($1, $2, $3, $4)', [t.ws, t.ravi.id, clientId, 'enc']);
    await saveApp('app-1');
    await connect('cloud-1');
    await saveApp('app-1');
    expect(await sql('select * from public.jira_get_connection($1)', [t.ws])).toHaveLength(1);
    await saveApp('app-2');
    expect(await sql('select * from public.jira_get_connection($1)', [t.ws])).toHaveLength(0);
    await expect(t.db.as(t.ravi, 'select * from public.jira_get_app($1)', [t.ws])).rejects.toThrow(/permission denied/);
  });

  it('uses an OAuth state once', async () => {
    await sql('select public.jira_create_oauth_state($1, $2, $3)', [t.ws, t.ravi.id, 'h']);
    expect(await sql('select * from public.jira_consume_oauth_state($1)', ['h'])).toHaveLength(1);
    expect(await sql('select * from public.jira_consume_oauth_state($1)', ['h'])).toHaveLength(0);
  });

  it('answers a repeated request from the first one, and frees a refused one', async () => {
    expect(await reserve('q1')).toMatchObject([{ already_existed: false }]);
    expect(await reserve('q1')).toMatchObject([{ already_existed: true, state: 'creating' }]);
    await sql('select public.jira_release_request($1, $2)', [t.ws, 'q1']);
    expect(await reserve('q1')).toMatchObject([{ already_existed: false }]);
  });

  it('allows 30 issues an hour per person', async () => {
    for (let i = 0; i < 30; i += 1) await reserve(`q${i}`);
    await expect(reserve('q30')).rejects.toThrow(/hourly limit/);
  });

  it('keeps the project across a reconnect, and forgets it for another site', async () => {
    await connect('cloud-1');
    await save(t.ravi, { jiraProjectKey: 'WEB' });
    await connect('cloud-1');
    expect(await sql('select jira_project_key from public.connector_settings')).toEqual([{ jira_project_key: 'WEB' }]);
    await connect('cloud-2');
    expect(await sql('select jira_project_key from public.connector_settings')).toEqual([{ jira_project_key: null }]);
  });
});
