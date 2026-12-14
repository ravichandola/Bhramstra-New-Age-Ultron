// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

const CASE = {
  id: 'session-1',
  title: 'Sign in with email',
  objective: 'A person signs in',
  preconditions: 'An account exists',
  steps: [{ id: 's1', step: 1, action: 'Click Sign in', expected: 'The dashboard opens' }],
  author_checked: true,
  generated_at: 1765360000000,
};
const RECORDING = { session: { id: 'session-1' }, actions: [{ id: 'a1' }], checkpoints: [] };

interface Row {
  status: string;
  author_name: string | null;
  reviewer_name: string | null;
  review_comment: string | null;
  round: number;
  approvals: Array<{ name: string }>;
  recording: unknown;
  recording_path: string | null;
  deleted_at: string | null;
}

async function submit(user: TestUser, extra: Partial<typeof CASE> = {}, recording: unknown = RECORDING, path: string | null = null) {
  const [row] = await t.db.as<Row>(user, 'select * from public.submit_test_case($1, $2, $3, $4)', [
    t.ws, { ...CASE, ...extra }, recording, path,
  ]);
  return row!;
}

async function review(user: TestUser, decision: string, comment: string | null = null, id = CASE.id) {
  const [row] = await t.db.as<Row>(user, 'select * from public.review_test_case($1, $2, $3, $4)', [t.ws, id, decision, comment]);
  return row!;
}

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

describe('submitting', () => {
  it('shares the test case with members only, with the real author', async () => {
    const row = await submit(t.asha);
    expect(row).toMatchObject({ status: 'submitted', author_name: 'Asha Rao', round: 1, recording: RECORDING });
    expect(await t.db.as(t.kiran, 'select title, status from public.test_cases')).toEqual([{ title: CASE.title, status: 'submitted' }]);
    expect(await t.db.as(t.sam, 'select * from public.test_cases')).toEqual([]);
    expect(await t.db.as(t.sam, 'select * from public.test_case_reviews')).toEqual([]);
    await expect(t.db.as(null, 'select * from public.test_cases')).rejects.toThrow(/permission denied/);
  });

  it('is refused for a non-member', async () => {
    await expect(submit(t.sam)).rejects.toThrow(/not a member/);
  });

  it('cannot be written to directly, only through the functions', async () => {
    await expect(
      t.db.as(t.asha, "insert into public.test_cases (workspace_id, id, title, status) values ($1, 'x', 'x', 'approved')", [t.ws]),
    ).rejects.toThrow(/permission denied/);
    await submit(t.asha);
    await expect(t.db.as(t.kiran, "update public.test_cases set status = 'approved'")).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.ravi, 'delete from public.test_cases')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.ravi, 'delete from public.test_case_reviews')).rejects.toThrow(/permission denied/);
  });

  it('needs a summary and at least one step', async () => {
    await expect(submit(t.asha, { title: '  ' })).rejects.toThrow(/Write a summary/);
    await expect(submit(t.asha, { steps: [] })).rejects.toThrow(/at least one step/);
  });

  it('cannot be submitted twice while waiting, nor after it is authorized', async () => {
    await submit(t.asha);
    await expect(submit(t.asha)).rejects.toThrow(/already waiting for review/);
    await review(t.kiran, 'approve');
    await expect(submit(t.asha)).rejects.toThrow(/already authorized/);
  });

  it('leaves the recording off when the workspace does not attach recordings', async () => {
    await t.rule('attach_recording', false);
    const row = await submit(t.asha);
    expect(row.recording).toBeNull();
  });

  it('refuses an inline recording over 256 KB and takes a file path in the workspace folder instead', async () => {
    const big = { session: { id: 'x' }, actions: [{ id: 'a', label: 'x'.repeat(270_000) }], checkpoints: [] };
    await expect(submit(t.asha, {}, big)).rejects.toThrow(/too large/);
    await expect(submit(t.asha, {}, null, 'other-workspace/test-cases/session-1.json')).rejects.toThrow(/not in this workspace/);
    const row = await submit(t.asha, {}, null, `${t.ws}/test-cases/session-1.json`);
    expect(row).toMatchObject({ recording: null, recording_path: `${t.ws}/test-cases/session-1.json` });
  });

  it('is authorized at once when the workspace needs no approvals', async () => {
    await t.rule('approvals_required', 0);
    expect((await submit(t.asha)).status).toBe('approved');
  });
});

