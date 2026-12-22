// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
let suiteId: string;
let token: string;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function call<T = unknown>(user: TestUser, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
  const folder = (await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Shop')).id;
  const content = {
    format: 1,
    definition: { method: 'GET', url: 'https://api.test/items', query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } } },
    variables: [],
  };
  const req = (await call<{ id: string }>(t.asha, 'api_create_request', t.ws, folder, 'List', JSON.stringify(content))).id;
  const def = { format: 1, steps: [{ id: 's1', requestId: req, requestRevision: 1, onFail: 'stop' }], data: null };
  suiteId = (await call<{ id: string }>(t.asha, 'api_suite_create', t.ws, 'Smoke', JSON.stringify(def))).id;
  const [row] = await t.db.trustedFixtureAs<{ token: string }>(t.meera, 'select * from private.security_original_create_ci_token($1, $2)', [t.ws, 'GitHub']);
  token = row!.token;
}, 30_000);

afterEach(async () => { await t?.db.pg.close(); });

const summary = (over: Record<string, unknown> = {}) => ({
  reportVersion: 1, tool: { name: 'bhramastra-api', version: '0.1.0' },
  suite: { id: suiteId, name: 'Smoke', revision: 1 }, outcome: 'failed', startedAt: '2027-01-08T09:00:00.000Z', durationMs: 12,
  totals: { rows: 1, steps: 2, passed: 1, failed: 1, errors: 0, unknown: 0, skipped: 0 },
  failures: [{ stepId: 's1', name: 'List', status: 'failed', message: 'status was 500' }], ...over,
});

async function publish(hash: string, body: unknown) {
  await t.db.pg.query('set role service_role');
  try {
    const { rows } = await t.db.pg.query<{ r: unknown }>('select public.ci_publish_api_run($1, $2) as r', [hash, JSON.stringify(body)]);
    return rows[0]!.r;
  } finally {
    await t.db.pg.query('reset role');
  }
}
const log = () => t.db.pg.query<{ message: string; detail: Record<string, unknown> }>(
  "select message, detail from public.activity_log where detail ->> 'event' = 'workbench.ci_run.published'").then((r) => r.rows);

describe('ci_publish_api_run', () => {
  it('stores totals and failing step ids as an activity entry, not the messages', async () => {
    expect(await publish(sha(token), summary())).toEqual({ ok: true });
    const [entry] = await log();
    expect(entry!.message).toBe('CI ran the API suite "Smoke": failed');
    expect(entry!.detail).toMatchObject({ suite: suiteId, outcome: 'failed', failedSteps: ['s1'], totals: { failed: 1, steps: 2 } });
    expect(JSON.stringify(entry)).not.toContain('status was 500');
    const used = await t.db.pg.query<{ last_used_at: string | null }>('select last_used_at from private.ci_tokens');
    expect(used.rows[0]!.last_used_at).not.toBeNull();
  });

  it('returns null for an unknown or revoked token and stores nothing', async () => {
    expect(await publish(sha('bhci_nope'), summary())).toBeNull();
    const [id] = (await t.db.as<{ id: string }>(t.ravi, 'select id from public.list_ci_tokens($1)', [t.ws]));
    await t.db.as(t.ravi, 'select public.revoke_ci_token($1, $2)', [t.ws, id!.id]);
    expect(await publish(sha(token), summary())).toBeNull();
    expect(await log()).toEqual([]);
  });

  it.each([
    ['an unknown field', { headers: [['authorization', 'x']] }, /not allowed/],
    ['a bad outcome', { outcome: 'great' }, /not valid/],
    ['an unknown suite', { suite: { id: '99999999-9999-4999-8999-999999999999', name: 'x', revision: 1 } }, /does not exist/],
    ['too many failures', { failures: Array.from({ length: 51 }, () => ({ stepId: 's' })) }, /not valid/],
  ])('refuses %s', async (_name, over, message) => {
    await expect(publish(sha(token), summary(over))).rejects.toThrow(message);
    expect(await log()).toEqual([]);
  });

  it('refuses when the Workbench is off for the workspace', async () => {
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);
    await expect(publish(sha(token), summary())).rejects.toThrow('API Workbench is disabled');
  });

  it('is callable by the service role only', async () => {
    await expect(t.db.as(t.ravi, 'select public.ci_publish_api_run($1, $2)', ['x', '{}'])).rejects.toThrow(/permission denied/);
    await expect(t.db.as(null, 'select public.ci_publish_api_run($1, $2)', ['x', '{}'])).rejects.toThrow(/permission denied/);
  });
});
