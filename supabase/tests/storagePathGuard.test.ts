// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { isWorkspaceFile } from '../functions/_shared/storagePath';
import type { TestUser } from './db';
import { teamDb } from './team';

const MIGRATION = '20270118090000_storage_path_guard.sql';
const BEFORE = '20270117090000_db_audit_hardening.sql';
const W = '11111111-1111-4111-8111-111111111111';

let t: Awaited<ReturnType<typeof teamDb>>;

async function insert(user: TestUser, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  const values = cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]));
  return t.db.as(user, `insert into public.${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, values);
}

const block = (over: Record<string, unknown> = {}) => ({
  workspace_id: t.ws, id: 'blk-1', name: 'Sign in', steps: [], recording: null,
  recording_path: `${t.ws}/blocks/blk-1.json`, revision: 1700, ...over,
});
const scan = (over: Record<string, unknown> = {}) => ({
  workspace_id: t.ws, id: 'scan-1', origin: 'https://shop.test', target: 'https://shop.test/', mode: 'quick', status: 'completed',
  started_at: new Date().toISOString(), summary: {}, issue_count: 0,
  report_path: `${t.ws}/scans/scan-1.json`, report_html_path: `${t.ws}/scans/scan-1.html`, ...over,
});
const CASE = {
  id: 'tc-1', title: 'Checkout', objective: '', preconditions: '',
  steps: [{ id: 's1', step: 1, action: 'Pay', expected: 'Paid' }], author_checked: true, generated_at: 1,
};
const submit = (user: TestUser, path: string | null) =>
  t.db.as<{ recording_path: string | null }>(user, 'select * from public.submit_test_case($1, $2, $3, $4)', [t.ws, CASE, null, path]);
const foreign = (folder: string) => `${t.ws}/${folder}/../../22222222-2222-4222-8222-222222222222/${folder}/x.json`;

describe('the database and ci-suites agree on what a workspace file is', () => {
  const PATHS: Array<[string, string]> = [
    [`${W}/test-cases/a.json`, 'test-cases'],
    [`${W}/test-cases/..json`, 'test-cases'],
    [`${W}/test-cases/sub/a.json`, 'test-cases'],
    [`${W}/test-cases/../../22222222-2222-4222-8222-222222222222/test-cases/a.json`, 'test-cases'],
    [`${W}/test-cases/%2e%2e/a.json`, 'test-cases'],
    [`${W}/test-cases\\..\\a.json`, 'test-cases'],
    [`${W}/test-cases/a.json?x=1`, 'test-cases'],
    [`${W}/test-cases/a.json#x`, 'test-cases'],
    [`${W}/test-cases//a.json`, 'test-cases'],
    [`${W}/test-cases/./a.json`, 'test-cases'],
    [`${W}/test-cases/a/`, 'test-cases'],
    [`${W}/test-cases/`, 'test-cases'],
    [`${W}/test-cases-x/a.json`, 'test-cases'],
    [`${W}/blocks/a.json`, 'test-cases'],
    [`22222222-2222-4222-8222-222222222222/test-cases/a.json`, 'test-cases'],
    [`${W}/blocks/b.json`, 'blocks'],
    [`${W}/blocks/../scans/b.json`, 'blocks'],
    [`${W}/scans/s.html`, 'scans'],
    [`${W}/scans/s_1.html`, 'scans'],
  ];

  beforeEach(async () => {
    t = await teamDb();
  }, 30_000);

  it('gives the same answer for every path', async () => {
    for (const [path, folder] of PATHS) {
      const res = await t.db.pg.query<{ ok: boolean }>('select private.is_workspace_file($1, $2, $3) as ok', [path, W, folder]);
      expect([path, res.rows[0]!.ok]).toEqual([path, isWorkspaceFile(path, W, folder as 'test-cases')]);
    }
    expect(isWorkspaceFile(`${W}/test-cases/a.json`, W, 'test-cases')).toBe(true);
    expect(isWorkspaceFile(`${W}/test-cases/../x/test-cases/a.json`, W, 'test-cases')).toBe(false);
  });

  it('can be run by members, who write blocks and scans directly, and not by visitors', async () => {
    const can = await t.db.pg.query<{ anon: boolean; member: boolean }>(
      `select has_function_privilege('anon', 'private.is_workspace_file(text, uuid, text)', 'execute') as anon,
              has_function_privilege('authenticated', 'private.is_workspace_file(text, uuid, text)', 'execute') as member`,
    );
    expect(can.rows[0]).toEqual({ anon: false, member: true });
  });
});

