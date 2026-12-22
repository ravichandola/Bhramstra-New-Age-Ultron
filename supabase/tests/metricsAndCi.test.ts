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

const CASE = (id: string) => ({
  id,
  title: `Case ${id}`,
  objective: 'Check out',
  preconditions: '',
  steps: [{ id: 's1', step: 1, action: 'Click Pay', expected: 'The receipt shows' }],
  author_checked: true,
});

async function submit(user: TestUser, id: string, recording: unknown = { session: { id }, actions: [], checkpoints: [] }) {
  await t.db.as(user, 'select public.submit_test_case($1, $2, $3, $4)', [t.ws, CASE(id), recording, null]);
}
async function approve(id: string) {
  await t.db.as(t.kiran, 'select public.review_test_case($1, $2, $3, $4)', [t.ws, id, 'approve', null]);
}
const vitals = (user: TestUser, id: string, list: unknown) =>
  t.db.as<{ n: number }>(user, 'select public.record_test_case_vitals($1, $2, $3) as n', [t.ws, id, JSON.stringify(list)]);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

describe('Web Vitals from shared test cases', () => {
  it('the author records them, a resubmit replaces them, and members read the 75th percentile', async () => {
    await submit(t.asha, 'tc-1');
    await submit(t.asha, 'tc-2');
    const lcp = (value: number, rating = 'good') => ({ page: '/checkout', metric: 'LCP', value, rating });
    expect(await vitals(t.asha, 'tc-1', [lcp(9000, 'poor')])).toEqual([{ n: 1 }]);
    expect(await vitals(t.asha, 'tc-1', [lcp(1000), lcp(2000), { page: '/cart', metric: 'CLS', value: 0.02, rating: 'good' }])).toEqual([{ n: 3 }]);
    await vitals(t.asha, 'tc-2', [lcp(3000, 'needs-improvement'), lcp(4000, 'poor')]);

    const rows = await t.db.as<{ page: string; metric: string; samples: number; p75: number; good_share: number; test_cases: number }>(
      t.kiran, 'select * from public.team_metrics($1)', [t.ws]);
    expect(rows).toEqual([
      { page: '/cart', metric: 'CLS', samples: 1, p75: 0.02, good_share: 1, test_cases: 1 },
      { page: '/checkout', metric: 'LCP', samples: 4, p75: 3250, good_share: 0.5, test_cases: 2 },
    ]);
    expect(await t.db.as(t.sam, 'select * from public.test_case_vitals')).toEqual([]);
    await expect(t.db.as(t.sam, 'select * from public.team_metrics($1)', [t.ws])).rejects.toThrow('You are not a member of this workspace.');
  });

  it('only the author sends them, for a shared test case, and bad values are refused in plain words', async () => {
    await submit(t.asha, 'tc-1');
    const ok = [{ page: '/', metric: 'INP', value: 120, rating: 'good' }];
    await expect(vitals(t.kiran, 'tc-1', ok)).rejects.toThrow('Only the author of a test case sends its Web Vitals.');
    await expect(vitals(t.asha, 'nope', ok)).rejects.toThrow('This test case is not shared in this workspace. Submit it first.');
    await expect(vitals(t.asha, 'tc-1', [{ page: '/', metric: 'FID', value: 1, rating: 'good' }])).rejects.toThrow(/Some Web Vitals were not valid/);
    await expect(vitals(t.asha, 'tc-1', [{ page: '/', metric: 'LCP', value: 'fast', rating: 'good' }])).rejects.toThrow(/Some Web Vitals were not valid/);
    await expect(vitals(t.asha, 'tc-1', Array.from({ length: 201 }, () => ok[0]))).rejects.toThrow('Send at most 200 Web Vitals for one test case.');
    await expect(t.db.as(t.asha, "insert into public.test_case_vitals (workspace_id, test_case_id, page, metric, value, rating) values ($1, 'tc-1', '/', 'LCP', 1, 'good')", [t.ws]))
      .rejects.toThrow(/permission denied/);
    // A refused list leaves the earlier one in place.
    await vitals(t.asha, 'tc-1', ok);
    await expect(vitals(t.asha, 'tc-1', [...ok, { page: '/', metric: 'LCP', value: -1, rating: 'good' }])).rejects.toThrow(/not valid/);
    expect(await t.db.as(t.asha, 'select metric from public.test_case_vitals')).toEqual([{ metric: 'INP' }]);
  });

  it('a deleted test case no longer counts', async () => {
    await submit(t.asha, 'tc-1');
    await vitals(t.asha, 'tc-1', [{ page: '/', metric: 'LCP', value: 1000, rating: 'good' }]);
    await t.db.as(t.ravi, 'select public.delete_test_case($1, $2)', [t.ws, 'tc-1']);
    expect(await t.db.as(t.ravi, 'select * from public.team_metrics($1)', [t.ws])).toEqual([]);
  });
});