describe('reviewing', () => {
  beforeEach(async () => {
    await submit(t.asha);
  });

  it('a reviewer authorizes on another account', async () => {
    const row = await review(t.kiran, 'approve');
    expect(row).toMatchObject({ status: 'approved', reviewer_name: 'Kiran Shah' });
    const history = await t.db.as(t.asha, 'select action, actor_name from public.test_case_reviews order by id');
    expect(history).toEqual([
      { action: 'submitted', actor_name: 'Asha Rao' },
      { action: 'approved', actor_name: 'Kiran Shah' },
    ]);
  });

  it('a tester cannot approve, reject or send back', async () => {
    const user = await t.db.addUser('Tara Tester', 'tara@acme.in');
    await t.join(user, 'tester');
    await expect(review(user, 'approve')).rejects.toThrow(/Only reviewers, admins and the owner/);
    await expect(review(user, 'reject', 'no')).rejects.toThrow(/Only reviewers/);
  });

  it('a non-member cannot review', async () => {
    await expect(review(t.sam, 'approve')).rejects.toThrow(/not a member/);
  });

  it('the author cannot approve their own test case unless the workspace allows it', async () => {
    await submit(t.kiran, { id: 'session-2' });
    await expect(review(t.kiran, 'approve', null, 'session-2')).rejects.toThrow(/someone else must authorize/);
    await t.rule('allow_self_approval', true);
    expect((await review(t.kiran, 'approve', null, 'session-2')).status).toBe('approved');
  });

  it('two approvals from two different people when the workspace asks for two', async () => {
    await t.rule('approvals_required', 2);
    const first = await review(t.kiran, 'approve');
    expect(first.status).toBe('submitted');
    expect(first.approvals.map((a) => a.name)).toEqual(['Kiran Shah']);
    await expect(review(t.kiran, 'approve')).rejects.toThrow(/already authorized this test case/);
    const second = await review(t.meera, 'approve');
    expect(second).toMatchObject({ status: 'approved', reviewer_name: 'Kiran Shah and Meera Iyer' });
  });

  it('rejecting and sending back need a comment', async () => {
    await expect(review(t.kiran, 'reject', '  ')).rejects.toThrow(/Say what needs fixing/);
    await expect(review(t.kiran, 'send_back')).rejects.toThrow(/Say what needs fixing/);
    await expect(review(t.kiran, 'maybe')).rejects.toThrow(/Choose approve, reject or send back/);
  });

  it('send back returns it to the author, who fixes and submits it again in a new round', async () => {
    const back = await review(t.kiran, 'send_back', 'Step 1 expects the wrong page');
    expect(back).toMatchObject({ status: 'draft', review_comment: 'Step 1 expects the wrong page' });
    await expect(review(t.meera, 'approve')).rejects.toThrow(/no longer waiting for review: it was sent back/);
    const again = await submit(t.asha, { title: 'Sign in with email (fixed)' });
    expect(again).toMatchObject({ status: 'submitted', round: 2, review_comment: null });
    expect((await review(t.meera, 'approve')).status).toBe('approved');
  });

  it('follows the status order: a decided test case cannot be decided again', async () => {
    await review(t.kiran, 'reject', 'Not a real journey');
    await expect(review(t.meera, 'approve')).rejects.toThrow(/it was rejected/);
    // A rejected case can be fixed and submitted again.
    expect((await submit(t.asha)).status).toBe('submitted');
  });

  it('only the author or an admin submits it again', async () => {
    await review(t.kiran, 'send_back', 'Fix step 1');
    await expect(submit(t.kiran)).rejects.toThrow(/Only the person who submitted/);
    expect((await submit(t.meera)).status).toBe('submitted');
  });

  it('logs every step for admins', async () => {
    await review(t.kiran, 'send_back', 'Fix step 1');
    await submit(t.asha);
    await review(t.kiran, 'approve');
    const log = await t.db.as<{ kind: string; message: string }>(
      t.ravi, "select kind, message from public.activity_log where kind = 'test_cases' order by id",
    );
    expect(log.map((l) => l.message)).toEqual([
      'Submitted "Sign in with email" for review',
      'Sent back "Sign in with email"',
      'Submitted "Sign in with email" for review',
      'Authorized "Sign in with email"',
    ]);
  });
});

