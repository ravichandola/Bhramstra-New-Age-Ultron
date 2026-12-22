// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
let suite: string;

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}
/** Calls a function as the service role (the worker). */
async function svc<T = unknown>(fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  await t.db.pg.query('reset role');
  await t.db.pg.query('set role service_role');
  try {
    return (await t.db.pg.query<{ out: T }>(`select public.${fn}(${params}) as out`, args)).rows[0]!.out;
  } finally {
    await t.db.pg.query('reset role');
  }
}
const sql = async (q: string, a: unknown[] = []) => (await t.db.pg.query(q, a)).rows as Record<string, any>[];

interface Claimed { jobId: string; runId: string; attempt: number; steps: unknown[]; resume: unknown[] }
const start = (u: TestUser, key: string, runner = 'cloud', revision = 1) =>
  call<{ id: string; deduplicated: boolean; state: string }>(u, 'api_run_start', t.ws, suite, revision, null, runner, key);

beforeEach(async () => {
  // Historical migration contract: these success paths precede the security release gate.
  // securityFoundation.test.ts exercises current API denial and upgrade of already queued jobs.
  t = await teamDb({ throughMigration: '20270109090000_api_artifacts_created_at.sql' });
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
  const folder = (await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Shop')).id;
  const content = { format: 1, definition: { method: 'GET', url: 'https://api.test/x', query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5000, headersMs: 15000, totalMs: 30000 } } }, variables: [] };
  const req = (await call<{ id: string }>(t.asha, 'api_create_request', t.ws, folder, 'List', JSON.stringify(content))).id;
  const def = { format: 1, steps: [{ id: 's1', requestId: req, requestRevision: 1, onFail: 'stop' }], data: null };
  suite = (await call<{ id: string }>(t.asha, 'api_suite_create', t.ws, 'Smoke', JSON.stringify(def))).id;
  await call(t.kiran, 'api_suite_approve', t.ws, suite, 1);
}, 30_000);
afterEach(async () => { await t?.db.pg.close(); });

describe('historical pre-security runs: access', () => {
  it('refuses outsiders and signed-out callers, and is off with the switch', async () => {
    const run = await start(t.asha, 'k1');
    const calls: ((u: TestUser | null) => Promise<unknown>)[] = [
      (u) => start(u as TestUser, 'x'),
      (u) => call(u, 'api_run_list', t.ws),
      (u) => call(u, 'api_run_open', t.ws, run.id),
      (u) => call(u, 'api_run_events_after', t.ws, run.id, 0),
      (u) => call(u, 'api_run_cancel', t.ws, run.id),
      (u) => call(u, 'api_run_compare', t.ws, run.id),
      (u) => call(u, 'api_schedule_list', t.ws),
    ];
    for (const run1 of calls) {
      await expect(run1(t.sam)).rejects.toThrow(/not a member/);
      await expect(run1(null)).rejects.toThrow(/permission denied|Sign in/);
    }
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(call(t.asha, 'api_run_list', t.ws)).rejects.toThrow(/disabled/);
  });

  it('keeps the tables out of reach and the worker functions away from people', async () => {
    await start(t.asha, 'k1');
    for (const table of ['api_runs', 'api_run_steps', 'api_run_events', 'api_jobs', 'api_schedules', 'api_assertion_results', 'api_artifacts']) {
      await expect(t.db.as(t.asha, `select * from private.${table}`)).rejects.toThrow(/permission denied/);
    }
    await expect(call(t.asha, 'api_cloud_job_claim', 'w1')).rejects.toThrow(/permission denied/);
    await expect(call(t.asha, 'api_schedule_tick')).rejects.toThrow(/permission denied/);
  });

  it('lets every role start a run and schedules need suite.write', async () => {
    for (const [i, u] of [t.ravi, t.kiran, t.meera, t.asha].entries()) expect((await start(u, `r${i}`)).state).toBe('queued');
    expect((await call<unknown[]>(t.kiran, 'api_run_list', t.ws)).length).toBe(4);
  });
});

