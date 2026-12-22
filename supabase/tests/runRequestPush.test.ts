// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

/** Push for the run queue: what the trigger sends, and who may hear it or be present on it. */

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'insert into public.suites (workspace_id, id, name, items) values ($1, $2, $3, $4)', [
    t.ws, 's1', 'Checkout', JSON.stringify([{ testCaseId: 'tc-1', order: 0, mode: 'isolated', enabled: true }]),
  ]);
}, 30_000);

const topicOf = (user: TestUser) => `runs:${t.ws}:${user.id}`;
const request = async (user: TestUser) =>
  (await t.db.as<{ id: string }>(user, 'select public.request_suite_run($1, $2) as id', [t.ws, 's1']))[0]!.id;
const cancel = (user: TestUser, id: string) => t.db.as(user, 'select public.cancel_run_request($1, $2)', [t.ws, id]);

/** Every broadcast sent so far, read past row-level security. */
const sent = async () => {
  await t.db.pg.query('reset role');
  return (await t.db.pg.query<{ topic: string; event: string; payload: Record<string, unknown>; private: boolean }>(
    "select topic, event, payload, private from realtime.messages where extension = 'broadcast' order by inserted_at",
  )).rows;
};

/** What this person hears after joining the topic, as Realtime asks the policies. */
const hears = async (user: TestUser | null, topic: string) => {
  await t.db.pg.query("select set_config('realtime.topic', $1, false)", [topic]);
  return (await t.db.as<{ n: number }>(user, 'select count(*)::int as n from realtime.messages where topic = $1', [topic]))[0]!.n;
};

/** Whether this person may track presence on the topic. */
const canBePresent = async (user: TestUser, topic: string, extension = 'presence') => {
  await t.db.pg.query("select set_config('realtime.topic', $1, false)", [topic]);
  try {
    await t.db.as(user, 'insert into realtime.messages (topic, extension) values ($1, $2)', [topic, extension]);
    return true;
  } catch (err) {
    if (/row-level security/.test(String(err))) return false;
    throw err;
  }
};

describe('run request push', () => {
  it('sends the ids of a queued run on the private topic of the person who asked, and nothing else', async () => {
    const id = await request(t.asha);
    expect(await sent()).toEqual([{ topic: topicOf(t.asha), event: 'run_request', payload: { kind: 'queued', id }, private: true }]);
  });

  it('sends a cancel once, and nothing for claims, progress or the end', async () => {
    const id = await request(t.asha);
    await t.db.as(t.asha, 'select public.claim_run_request($1)', [t.ws]);
    await t.db.as(t.asha, 'select public.update_run_request($1, $2, 1, 3)', [t.ws, id]);
    await cancel(t.asha, id);
    await cancel(t.asha, id);
    await t.db.as(t.asha, "select public.finish_run_request($1, $2, 'cancelled')", [t.ws, id]);
    expect((await sent()).map((m) => m.payload)).toEqual([{ kind: 'queued', id }, { kind: 'cancel', id }]);
  });

  it('sends nothing when a waiting request is cancelled: there is no run to stop', async () => {
    const id = await request(t.asha);
    await cancel(t.asha, id);
    expect((await sent()).map((m) => m.payload)).toEqual([{ kind: 'queued', id }]);
  });

  it('lets the person hear their own topic', async () => {
    await request(t.asha);
    expect(await hears(t.asha, topicOf(t.asha))).toBe(1);
  });

  it('lets nobody else hear it: another member, the owner, a non-member or an anonymous caller', async () => {
    await request(t.asha);
    expect(await hears(t.ravi, topicOf(t.asha))).toBe(0);
    expect(await hears(t.kiran, topicOf(t.asha))).toBe(0);
    expect(await hears(t.sam, topicOf(t.asha))).toBe(0);
    await expect(hears(null, topicOf(t.asha))).rejects.toThrow(/permission denied/);
  });

  it('lets a person who left the workspace hear nothing more', async () => {
    await request(t.asha);
    await t.db.pg.query('reset role');
    await t.db.pg.query('delete from public.workspace_members where workspace_id = $1 and user_id = $2', [t.ws, t.asha.id]);
    expect(await hears(t.asha, topicOf(t.asha))).toBe(0);
  });

  it('refuses topics that are not a run queue, or are malformed', async () => {
    await request(t.asha);
    expect(await hears(t.asha, `runs:${t.ws}`)).toBe(0);
    expect(await hears(t.asha, `runs:${t.ws}:${t.asha.id}:extra`)).toBe(0);
    expect(await hears(t.asha, `runs:${'z'.repeat(36)}:${t.asha.id}`)).toBe(0);
    expect(await hears(t.asha, `tests:${t.ws}:${t.asha.id}`)).toBe(0);
    expect(t.ws).toMatch(/[a-f]/); // a random uuid, so the uppercase topic below differs
    expect(await hears(t.asha, `runs:${t.ws.toUpperCase()}:${t.asha.id}`)).toBe(0);
  });

  it('lets the person be present on their own topic, and nobody broadcast on it from a client', async () => {
    expect(await canBePresent(t.asha, topicOf(t.asha))).toBe(true);
    expect(await canBePresent(t.ravi, topicOf(t.asha))).toBe(false);
    expect(await canBePresent(t.sam, `runs:${t.ws}:${t.sam.id}`)).toBe(false);
    expect(await canBePresent(t.asha, topicOf(t.asha), 'broadcast')).toBe(false);
  });

  it('still queues and cancels when Realtime fails', async () => {
    await t.db.pg.query('reset role');
    await t.db.pg.query("create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language plpgsql as $$ begin raise exception 'realtime down'; end $$");
    const id = await request(t.asha);
    await cancel(t.asha, id);
    const [q] = await t.db.as<{ q: { requests: Array<{ status: string }> } }>(t.asha, 'select public.run_queue($1) as q', [t.ws]);
    expect(q!.q.requests[0]!.status).toBe('cancelled');
  });
});