describe('withdrawing and deleting', () => {
  beforeEach(async () => {
    await submit(t.asha);
  });

  it('the author withdraws; someone else cannot', async () => {
    await expect(t.db.as(t.kiran, 'select public.withdraw_test_case($1, $2)', [t.ws, CASE.id])).rejects.toThrow(/Only the person who submitted/);
    const [row] = await t.db.as<{ status: string }>(t.asha, 'select (public.withdraw_test_case($1, $2)).status', [t.ws, CASE.id]);
    expect(row!.status).toBe('draft');
  });

  it('a delete leaves an empty tombstone that members still see', async () => {
    await expect(t.db.as(t.kiran, 'select public.delete_test_case($1, $2)', [t.ws, CASE.id])).rejects.toThrow(/Only the person who submitted/);
    await t.db.as(t.asha, 'select public.delete_test_case($1, $2)', [t.ws, CASE.id]);
    const [row] = await t.db.as<Row & { steps: unknown[] }>(t.kiran, 'select * from public.test_cases');
    expect(row!.deleted_at).not.toBeNull();
    expect(row!.steps).toEqual([]);
    expect(row!.recording).toBeNull();
    await expect(review(t.kiran, 'approve')).rejects.toThrow(/was deleted/);
  });

  it('an admin may delete anyone\'s test case', async () => {
    await t.db.as(t.meera, 'select public.delete_test_case($1, $2)', [t.ws, CASE.id]);
    const [row] = await t.db.as<Row>(t.meera, 'select deleted_at from public.test_cases');
    expect(row!.deleted_at).not.toBeNull();
  });

  it('the same id in another workspace is a different test case', async () => {
    const [other] = await t.db.as<{ id: string }>(t.sam, "select public.create_workspace('Elsewhere') as id");
    await t.db.as(t.sam, 'select * from public.submit_test_case($1, $2)', [other!.id, CASE]);
    expect(await t.db.as(t.kiran, 'select count(*)::int as n from public.test_cases')).toEqual([{ n: 1 }]);
    expect(await t.db.as(t.sam, 'select count(*)::int as n from public.test_cases')).toEqual([{ n: 1 }]);
  });
});

describe('the updated_at clock', () => {
  it('moves forward on every change so other computers pull it', async () => {
    const first = await submit(t.asha);
    await t.db.pg.query("update public.test_cases set updated_at = updated_at - interval '1 hour'");
    await review(t.kiran, 'approve');
    const [row] = await t.db.as<{ fresh: boolean }>(t.asha, "select updated_at > now() - interval '1 minute' as fresh from public.test_cases");
    expect(first).toBeTruthy();
    expect(row!.fresh).toBe(true);
  });
});

describe('recording files', () => {
  async function put(user: TestUser, name: string) {
    return t.db.as(user, "insert into storage.objects (bucket_id, name) values ('workspace', $1) returning name", [name]);
  }

  it('members add and read files in their workspace folder; others see nothing', async () => {
    await put(t.asha, `${t.ws}/test-cases/session-1.json`);
    expect(await t.db.as(t.kiran, 'select name from storage.objects')).toEqual([{ name: `${t.ws}/test-cases/session-1.json` }]);
    expect(await t.db.as(t.sam, 'select name from storage.objects')).toEqual([]);
    await expect(put(t.sam, `${t.ws}/test-cases/evil.json`)).rejects.toThrow(/row-level security/);
    await expect(put(t.asha, 'not-a-workspace/x.json')).rejects.toThrow(/row-level security/);
  });

  it('only the uploader, an admin or the owner removes a file', async () => {
    await put(t.asha, `${t.ws}/test-cases/session-1.json`);
    expect(await t.db.as(t.kiran, 'delete from storage.objects returning name')).toEqual([]);
    expect(await t.db.as(t.meera, 'delete from storage.objects returning name')).toHaveLength(1);
  });

  it('the bucket is private', async () => {
    const [bucket] = await t.db.pg.query<{ public: boolean }>("select public from storage.buckets where id = 'workspace'").then((r) => r.rows);
    expect(bucket!.public).toBe(false);
  });
});

describe('live updates', () => {
  it('test cases are published to Realtime', async () => {
    const rows = await t.db.pg.query<{ tablename: string }>(
      "select tablename from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'test_cases'",
    );
    expect(rows.rows).toHaveLength(1);
  });
});

describe('submitting a shared draft', () => {
  it('is refused when it was edited on the web since, so the web edits are kept', async () => {
    const [shared] = await t.db.as<{ revision: number }>(t.asha, 'select * from public.share_test_case_draft($1, $2)', [t.ws, CASE]);
    await t.db.as(t.asha, 'select public.save_test_case_draft($1, $2, $3, $4)', [t.ws, CASE.id, { title: 'Web title' }, shared!.revision]);
    await expect(submit(t.asha, { expected_revision: shared!.revision } as Partial<typeof CASE>)).rejects.toThrow(/updated by someone else/);
    expect(await submit(t.asha, { expected_revision: shared!.revision + 1 } as Partial<typeof CASE>)).toMatchObject({ status: 'submitted' });
  });
});