describe('stored file paths (20270118090000)', () => {
  beforeEach(async () => {
    t = await teamDb();
  }, 30_000);

  it('refuses a block recording that leaves the workspace folder', async () => {
    await expect(insert(t.asha, 'reusable_blocks', block({ recording_path: foreign('blocks') }))).rejects.toThrow(/check constraint/);
    await expect(insert(t.asha, 'reusable_blocks', block({ recording_path: `${t.ws}/blocks/%2e%2e/x.json` }))).rejects.toThrow(/check constraint/);
    await expect(insert(t.asha, 'reusable_blocks', block({ recording_path: `${t.ws}/blocks\\..\\x.json` }))).rejects.toThrow(/check constraint/);
    await insert(t.asha, 'reusable_blocks', block());
    await expect(t.db.as(t.asha, 'update public.reusable_blocks set recording_path = $1', [foreign('blocks')])).rejects.toThrow(/check constraint/);
  });

  it('refuses a scan report that leaves the workspace folder', async () => {
    await expect(insert(t.asha, 'scan_reports', scan({ report_html_path: foreign('scans') }))).rejects.toThrow(/check constraint/);
    await expect(insert(t.asha, 'scan_reports', scan({ report_path: foreign('scans') }))).rejects.toThrow(/check constraint/);
    await insert(t.asha, 'scan_reports', scan());
  });

  it('refuses a test case recording that leaves the workspace folder, through either way of sharing', async () => {
    await expect(submit(t.asha, foreign('test-cases'))).rejects.toThrow(/check constraint/);
    await expect(t.db.as(t.asha, 'select * from public.share_test_case_draft($1, $2, $3, $4)', [t.ws, CASE, null, foreign('test-cases')]))
      .rejects.toThrow(/check constraint/);
    expect(await t.db.as(t.ravi, 'select id from public.test_cases')).toEqual([]);
  });

  it('keeps a valid recording through submit, approval, a new draft, retention and deletion', async () => {
    const path = `${t.ws}/test-cases/tc-1.json`;
    const [row] = await submit(t.asha, path);
    expect(row!.recording_path).toBe(path);
    await t.db.as(t.kiran, 'select * from public.review_test_case($1, $2, $3, $4)', [t.ws, CASE.id, 'approve', null]);
    await t.db.as(t.asha, "select public.edit_approved_test_case($1, 'tc-1')", [t.ws]);
    const snap = await t.db.pg.query<{ p: string | null }>("select published_snapshot ->> 'recording_path' as p from public.test_cases");
    expect(snap.rows[0]!.p).toBe(path);

    await t.db.pg.query('select public.run_retention()');
    await t.db.as(t.asha, "select public.delete_test_case($1, 'tc-1')", [t.ws]);
    const deleted = await t.db.pg.query<{ deleted: boolean }>('select deleted_at is not null as deleted from public.test_cases');
    expect(deleted.rows[0]!.deleted).toBe(true);
  });
});

