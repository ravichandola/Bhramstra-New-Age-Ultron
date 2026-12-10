// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

async function upsert(user: TestUser, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  const values = cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]));
  const updates = cols.filter((c) => c !== 'workspace_id' && c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ');
  const [out] = await t.db.as<Record<string, unknown>>(
    user,
    `insert into public.${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
     on conflict (workspace_id, id) do update set ${updates} returning *`,
    values,
  );
  return out!;
}

const suite = () => ({ workspace_id: t.ws, id: 'suite-1', name: 'Checkout', base_url: 'https://shop.test', items: [{ testCaseId: 'a', order: 0 }] });
const run = (over: Record<string, unknown> = {}) => ({
  workspace_id: t.ws, id: 'run-1', suite_id: 'suite-1', started_at: new Date().toISOString(), duration_ms: 1200, base_url: 'https://shop.test',
  outcome: 'completed', summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 }, results: [], screenshot_paths: [`${t.ws}/runs/run-1/shot.png`],
  ...over,
});

describe('suites', () => {
  it('any member shares and changes a suite; strangers see nothing', async () => {
    await upsert(t.asha, 'suites', suite());
    await upsert(t.kiran, 'suites', { ...suite(), name: 'Checkout (all)' });
    const rows = await t.db.as(t.ravi, 'select name, created_by, updated_by from public.suites');
    expect(rows).toEqual([{ name: 'Checkout (all)', created_by: t.asha.id, updated_by: t.kiran.id }]);
    expect(await t.db.as(t.sam, 'select * from public.suites')).toEqual([]);
    await expect(upsert(t.sam, 'suites', { ...suite(), id: 'evil' })).rejects.toThrow(/row-level security/);
  });

  it('cannot forge who created it, nor be hard-deleted', async () => {
    await upsert(t.asha, 'suites', { ...suite(), created_by: t.ravi.id });
    expect(await t.db.as(t.asha, 'select created_by from public.suites')).toEqual([{ created_by: t.asha.id }]);
    await expect(t.db.as(t.ravi, 'delete from public.suites')).rejects.toThrow(/permission denied/);
  });

  it('a delete is a tombstone and is logged', async () => {
    await upsert(t.asha, 'suites', suite());
    await t.db.as(t.asha, "update public.suites set deleted_at = now() where id = 'suite-1'");
    const log = await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where kind = 'suites' order by id");
    expect(log.map((l) => l.message)).toEqual(['Shared the automation suite "Checkout"', 'Deleted the automation suite "Checkout"']);
  });

  it('manual suites follow the same rules', async () => {
    await upsert(t.asha, 'manual_suites', { workspace_id: t.ws, id: 'm1', name: 'Smoke', test_case_ids: ['a', 'b'] });
    expect(await t.db.as(t.kiran, 'select name, test_case_ids from public.manual_suites')).toEqual([{ name: 'Smoke', test_case_ids: ['a', 'b'] }]);
    expect(await t.db.as(t.sam, 'select * from public.manual_suites')).toEqual([]);
  });
});

describe('runs', () => {
  it('a regression run is readable by members and logged with its counts', async () => {
    await upsert(t.asha, 'suites', suite());
    await upsert(t.asha, 'regression_runs', run());
    expect(await t.db.as(t.kiran, 'select outcome, summary from public.regression_runs')).toEqual([
      { outcome: 'completed', summary: { total: 2, passed: 1, failed: 1, flaky: 0, skipped: 0 } },
    ]);
    const [log] = await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where kind = 'runs'");
    expect(log!.message).toBe('Ran "Checkout": 1 passed, 1 failed');
  });

  it('only the person who ran it, an admin or the owner changes a run', async () => {
    await upsert(t.asha, 'regression_runs', run());
    expect(await t.db.as(t.kiran, "update public.regression_runs set outcome = 'error' returning id")).toEqual([]);
    expect(await t.db.as(t.meera, "update public.regression_runs set outcome = 'stopped' returning outcome")).toEqual([{ outcome: 'stopped' }]);
  });

  it('a manual run records the signed-in tester, whatever name was typed', async () => {
    await upsert(t.asha, 'manual_runs', {
      workspace_id: t.ws, id: 'mr1', suite_id: 'm1', suite_name: 'Smoke', started_at: new Date().toISOString(),
      finished_at: new Date().toISOString(), results: [], tester_id: t.ravi.id, tester_name: 'Ravi',
    });
    expect(await t.db.as(t.kiran, 'select tester_id, tester_name from public.manual_runs')).toEqual([{ tester_id: t.asha.id, tester_name: 'Asha Rao' }]);
    expect(await t.db.as(t.kiran, "update public.manual_runs set results = '[]' returning id")).toEqual([]);
  });

  it('a deleted run leaves its screenshots to be removed from Storage', async () => {
    await upsert(t.asha, 'regression_runs', run());
    await t.db.as(t.asha, "update public.regression_runs set deleted_at = now() where id = 'run-1'");
    const trash = await t.db.pg.query<{ path: string }>('select path from private.storage_trash');
    expect(trash.rows).toEqual([{ path: `${t.ws}/runs/run-1/shot.png` }]);
  });
});

