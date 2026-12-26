// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { isWorkspaceFile } from '../functions/_shared/storagePath';
import type { TestUser } from './db';
import { teamDb } from './team';

const MIGRATION = '20270118090000_storage_path_guard.sql';
const BEFORE = '20270117090000_db_audit_hardening.sql';
const W = 'abcdef01-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const sql = (...parts: string[]) => readFileSync(join(import.meta.dirname, '..', ...parts), 'utf8');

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
const submit = (user: TestUser, path: string | null, id = CASE.id) =>
  t.db.as<{ recording_path: string | null }>(user, 'select * from public.submit_test_case($1, $2, $3, $4)', [t.ws, { ...CASE, id }, null, path]);
const approve = (id = CASE.id) => t.db.as(t.kiran, 'select * from public.review_test_case($1, $2, $3, $4)', [t.ws, id, 'approve', null]);
/** A path that starts in this workspace's folder and ends in another's. */
const foreign = (folder: string) => `${t.ws}/${folder}/../../${OTHER}/${folder}/x.json`;
/** The same with a tab or line break inside each `..`: a URL parser drops them and then resolves `..`. */
const foreignTab = (folder: string) => `${t.ws}/${folder}/.\t./.\n./${OTHER}/${folder}/x.json`;

describe('the database and ci-suites agree on what a workspace file is', () => {
  const PATHS: Array<[string, string]> = [
    [`${W}/test-cases/a.json`, 'test-cases'],
    [`${W}/test-cases/..json`, 'test-cases'],
    [`${W}/test-cases/sub/a-1_b.json`, 'test-cases'],
    [`${W}/test-cases/../../${OTHER}/test-cases/a.json`, 'test-cases'],
    [`${W}/test-cases/.\t./.\t./${OTHER}/test-cases/a.json`, 'test-cases'],
    [`${W}/test-cases/.\n./${OTHER}/a.json`, 'test-cases'],
    [`${W}/test-cases/.\r./${OTHER}/a.json`, 'test-cases'],
    [`${W}/test-cases/a b.json`, 'test-cases'],
    [`${W}/test-cases/é.json`, 'test-cases'],
    [`${W}/test-cases/%2e%2e/a.json`, 'test-cases'],
    [`${W}/test-cases\\..\\a.json`, 'test-cases'],
    [`${W}/test-cases/a.json?x=1`, 'test-cases'],
    [`${W}/test-cases/a.json#x`, 'test-cases'],
    [`${W}/test-cases//a.json`, 'test-cases'],
    [`${W}/test-cases/./a.json`, 'test-cases'],
    [`${W}/test-cases/a/`, 'test-cases'],
    [`${W}/test-cases/`, 'test-cases'],
    [`${W}/test-cases`, 'test-cases'],
    ['', 'test-cases'],
    [`${W}/test-cases-x/a.json`, 'test-cases'],
    [`${W.replace('-', '_')}/test-cases/a.json`, 'test-cases'],
    [`${W.toUpperCase()}/test-cases/a.json`, 'test-cases'],
    [`${W}/blocks/a.json`, 'test-cases'],
    [`${OTHER}/test-cases/a.json`, 'test-cases'],
    [`${W}/blocks/b.json`, 'blocks'],
    [`${W}/blocks/../scans/b.json`, 'blocks'],
    [`${W}/scans/s.html`, 'scans'],
    [`${W}/scans/s_1.html`, 'scans'],
    [`${W}/runs/r-1/0-shot.png`, 'runs'],
  ];

  beforeEach(async () => {
    t = await teamDb();
  }, 30_000);

  it('gives the same answer for every path, and refuses the ones a URL parser would move', async () => {
    for (const [path, folder] of PATHS) {
      const res = await t.db.pg.query<{ ok: boolean }>('select private.is_workspace_file($1, $2, $3) as ok', [path, W, folder]);
      expect([path, res.rows[0]!.ok]).toEqual([path, isWorkspaceFile(path, W, folder as 'test-cases')]);
    }
    const allowed = PATHS.filter(([path, folder]) => isWorkspaceFile(path, W, folder as 'test-cases')).map(([path]) => path);
    expect(allowed).toEqual([
      `${W}/test-cases/a.json`,
      `${W}/test-cases/..json`,
      `${W}/test-cases/sub/a-1_b.json`,
      `${W}/blocks/b.json`,
      `${W}/scans/s.html`,
      `${W}/scans/s_1.html`,
      `${W}/runs/r-1/0-shot.png`,
    ]);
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
    for (const path of [foreign('blocks'), foreignTab('blocks'), `${t.ws}/blocks/%2e%2e/x.json`, `${t.ws}/blocks\\..\\x.json`]) {
      await expect(insert(t.asha, 'reusable_blocks', block({ recording_path: path }))).rejects.toThrow(/check constraint/);
    }
    await insert(t.asha, 'reusable_blocks', block());
    await expect(t.db.as(t.asha, 'update public.reusable_blocks set recording_path = $1', [foreignTab('blocks')])).rejects.toThrow(/check constraint/);
  });

  it('refuses a scan report that leaves the workspace folder', async () => {
    await expect(insert(t.asha, 'scan_reports', scan({ report_html_path: foreign('scans') }))).rejects.toThrow(/check constraint/);
    await expect(insert(t.asha, 'scan_reports', scan({ report_path: foreignTab('scans') }))).rejects.toThrow(/check constraint/);
    await insert(t.asha, 'scan_reports', scan());
  });

  it('refuses a test case recording that leaves the workspace folder, through either way of sharing', async () => {
    await expect(submit(t.asha, foreign('test-cases'))).rejects.toThrow(/check constraint/);
    await expect(submit(t.asha, foreignTab('test-cases'))).rejects.toThrow(/check constraint/);
    await expect(t.db.as(t.asha, 'select * from public.share_test_case_draft($1, $2, $3, $4)', [t.ws, CASE, null, foreign('test-cases')]))
      .rejects.toThrow(/check constraint/);
    expect(await t.db.as(t.ravi, 'select id from public.test_cases')).toEqual([]);
  });

  it('keeps a valid recording through submit, approval, CI, a new draft, retention and deletion', async () => {
    const path = `${t.ws}/test-cases/tc-1.json`;
    const [row] = await submit(t.asha, path);
    expect(row!.recording_path).toBe(path);
    await approve();
    await t.db.as(t.asha, 'insert into public.suites (workspace_id, id, name, base_url, items) values ($1, $2, $3, $4, $5)', [
      t.ws, 'suite-1', 'Checkout', 'https://shop.test', JSON.stringify([{ testCaseId: 'tc-1', order: 0, mode: 'regression', enabled: true }]),
    ]);
    const [ci] = await t.db.trustedFixtureAs<{ token: string }>(t.ravi, 'select * from private.security_original_create_ci_token($1, $2)', [t.ws, 'CI']);
    await t.db.pg.query('set role service_role');
    try {
      const pulled = await t.db.pg.query<{ r: { suites: Array<{ testCases: Array<{ recordingPath: string }> }> } }>(
        'select public.ci_suites($1) as r', [createHash('sha256').update(ci!.token).digest('hex')],
      );
      expect(pulled.rows[0]!.r.suites[0]!.testCases[0]!.recordingPath).toBe(path);
    } finally {
      await t.db.pg.query('reset role');
    }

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

  /** Stores a path the way a member could before the constraints existed, without any trigger noticing. */
  async function tamper(table: string, set: string, id: string, value: string) {
    await t.db.pg.query(`alter table public.${table} disable trigger user`);
    await t.db.pg.query(`update public.${table} set ${set} where id = $2`, [value, id]);
    await t.db.pg.query(`alter table public.${table} enable trigger user`);
  }

  it('the forensic query finds those paths first; the migration then clears only them, quietly, keeping who wrote them', async () => {
    await submit(t.asha, `${t.ws}/test-cases/tc-1.json`);
    await approve();
    await submit(t.asha, `${t.ws}/test-cases/tc-snap.json`, 'tc-snap');
    await approve('tc-snap');
    await submit(t.asha, `${t.ws}/test-cases/tc-ok.json`, 'tc-ok');
    await insert(t.asha, 'reusable_blocks', block());
    await insert(t.asha, 'reusable_blocks', block({ id: 'blk-ok', recording_path: `${t.ws}/blocks/blk-ok.json` }));
    await insert(t.asha, 'scan_reports', scan());
    await insert(t.asha, 'scan_reports', scan({ id: 'scan-ok', report_path: `${t.ws}/scans/scan-ok.json`, report_html_path: null }));

    await tamper('test_cases', "recording_path = $1, published_snapshot = jsonb_build_object('recording_path', $1::text)", 'tc-1', foreign('test-cases'));
    // Only the published copy is foreign: the migration's second test_cases update clears it on its own.
    await tamper('test_cases', "published_snapshot = jsonb_build_object('recording_path', $1::text)", 'tc-snap', foreignTab('test-cases'));
    await tamper('reusable_blocks', 'recording_path = $1', 'blk-1', foreignTab('blocks'));
    await tamper('scan_reports', 'report_html_path = $1', 'scan-1', foreign('scans'));

    const forensic = await t.db.pg.query<{ column_name: string; id: string; written_by: string | null }>(sql('forensics', MIGRATION));
    expect(forensic.rows.map((r) => [r.column_name, r.id, r.written_by])).toEqual([
      ['reusable_blocks.recording_path', 'blk-1', t.asha.id],
      ['scan_reports.report_html_path', 'scan-1', t.asha.id],
      ['test_cases.published_snapshot.recording_path', 'tc-1', t.asha.id],
      ['test_cases.published_snapshot.recording_path', 'tc-snap', t.asha.id],
      ['test_cases.recording_path', 'tc-1', t.asha.id],
    ]);

    const stamp = async (table: string, id: string) =>
      (await t.db.pg.query<{ at: string }>(`select updated_at::text as at from public.${table} where id = $1`, [id])).rows[0]!.at;
    const ids: Array<[string, string]> = [
      ['test_cases', 'tc-1'], ['test_cases', 'tc-snap'], ['reusable_blocks', 'blk-1'], ['scan_reports', 'scan-1'],
      ['test_cases', 'tc-ok'], ['reusable_blocks', 'blk-ok'], ['scan_reports', 'scan-ok'],
    ];
    const before = await Promise.all(ids.map(([table, id]) => stamp(table, id)));
    const logBefore = (await t.db.pg.query('select count(*)::int as n from public.activity_log')).rows[0];
    await t.db.pg.query('delete from private.storage_trash');

    await t.db.pg.exec(sql('migrations', MIGRATION));

    const tc = await t.db.pg.query<{ id: string; path: string | null; snap: string | null }>(
      "select id, recording_path as path, published_snapshot ->> 'recording_path' as snap from public.test_cases order by id",
    );
    expect(tc.rows).toEqual([
      { id: 'tc-1', path: null, snap: null },
      { id: 'tc-ok', path: `${t.ws}/test-cases/tc-ok.json`, snap: null },
      { id: 'tc-snap', path: `${t.ws}/test-cases/tc-snap.json`, snap: null },
    ]);
    const blocks = await t.db.pg.query('select id, recording_path, updated_by from public.reusable_blocks order by id');
    expect(blocks.rows).toEqual([
      { id: 'blk-1', recording_path: null, updated_by: t.asha.id },
      { id: 'blk-ok', recording_path: `${t.ws}/blocks/blk-ok.json`, updated_by: t.asha.id },
    ]);
    const scans = await t.db.pg.query('select id, report_path, report_html_path, updated_by from public.scan_reports order by id');
    expect(scans.rows).toEqual([
      { id: 'scan-1', report_path: `${t.ws}/scans/scan-1.json`, report_html_path: null, updated_by: t.asha.id },
      { id: 'scan-ok', report_path: `${t.ws}/scans/scan-ok.json`, report_html_path: null, updated_by: t.asha.id },
    ]);
    expect((await t.db.pg.query(sql('forensics', MIGRATION))).rows).toEqual([]);

    // Cleared rows moved, so computers pull them; valid rows are untouched; nothing was queued for removal or logged.
    const after = await Promise.all(ids.map(([table, id]) => stamp(table, id)));
    expect(after.slice(0, 4).map((at, i) => at !== before[i])).toEqual([true, true, true, true]);
    expect(after.slice(4)).toEqual(before.slice(4));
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
