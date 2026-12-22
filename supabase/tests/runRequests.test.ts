// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

/** The queue between the Admin Console and the extension: who may ask, who may pick up, and how a run ends. */

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'insert into public.suites (workspace_id, id, name, items) values ($1, $2, $3, $4)', [
    t.ws, 's1', 'Checkout', JSON.stringify([{ testCaseId: 'tc-1', order: 0, mode: 'isolated', enabled: true }]),
  ]);
}, 30_000);

const request = async (user: TestUser, ids: string[] | null = null) =>
  (await t.db.as<{ id: string }>(user, 'select public.request_suite_run($1, $2, $3) as id', [t.ws, 's1', ids && JSON.stringify(ids)]))[0]!.id;
const claim = async (user: TestUser) =>
  (await t.db.as<{ job: { id: string; suiteId: string; testCaseIds: string[] | null } | null }>(user, 'select public.claim_run_request($1) as job', [t.ws]))[0]!.job;
const queue = async (user: TestUser) =>
  (await t.db.as<{ q: { runnerSeenSecondsAgo: number | null; requests: Array<Record<string, unknown>> } }>(user, 'select public.run_queue($1) as q', [t.ws]))[0]!.q;
const progress = async (user: TestUser, id: string) =>
  (await t.db.as<{ cancel: boolean }>(user, 'select public.update_run_request($1, $2, 1, 3) as cancel', [t.ws, id]))[0]!.cancel;

describe('run requests', () => {
  it('runs from queued to finished on the computer of the person who asked', async () => {
    const id = await request(t.asha, ['tc-1']);
    expect((await queue(t.asha)).runnerSeenSecondsAgo).toBeNull();
    expect(await claim(t.asha)).toMatchObject({ id, suiteId: 's1', testCaseIds: ['tc-1'] });
    expect(await progress(t.asha, id)).toBe(false);
    await t.db.as(t.asha, "select public.finish_run_request($1, $2, 'finished', 'run-9')", [t.ws, id]);
    const after = await queue(t.asha);
    expect(after.runnerSeenSecondsAgo).toBeLessThan(5);
    expect(after.requests[0]).toMatchObject({ status: 'finished', suiteName: 'Checkout', runId: 'run-9', done: 3, total: 3 });
  });

  it('never hands a request to anyone else, and shows it to nobody else', async () => {
    const id = await request(t.asha);
    expect(await claim(t.ravi)).toBeNull();
    expect(await claim(t.kiran)).toBeNull();
    expect((await queue(t.ravi)).requests).toEqual([]);
    await t.db.as(t.ravi, 'select public.cancel_run_request($1, $2)', [t.ws, id]);
    expect((await queue(t.asha)).requests[0]).toMatchObject({ status: 'queued' });
  });

  it('refuses people outside the workspace and direct table access', async () => {
    await expect(request(t.sam)).rejects.toThrow(/not a member/);
    await expect(claim(t.sam)).rejects.toThrow(/not a member/);
    await expect(t.db.as(t.ravi, 'select * from private.run_requests')).rejects.toThrow(/permission denied/);
    await expect(t.db.as(null, 'select public.run_queue($1)', [t.ws])).rejects.toThrow(/permission denied/);
  });

  it('refuses a suite or a test case that is not there, and a second run of the same suite', async () => {
    await expect(t.db.as(t.asha, "select public.request_suite_run($1, 'nope')", [t.ws])).rejects.toThrow(/no longer shared/);
    await expect(request(t.asha, ['other'])).rejects.toThrow(/not in this suite/);
    await request(t.asha);
    await expect(request(t.asha)).rejects.toThrow(/already have a run/);
  });

  it('keeps how many tests run at once, from 1 to 8', async () => {
    await t.db.as(t.asha, "select public.request_suite_run($1, 's1', null, 4)", [t.ws]);
    expect(await claim(t.asha)).toMatchObject({ suiteId: 's1', workers: 4 });
    await expect(t.db.as(t.asha, "select public.request_suite_run($1, 's1', null, 20)", [t.ws])).rejects.toThrow(/Between 1 and 8/);
  });

  it('can have its options migration run again, over an earlier version of it', async () => {
    await t.db.pg.exec(`
      alter table private.run_requests add column suite_kind text not null default 'automation';
      create function public.request_suite_run(p_workspace uuid, p_suite_id text, p_test_case_ids jsonb default null,
        p_kind text default 'automation', p_workers integer default 1) returns uuid language sql as 'select null::uuid';
    `);
    await t.db.pg.exec(readFileSync(join(import.meta.dirname, '..', 'migrations', '20261220090000_run_options.sql'), 'utf8'));
    await request(t.asha);
    expect(await claim(t.asha)).toMatchObject({ suiteId: 's1', workers: 1 });
  });

  it('cancels a waiting run at once and asks a running one to stop', async () => {
    const waiting = await request(t.asha);
    await t.db.as(t.asha, 'select public.cancel_run_request($1, $2)', [t.ws, waiting]);
    expect(await claim(t.asha)).toBeNull();

    const running = await request(t.asha);
    await claim(t.asha);
    await t.db.as(t.asha, 'select public.cancel_run_request($1, $2)', [t.ws, running]);
    expect((await queue(t.asha)).requests[0]).toMatchObject({ status: 'running', cancelRequested: true });
    expect(await progress(t.asha, running)).toBe(true);
  });

  it('closes a run whose side panel went away', async () => {
    const id = await request(t.asha);
    await claim(t.asha);
    await t.db.pg.query("update private.run_requests set heartbeat_at = now() - interval '3 minutes' where id = $1", [id]);
    expect((await queue(t.asha)).requests[0]).toMatchObject({ status: 'error', message: expect.stringMatching(/Lost contact/) });
    expect(await progress(t.asha, id)).toBe(true);
  });
});