describe('historical pre-security runs: start and idempotency', () => {
  it('makes one run for a double click', async () => {
    const [a, b] = await Promise.all([start(t.asha, 'same'), start(t.asha, 'same')]);
    expect(a.id).toBe(b.id);
    expect([a.deduplicated, b.deduplicated].filter(Boolean).length).toBe(1);
    expect(await sql('select count(*)::int as n from private.api_runs')).toEqual([{ n: 1 }]);
    expect(await sql('select count(*)::int as n from private.api_jobs')).toEqual([{ n: 1 }]);
    expect((await start(t.kiran, 'same')).id).not.toBe(a.id);
  });

  it('runs only the approved revision in the cloud, any revision on the Computer', async () => {
    const def = (await call<{ definition: { steps: { onFail: string }[] } }>(t.asha, 'api_suite_open', t.ws, suite)).definition;
    def.steps[0]!.onFail = 'continue';
    await call(t.asha, 'api_suite_save', t.ws, suite, JSON.stringify(def), 1);
    await expect(start(t.asha, 'c2', 'cloud', 2)).rejects.toThrow(/approved revision/);
    expect((await start(t.asha, 'l2', 'local', 2)).state).toBe('queued');
    await expect(start(t.asha, 'c9', 'cloud', 9)).rejects.toThrow(/does not exist/);
  });

  it('logs ids only in the activity log', async () => {
    const run = await start(t.asha, 'k1');
    const rows = await sql("select message, detail from public.activity_log where detail ->> 'event' = 'workbench.run.started'");
    expect(rows.length).toBe(1);
    expect(Object.keys(rows[0]!.detail).sort()).toEqual(['event', 'revision', 'run', 'runner', 'suite']);
    expect(rows[0]!.detail.run).toBe(run.id);
  });
});

describe('queue: claim, lease and fencing', () => {
  it('gives a job to exactly one of two workers claiming at once', async () => {
    await start(t.asha, 'k1');
    const [a, b] = await Promise.all([svc<Claimed | null>('api_cloud_job_claim', 'w1'), svc<Claimed | null>('api_cloud_job_claim', 'w2')]);
    expect([a, b].filter(Boolean).length).toBe(1);
    expect((a ?? b)!.attempt).toBe(1);
    expect(await svc('api_cloud_job_claim', 'w3')).toBeNull();
  });

  it('does not claim for a workspace with the switch off, nor a local job as cloud', async () => {
    await start(t.asha, 'k1', 'local');
    expect(await svc('api_cloud_job_claim', 'w1')).toBeNull();
    await start(t.asha, 'k2');
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    expect(await svc('api_cloud_job_claim', 'w1')).toBeNull();
  });

  it('puts an expired lease back, and rejects the stale worker afterwards', async () => {
    await start(t.asha, 'k1');
    const first = (await svc<Claimed>('api_cloud_job_claim', 'w1'))!;
    expect(await svc('api_cloud_job_heartbeat', first.jobId, 1)).toMatchObject({ cancelRequested: false });
    await sql("update private.api_jobs set lease_until = now() - interval '1 second'");
    await expect(svc('api_cloud_job_record', first.jobId, 1, JSON.stringify({}))).rejects.toThrow(/no longer yours/);
    const second = (await svc<Claimed>('api_cloud_job_claim', 'w2'))!;
    expect(second.jobId).toBe(first.jobId);
    expect(second.attempt).toBe(2);
    const stale = JSON.stringify({ steps: [{ step: 's1', outcome: 'response', status: 200, verdict: 'passed' }] });
    await expect(svc('api_cloud_job_record', first.jobId, 1, stale)).rejects.toThrow(/no longer yours/);
    await expect(svc('api_cloud_job_heartbeat', first.jobId, 1)).rejects.toThrow(/no longer yours/);
    await expect(svc('api_cloud_job_finish', first.jobId, 1, 'passed', null, null)).rejects.toThrow(/no longer yours/);
    expect(await sql('select count(*)::int as n from private.api_run_steps')).toEqual([{ n: 0 }]);
    await svc('api_cloud_job_record', second.jobId, 2, stale);
    expect(await sql('select count(*)::int as n from private.api_run_steps')).toEqual([{ n: 1 }]);
  });

  it('fails the run after three lost leases', async () => {
    const run = await start(t.asha, 'k1');
    for (let i = 0; i < 3; i++) {
      expect(await svc('api_cloud_job_claim', 'w')).not.toBeNull();
      await sql("update private.api_jobs set lease_until = now() - interval '1 second'");
    }
    expect(await svc('api_cloud_job_claim', 'w')).toBeNull();
    expect(await sql('select state, verdict from private.api_runs where id = $1', [run.id])).toEqual([{ state: 'failed', verdict: 'needs_attention' }]);
  });

  it('hands a restarted worker what earlier attempts did', async () => {
    await start(t.asha, 'k1');
    const first = (await svc<Claimed>('api_cloud_job_claim', 'w1'))!;
    await svc('api_cloud_job_record', first.jobId, 1, JSON.stringify({ steps: [{ step: 's1', outcome: 'pending', sent: true }] }));
    await sql("update private.api_jobs set lease_until = now() - interval '1 second'");
    const second = (await svc<Claimed>('api_cloud_job_claim', 'w2'))!;
    expect(second.resume).toEqual([{ rowIndex: 0, step: 's1', outcome: 'pending', sent: true }]);
  });

  it('keeps a finished step as it was', async () => {
    await start(t.asha, 'k1');
    const j = (await svc<Claimed>('api_cloud_job_claim', 'w1'))!;
    const rec = (outcome: string, status: number) => svc('api_cloud_job_record', j.jobId, 1, JSON.stringify({ steps: [{ step: 's1', outcome, status, sent: true }] }));
    await rec('pending', 0 || 200);
    await rec('unknown', 200);
    await rec('response', 200);
    expect(await sql('select outcome from private.api_run_steps')).toEqual([{ outcome: 'unknown' }]);
  });

  it('lets a person claim only their own local job', async () => {
    await start(t.asha, 'k1', 'local');
    expect(await call(t.kiran, 'api_local_job_claim', t.ws, 'ext')).toBeNull();
    const mine = await call<Claimed>(t.asha, 'api_local_job_claim', t.ws, 'ext');
    expect(mine.attempt).toBe(1);
    await expect(call(t.kiran, 'api_local_job_heartbeat', t.ws, mine.jobId, 1)).rejects.toThrow(/no longer yours/);
    await call(t.asha, 'api_local_job_heartbeat', t.ws, mine.jobId, 1);
    await call(t.asha, 'api_local_job_finish', t.ws, mine.jobId, 1, 'passed', null, null);
    expect(await sql('select state, verdict from private.api_runs')).toEqual([{ state: 'completed', verdict: 'passed' }]);
  });
});

