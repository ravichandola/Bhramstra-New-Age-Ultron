// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

async function insert(user: TestUser, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  const values = cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]));
  await t.db.as(user, `insert into public.${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, values);
}

const rows = async (sql: string) => (await t.db.pg.query(sql)).rows;
const userCount = async (user: TestUser) => (await t.db.pg.query('select count(*)::int as n from auth.users where id = $1', [user.id])).rows;

describe('deleting an account that wrote shared rows in someone else\'s workspace', () => {
  it('deletes the account and keeps the rows, with no author', async () => {
    const now = new Date().toISOString();
    await insert(t.asha, 'environments', { workspace_id: t.ws, id: 'staging', label: 'Staging', origin: 'https://staging.shop.test', entry_route: '/' });
    await insert(t.asha, 'suites', { workspace_id: t.ws, id: 'suite-1', name: 'Checkout', base_url: 'https://shop.test', items: [] });
    await insert(t.asha, 'manual_runs', { workspace_id: t.ws, id: 'mr1', suite_id: 'm1', suite_name: 'Smoke', started_at: now, results: [] });

    await t.db.as(t.asha, 'select public.delete_my_account()');

    expect(await userCount(t.asha)).toEqual([{ n: 0 }]);
    expect(await rows('select id, created_by, updated_by from public.environments')).toEqual([{ id: 'staging', created_by: null, updated_by: null }]);
    expect(await rows('select id, created_by, updated_by from public.suites')).toEqual([{ id: 'suite-1', created_by: null, updated_by: null }]);
    // A run keeps the name of who ran it.
    expect(await rows('select tester_id, tester_name, created_by from public.manual_runs')).toEqual([{ tester_id: null, tester_name: 'Asha Rao', created_by: null }]);
  });

  it('keeps the people who still exist on a row the deleted person changed last', async () => {
    await insert(t.asha, 'environments', { workspace_id: t.ws, id: 'staging', label: 'Staging', origin: 'https://staging.shop.test', entry_route: '/' });
    await t.db.as(t.meera, "update public.environments set label = 'Staging 2' where id = 'staging'");

    await t.db.as(t.meera, 'select public.delete_my_account()');

    expect(await rows('select label, created_by, updated_by from public.environments')).toEqual([{ label: 'Staging 2', created_by: t.asha.id, updated_by: null }]);
  });

  it('deletes an admin who last changed the workspace rules', async () => {
    await t.db.as(t.meera, 'update public.workspace_settings set approvals_required = 2 where workspace_id = $1', [t.ws]);
    expect(await rows('select updated_by from public.workspace_settings')).toEqual([{ updated_by: t.meera.id }]);

    await t.db.as(t.meera, 'select public.delete_my_account()');

    expect(await userCount(t.meera)).toEqual([{ n: 0 }]);
    expect(await rows('select approvals_required, updated_by from public.workspace_settings')).toEqual([{ approvals_required: 2, updated_by: null }]);
  });

  it('still records who wrote a row while they exist', async () => {
    await insert(t.asha, 'environments', { workspace_id: t.ws, id: 'staging', label: 'Staging', origin: 'https://staging.shop.test', entry_route: '/' });
    await t.db.as(t.kiran, "update public.environments set label = 'QA' where id = 'staging'");
    expect(await rows('select created_by, updated_by from public.environments')).toEqual([{ created_by: t.asha.id, updated_by: t.kiran.id }]);
  });
});