describe('preexisting CI tokens (trusted issuer fixture; public issuance is tested in securityFoundation)', () => {
  async function create(user: TestUser, name = 'GitHub Actions') {
    const [row] = await t.db.trustedFixtureAs<{ id: string; token: string }>(user, 'select * from private.security_original_create_ci_token($1, $2)', [t.ws, name]);
    return row!;
  }
  async function pull(token: string) {
    await t.db.pg.query('set role service_role');
    try {
      const { rows } = await t.db.pg.query<{ r: unknown }>('select public.ci_suites($1) as r', [sha(token)]);
      return rows[0]!.r as null | { workspace: { name: string }; suites: Array<{ name: string; testCases: Array<{ id: string; mode: string; recording: unknown }> }> };
    } finally {
      await t.db.pg.query('reset role');
    }
  }

  it('preexisting fixture tokens keep only a hash and safe metadata', async () => {
    const { id, token } = await create(t.meera);
    expect(token).toMatch(/^bhci_[0-9a-f]{64}$/);
    const stored = await t.db.pg.query<{ token_hash: string; hint: string }>('select token_hash, hint from private.ci_tokens where id = $1', [id]);
    expect(stored.rows[0]).toEqual({ token_hash: sha(token), hint: token.slice(0, 10) });
    const listed = await t.db.as<Record<string, unknown>>(t.ravi, 'select * from public.list_ci_tokens($1)', [t.ws]);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ name: 'GitHub Actions', hint: token.slice(0, 10), created_by_name: 'Meera Iyer', revoked_at: null });
    expect(JSON.stringify(listed)).not.toContain(token);
    const [log] = await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where kind = 'ci'");
    expect(log!.message).toBe('Created the CI token GitHub Actions');
  });

  it('testers, reviewers and strangers cannot create, list or read tokens', async () => {
    await expect(create(t.kiran)).rejects.toThrow('Your role in this workspace cannot do that.');
    await expect(create(t.asha)).rejects.toThrow('Your role in this workspace cannot do that.');
    await expect(create(t.sam)).rejects.toThrow('You are not a member of this workspace.');
    await expect(t.db.as(t.asha, 'select * from public.list_ci_tokens($1)', [t.ws])).rejects.toThrow('Your role in this workspace cannot do that.');
    await create(t.ravi);
    await expect(t.db.as(t.ravi, 'select * from private.ci_tokens')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.ravi, 'select public.ci_suites($1)', ['x'])).rejects.toThrow(/permission denied/);
    await expect(t.db.as(null, 'select public.ci_suites($1)', ['x'])).rejects.toThrow(/permission denied/);
    await expect(create(t.ravi, '  ')).rejects.toThrow(/Give the token a name/);
  });

  it('returns the approved test cases of each suite, in order, for a valid token only', async () => {
    await submit(t.asha, 'tc-1');
    await submit(t.asha, 'tc-2');
    await submit(t.asha, 'tc-3');
    await approve('tc-1');
    await approve('tc-3');
    await t.db.as(t.asha, 'insert into public.suites (workspace_id, id, name, base_url, items) values ($1, $2, $3, $4, $5)', [
      t.ws, 'suite-1', 'Checkout', 'https://shop.test', JSON.stringify([
        { testCaseId: 'tc-3', order: 0, mode: 'regression', enabled: true },
        { testCaseId: 'tc-2', order: 1, mode: 'regression', enabled: true },
        { testCaseId: 'tc-1', order: 2, mode: 'regression', enabled: true },
      ]),
    ]);
    const { token } = await create(t.ravi);
    const result = await pull(token);
    expect(result!.workspace.name).toBe('Acme QA');
    expect(result!.suites).toHaveLength(1);
    expect(result!.suites[0]!.testCases.map((c) => c.id)).toEqual(['tc-3', 'tc-1']);
    expect(result!.suites[0]!.testCases[0]).toMatchObject({ mode: 'regression', recording: { session: { id: 'tc-3' } } });
    expect(await pull('bhci_wrong')).toBeNull();
    const used = await t.db.as<{ last_used_at: string | null }>(t.ravi, 'select last_used_at from public.list_ci_tokens($1)', [t.ws]);
    expect(used[0]!.last_used_at).not.toBeNull();
  });

  it('a revoked token stops working at once', async () => {
    const { id, token } = await create(t.ravi);
    expect(await pull(token)).not.toBeNull();
    await expect(t.db.as(t.asha, 'select public.revoke_ci_token($1, $2)', [t.ws, id])).rejects.toThrow('Your role in this workspace cannot do that.');
    await t.db.as(t.meera, 'select public.revoke_ci_token($1, $2)', [t.ws, id]);
    expect(await pull(token)).toBeNull();
    await expect(t.db.as(t.meera, 'select public.revoke_ci_token($1, $2)', [t.ws, id])).rejects.toThrow('This CI token does not exist or was already revoked.');
    const [log] = await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where kind = 'ci' order by created_at desc, id desc limit 1");
    expect(log!.message).toBe('Revoked the CI token GitHub Actions');
  });

  it('a workspace keeps at most 20 active tokens', async () => {
    for (let i = 0; i < 20; i += 1) await create(t.ravi, `Job ${i}`);
    await expect(create(t.ravi)).rejects.toThrow('This workspace has 20 CI tokens. Revoke one you no longer use first.');
  });
});