describe('historical pre-security runs: events, cancel and compare', () => {
  it('reads events after a sequence number and keeps order', async () => {
    const run = await start(t.asha, 'k1');
    const j = (await svc<Claimed>('api_cloud_job_claim', 'w1'))!;
    await svc('api_cloud_job_record', j.jobId, 1, JSON.stringify({ events: [
      { type: 'row_started', data: { row: 0 } }, { type: 'step_started', data: { step: 's1' } }] }));
    const all = await call<{ events: { seq: number; type: string }[] }>(t.kiran, 'api_run_events_after', t.ws, run.id, 0);
    expect(all.events.map((e) => [e.seq, e.type])).toEqual([[1, 'run_queued'], [2, 'run_started'], [3, 'row_started'], [4, 'step_started']]);
    const rest = await call<{ events: { seq: number }[]; run: { lastEventSeq: number } }>(t.kiran, 'api_run_events_after', t.ws, run.id, 3);
    expect(rest.events.map((e) => e.seq)).toEqual([4]);
    expect(rest.run.lastEventSeq).toBe(4);
  });

  it('refuses event data that carries content', async () => {
    await start(t.asha, 'k1');
    const j = (await svc<Claimed>('api_cloud_job_claim', 'w1'))!;
    for (const data of [{ body: 'canary-secret' }, { headers: [] }, { x: { Authorization: 'a' } }, { url: 'https://x' }]) {
      await expect(svc('api_cloud_job_record', j.jobId, 1, JSON.stringify({ events: [{ type: 'step_finished', data }] }))).rejects.toThrow();
    }
    await expect(svc('api_cloud_job_record', j.jobId, 1, JSON.stringify({ events: [{ type: 'made_up', data: {} }] }))).rejects.toThrow();
  });

  it('cancels a queued run at once, and asks a running one to stop', async () => {
    const queued = await start(t.asha, 'k1');
    const out = await call<{ state: string; verdict: string; cancelSent: boolean }>(t.asha, 'api_run_cancel', t.ws, queued.id);
    expect(out).toMatchObject({ state: 'cancelled', verdict: 'cancelled', cancelSent: false });
    expect(await svc('api_cloud_job_claim', 'w1')).toBeNull();

    const run = await start(t.asha, 'k2');
    const j = (await svc<Claimed>('api_cloud_job_claim', 'w1'))!;
    await call(t.kiran, 'api_run_cancel', t.ws, run.id);
    expect(await svc('api_cloud_job_heartbeat', j.jobId, 1)).toMatchObject({ cancelRequested: true });
    const done = await svc<{ state: string; cancelSent: boolean }>('api_cloud_job_finish', j.jobId, 1, 'cancelled', null, true);
    expect(done).toMatchObject({ state: 'cancelled', cancelSent: true });
  });

  it('compares with the last passing run of the same revisions', async () => {
    const finish = async (key: string, status: number, verdict: string) => {
      const run = await start(t.asha, key);
      const j = (await svc<Claimed>('api_cloud_job_claim', 'w'))!;
      await svc('api_cloud_job_record', j.jobId, 1, JSON.stringify({
        steps: [{ step: 's1', outcome: 'response', status, durationMs: 10, verdict, bodyHash: `h${status}` }],
        assertions: [{ step: 's1', index: 0, verdict: status === 200 ? 'passed' : 'failed', actual: String(status) }] }));
      await svc('api_cloud_job_finish', j.jobId, 1, verdict, null, null);
      return run.id;
    };
    await finish('a', 200, 'passed');
    const bad = await finish('b', 500, 'failed');
    const cmp = await call<{ baseline: { id: string }; differences: { step: string; status: number[]; assertions: string[] }[] }>(t.asha, 'api_run_compare', t.ws, bad);
    expect(cmp.baseline).not.toBeNull();
    expect(cmp.differences).toHaveLength(1);
    expect(cmp.differences[0]).toMatchObject({ step: 's1', status: [200, 500], assertions: ['passed', 'failed'] });
    const first = (await call<{ id: string }[]>(t.asha, 'api_run_list', t.ws)).at(-1)!.id;
    expect((await call<{ baseline: unknown }>(t.asha, 'api_run_compare', t.ws, first)).baseline).toBeNull();
    const open = await call<{ steps: unknown[]; assertions: unknown[] }>(t.asha, 'api_run_open', t.ws, bad);
    expect([open.steps.length, open.assertions.length]).toEqual([1, 1]);
  });
});