describe('retention', () => {
  const old = new Date(Date.now() - 100 * 86_400_000).toISOString();

  it('removes runs older than keep_run_days, and keeps them all when it is 0', async () => {
    await upsert(t.asha, 'regression_runs', run({ started_at: old }));
    await upsert(t.asha, 'regression_runs', run({ id: 'run-2', started_at: new Date().toISOString(), screenshot_paths: [] }));
    await t.rule('keep_run_days', 0);
    await t.db.pg.query('select private.apply_retention()');
    expect(await t.db.as(t.ravi, 'select id from public.regression_runs where deleted_at is null order by id')).toEqual([{ id: 'run-1' }, { id: 'run-2' }]);

    await t.rule('keep_run_days', 90);
    const [{ r }] = (await t.db.pg.query<{ r: { runs: number } }>('select private.apply_retention() as r')).rows as [{ r: { runs: number } }];
    expect(r.runs).toBe(1);
    expect(await t.db.as(t.ravi, 'select id from public.regression_runs where deleted_at is null')).toEqual([{ id: 'run-2' }]);
    expect((await t.db.pg.query('select path from private.storage_trash')).rows).toHaveLength(1);
  });

  it('drops old recordings of test cases that were not authorized, and keeps authorized ones', async () => {
    const rec = { session: {}, actions: [], checkpoints: [] };
    const tc = { id: 'x', title: 'T', steps: [{ id: 's' }] };
    await t.db.as(t.asha, 'select public.submit_test_case($1, $2, $3)', [t.ws, tc, rec]);
    await t.db.as(t.asha, 'select public.submit_test_case($1, $2, $3)', [t.ws, { ...tc, id: 'y' }, rec]);
    await t.db.as(t.kiran, "select public.review_test_case($1, 'y', 'approve')", [t.ws]);
    await t.db.pg.query("update public.test_cases set submitted_at = $1, decided_at = $1", [old]);
    await t.rule('keep_recording_days', 30);
    await t.db.pg.query('select private.apply_retention()');
    const rows = await t.db.as(t.ravi, 'select id, recording is not null as kept from public.test_cases order by id');
    expect(rows).toEqual([{ id: 'x', kept: false }, { id: 'y', kept: true }]);
  });

  it('clears the activity log after keep_log_days', async () => {
    await t.db.pg.query("update public.activity_log set created_at = now() - interval '400 days'");
    await t.db.pg.query('select private.apply_retention()');
    expect(await t.db.as(t.ravi, 'select * from public.activity_log')).toEqual([]);
  });

  it('only the service role (the Edge Function) runs it and empties the file list', async () => {
    await expect(t.db.as(t.ravi, 'select public.run_retention()')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.ravi, 'select public.take_storage_trash(10)')).rejects.toThrow(/permission denied/);
    await t.db.pg.query("insert into private.storage_trash (path) values ('a'), ('b')");
    await t.db.pg.query('set role service_role');
    try {
      const taken = await t.db.pg.query<{ path: string }>('select * from public.take_storage_trash(10) as path');
      expect(taken.rows.map((r) => r.path).sort()).toEqual(['a', 'b']);
    } finally {
      await t.db.pg.query('reset role');
    }
    expect((await t.db.pg.query('select * from private.storage_trash')).rows).toEqual([]);
  });

  it('is scheduled only where pg_cron exists, so this database still migrates', async () => {
    const cron = await t.db.pg.query("select 1 from pg_extension where extname = 'pg_cron'");
    expect(cron.rows).toEqual([]);
  });
});
