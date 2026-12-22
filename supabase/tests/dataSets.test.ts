// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await t.rule('approvals_required', 1);
}, 30_000);

const ROWS = [
  { id: 'r1', name: 'Valid PAN', enabled: true, values: { a1: 'ABCDE1234F' } },
  { id: 'r2', name: 'Invalid PAN', enabled: true, values: { a1: 'BAD' }, outcome: { stepId: 's1', assertion: 'text_contains', value: 'Invalid PAN', stopAfter: true } },
];
const CASE = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Case ${id}`, objective: '', preconditions: '', author_checked: true,
  steps: [{ id: 's1', step: 1, action: 'Type the PAN', expected: 'It is accepted' }],
  ...extra,
});
const submit = (user: TestUser, c: Record<string, unknown>) =>
  t.db.as<{ data_sets: unknown }>(user, 'select * from public.submit_test_case($1, $2, $3, $4)', [t.ws, c, { session: { id: c.id }, actions: [], checkpoints: [] }, null]);

describe('test case data sets', () => {
  it('are stored with a submitted test case, and default to an empty list', async () => {
    const [row] = await submit(t.asha, CASE('tc-1', { data_sets: ROWS }));
    expect(row!.data_sets).toEqual(ROWS);
    const [plain] = await submit(t.asha, CASE('tc-2'));
    expect(plain!.data_sets).toEqual([]);
    expect(await t.db.as(t.kiran, "select data_sets from public.test_cases where id = 'tc-1'")).toEqual([{ data_sets: ROWS }]);
  });

  it('are replaced when the test case is submitted again', async () => {
    await submit(t.asha, CASE('tc-1', { data_sets: ROWS }));
    await t.db.as(t.asha, 'select public.withdraw_test_case($1, $2)', [t.ws, 'tc-1']);
    const [row] = await submit(t.asha, CASE('tc-1', { data_sets: [ROWS[0]] }));
    expect(row!.data_sets).toEqual([ROWS[0]]);
  });

  it('must be a list of at most 200 rows', async () => {
    await expect(submit(t.asha, CASE('tc-1', { data_sets: { r1: 1 } }))).rejects.toThrow(/not a list/);
    const many = Array.from({ length: 201 }, (_, i) => ({ id: `r${i}`, name: '', enabled: true, values: {} }));
    await expect(submit(t.asha, CASE('tc-1', { data_sets: many }))).rejects.toThrow(/at most 200 rows/);
  });

  it('are cleared from the tombstone of a deleted test case', async () => {
    await submit(t.asha, CASE('tc-1', { data_sets: ROWS }));
    await t.db.as(t.asha, 'select public.delete_test_case($1, $2)', [t.ws, 'tc-1']);
    expect(await t.db.as(t.ravi, "select data_sets from public.test_cases where id = 'tc-1'")).toEqual([{ data_sets: [] }]);
  });

  it('reach a CI export with the approved test case', async () => {
    await submit(t.asha, CASE('tc-1', { data_sets: ROWS }));
    await t.db.as(t.kiran, 'select public.review_test_case($1, $2, $3, $4)', [t.ws, 'tc-1', 'approve', null]);
    await t.db.as(t.asha, 'insert into public.suites (workspace_id, id, name, base_url, items) values ($1, $2, $3, $4, $5)', [
      t.ws, 'suite-1', 'KYC', 'https://kyc.test', JSON.stringify([{ testCaseId: 'tc-1', order: 0, mode: 'isolated', enabled: true }]),
    ]);
    const [token] = await t.db.trustedFixtureAs<{ token: string }>(t.ravi, 'select * from private.security_original_create_ci_token($1, $2)', [t.ws, 'CI']);
    await t.db.pg.query('set role service_role');
    try {
      const { rows } = await t.db.pg.query<{ r: { suites: Array<{ testCases: Array<{ dataSets: unknown }> }> } }>(
        'select public.ci_suites($1) as r', [createHash('sha256').update(token!.token).digest('hex')],
      );
      expect(rows[0]!.r.suites[0]!.testCases[0]!.dataSets).toEqual(ROWS);
    } finally {
      await t.db.pg.query('reset role');
    }
  });
});