describe('schedules', () => {
  const create = (u: TestUser, minutes = 15) => call<{ id: string }>(u, 'api_schedule_create', t.ws, suite, null, minutes);

  it('needs an approved suite, a 5 minute minimum and suite.write', async () => {
    await expect(create(t.asha, 4)).rejects.toThrow(/5 minutes/);
    const def = (await call<{ definition: unknown }>(t.asha, 'api_suite_open', t.ws, suite)).definition;
    const other = (await call<{ id: string }>(t.asha, 'api_suite_create', t.ws, 'Draft', JSON.stringify(def))).id;
    await expect(call(t.asha, 'api_schedule_create', t.ws, other, null, 10)).rejects.toThrow(/approved/);
    expect((await create(t.asha, 5)).id).toBeTruthy();
    expect((await call<unknown[]>(t.kiran, 'api_schedule_list', t.ws)).length).toBe(1);
  });

  it('runs a due schedule once, even when many windows were missed', async () => {
    const s = await create(t.asha, 10);
    expect(await svc('api_schedule_tick')).toBe(0);
    await sql("update private.api_schedules set next_run_at = now() - interval '95 minutes'");
    expect(await svc('api_schedule_tick')).toBe(1);
    expect(await svc('api_schedule_tick')).toBe(0);
    expect(await sql('select trigger, runner, suite_revision from private.api_runs')).toEqual([{ trigger: 'schedule', runner: 'cloud', suite_revision: 1 }]);
    const [row] = await sql('select next_run_at > now() as later, next_run_at <= now() + interval \'10 minutes\' as soon from private.api_schedules where id = $1', [s.id]);
    expect(row).toEqual({ later: true, soon: true });
  });

  it('switches a schedule off when its suite is no longer approved', async () => {
    await create(t.asha);
    await sql('update private.api_suites set approved_revision = null');
    await sql("update private.api_schedules set next_run_at = now() - interval '1 minute'");
    expect(await svc('api_schedule_tick')).toBe(0);
    expect(await sql('select enabled from private.api_schedules')).toEqual([{ enabled: false }]);
    await expect(call(t.asha, 'api_schedule_set_enabled', t.ws, (await sql('select id from private.api_schedules'))[0]!.id, true)).rejects.toThrow(/approved/);
  });
});