describe('the migration on a database that already holds paths outside their workspace', () => {
  beforeEach(async () => {
    t = await teamDb({ throughMigration: BEFORE });
  }, 30_000);

  it('clears only those paths, quietly, and then validates the constraints', async () => {
    // Shared the normal way, then tampered with directly, as a member could before the constraints existed.
    await submit(t.asha, `${t.ws}/test-cases/tc-1.json`);
    await t.db.as(t.kiran, 'select * from public.review_test_case($1, $2, $3, $4)', [t.ws, CASE.id, 'approve', null]);
    await t.db.as(t.asha, 'select * from public.submit_test_case($1, $2, $3, $4)', [t.ws, { ...CASE, id: 'tc-ok' }, null, `${t.ws}/test-cases/tc-ok.json`]);
    await insert(t.asha, 'reusable_blocks', block());
    await insert(t.asha, 'reusable_blocks', block({ id: 'blk-ok', recording_path: `${t.ws}/blocks/blk-ok.json` }));
    await insert(t.asha, 'scan_reports', scan());
    await insert(t.asha, 'scan_reports', scan({ id: 'scan-ok', report_path: `${t.ws}/scans/scan-ok.json`, report_html_path: null }));

    await t.db.pg.query('alter table public.test_cases disable trigger user');
    await t.db.pg.query('alter table public.reusable_blocks disable trigger user');
    await t.db.pg.query('alter table public.scan_reports disable trigger user');
    await t.db.pg.query(
      `update public.test_cases set recording_path = $1, published_snapshot = jsonb_build_object('recording_path', $1::text) where id = 'tc-1'`,
      [foreign('test-cases')],
    );
    await t.db.pg.query("update public.reusable_blocks set recording_path = $1 where id = 'blk-1'", [foreign('blocks')]);
    await t.db.pg.query("update public.scan_reports set report_html_path = $1 where id = 'scan-1'", [foreign('scans')]);
    await t.db.pg.query('alter table public.test_cases enable trigger user');
    await t.db.pg.query('alter table public.reusable_blocks enable trigger user');
    await t.db.pg.query('alter table public.scan_reports enable trigger user');

    const stamp = async (table: string, id: string) =>
      (await t.db.pg.query<{ at: string }>(`select updated_at::text as at from public.${table} where id = $1`, [id])).rows[0]!.at;
    const okBefore = [await stamp('test_cases', 'tc-ok'), await stamp('reusable_blocks', 'blk-ok'), await stamp('scan_reports', 'scan-ok')];
    const logBefore = (await t.db.pg.query('select count(*)::int as n from public.activity_log')).rows[0];
    await t.db.pg.query('delete from private.storage_trash');

    await t.db.pg.exec(readFileSync(join(import.meta.dirname, '..', 'migrations', MIGRATION), 'utf8'));

    const tc = await t.db.pg.query<{ id: string; path: string | null; snap: string | null }>(
      "select id, recording_path as path, published_snapshot ->> 'recording_path' as snap from public.test_cases order by id",
    );
    expect(tc.rows).toEqual([
      { id: 'tc-1', path: null, snap: null },
      { id: 'tc-ok', path: `${t.ws}/test-cases/tc-ok.json`, snap: null },
    ]);
    const blocks = await t.db.pg.query('select id, recording_path from public.reusable_blocks order by id');
    expect(blocks.rows).toEqual([{ id: 'blk-1', recording_path: null }, { id: 'blk-ok', recording_path: `${t.ws}/blocks/blk-ok.json` }]);
    const scans = await t.db.pg.query('select id, report_path, report_html_path from public.scan_reports order by id');
    expect(scans.rows).toEqual([
      { id: 'scan-1', report_path: `${t.ws}/scans/scan-1.json`, report_html_path: null },
      { id: 'scan-ok', report_path: `${t.ws}/scans/scan-ok.json`, report_html_path: null },
    ]);

    // Valid rows are untouched; nothing was queued for removal or logged.
    expect([await stamp('test_cases', 'tc-ok'), await stamp('reusable_blocks', 'blk-ok'), await stamp('scan_reports', 'scan-ok')]).toEqual(okBefore);
    expect((await t.db.pg.query('select path from private.storage_trash')).rows).toEqual([]);
    expect((await t.db.pg.query('select count(*)::int as n from public.activity_log')).rows[0]).toEqual(logBefore);

    const constraints = await t.db.pg.query<{ conname: string; convalidated: boolean }>(
      "select conname, convalidated from pg_constraint where conname like '%_in_workspace' order by conname",
    );
    expect(constraints.rows).toEqual([
      { conname: 'reusable_blocks_recording_path_in_workspace', convalidated: true },
      { conname: 'scan_reports_report_html_path_in_workspace', convalidated: true },
      { conname: 'scan_reports_report_path_in_workspace', convalidated: true },
      { conname: 'test_cases_recording_path_in_workspace', convalidated: true },
    ]);
    const off = await t.db.pg.query(
      "select tgname from pg_trigger where not tgisinternal and tgenabled <> 'O' and tgrelid::regclass::text in ('test_cases', 'reusable_blocks', 'scan_reports')",
    );
    expect(off.rows).toEqual([]);
    await t.db.pg.query('select public.run_retention()');
  });
});
