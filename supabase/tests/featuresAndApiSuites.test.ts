// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;
beforeEach(async () => {
  t = await teamDb();
}, 30_000);

const set = (by: TestUser, of: TestUser, feature: string, enabled: boolean) =>
  t.db.as(by, 'select public.set_feature($1, $2, $3, $4)', [t.ws, of.id, feature, enabled]);
const mine = async (user: TestUser) => (await t.db.as<{ f: string[] }>(user, 'select public.my_features($1) as f', [t.ws]))[0]!.f;

describe('features per person', () => {
  it('are switched off and on by the owner and admins, for one person', async () => {
    await set(t.meera, t.asha, 'scan', false);
    await set(t.ravi, t.asha, 'apiImport', false);
    expect(await mine(t.asha)).toEqual(['apiImport', 'scan']);
    expect(await mine(t.kiran)).toEqual([]);
    await set(t.ravi, t.asha, 'scan', true);
    expect(await mine(t.asha)).toEqual(['apiImport']);
  });

  it('cannot be changed by others, and only the owner changes the owner', async () => {
    await expect(set(t.asha, t.kiran, 'scan', false)).rejects.toThrow();
    await expect(set(t.kiran, t.asha, 'scan', false)).rejects.toThrow();
    await expect(set(t.meera, t.ravi, 'scan', false)).rejects.toThrow(/Only the owner/);
    await expect(set(t.ravi, t.sam, 'scan', false)).rejects.toThrow(/not a member/);
    await expect(t.db.as(t.sam, 'select public.my_features($1)', [t.ws])).rejects.toThrow();
    await expect(t.db.as(t.asha, 'select public.feature_access($1)', [t.ws])).rejects.toThrow();
  });
});

describe('shared API suites', () => {
  const save = (by: TestUser, name = 'Shop') => t.db.as(by, 'select public.save_api_suite($1, $2, $3, $4)', [t.ws, 's1', name, JSON.stringify({ id: 's1', items: [] })]);
  const list = async (user: TestUser) => (await t.db.as<{ s: Array<{ name: string; runs: Array<Record<string, unknown>> }> }>(user, 'select public.api_suites($1) as s', [t.ws]))[0]!.s;

  it('are read by members, with their runs', async () => {
    await save(t.asha);
    await t.db.as(t.kiran, 'select public.record_api_run($1, $2, $3)', [t.ws, 's1', JSON.stringify([{ title: 'a', verdict: 'passed' }, { title: 'b', verdict: 'failed' }])]);
    const [suite] = await list(t.kiran);
    expect(suite!.runs[0]).toMatchObject({ passed: 1, failed: 1, failures: ['b'], by: 'Kiran Shah' });
    await expect(list(t.sam)).rejects.toThrow();
  });

  it('are replaced only by their sharer or an admin, and refused when the feature is off', async () => {
    await save(t.asha);
    await expect(save(t.kiran, 'Mine')).rejects.toThrow(/Someone else/);
    await save(t.meera, 'Renamed');
    await set(t.ravi, t.asha, 'apiSuites', false);
    await expect(list(t.asha)).rejects.toThrow(/switched off/);
    await expect(save(t.asha)).rejects.toThrow(/switched off/);
  });
});

describe('API runs asked for in the console', () => {
  const save = () => t.db.as(t.asha, 'select public.save_api_suite($1, $2, $3, $4)', [t.ws, 's1', 'Shop', JSON.stringify({ id: 's1', items: [] })]);
  const ask = (by: TestUser, writes = false) => t.db.as(by, 'select public.request_api_run($1, $2, $3)', [t.ws, 's1', writes]);
  const claim = async (user: TestUser, kinds?: string) =>
    (await t.db.as<{ j: Record<string, unknown> | null }>(user, kinds ? `select public.claim_run_request($1, ${kinds}) as j` : 'select public.claim_run_request($1) as j', [t.ws]))[0]!.j;

  it('are given only to the person who asked, and only to an extension that knows API runs', async () => {
    await save();
    await ask(t.asha, true);
    expect(await claim(t.kiran, "array['ui','api']")).toBeNull();
    expect(await claim(t.asha)).toBeNull();
    expect(await claim(t.asha, "array['ui','api']")).toMatchObject({ kind: 'api', suiteId: 's1', allowWrites: true });
  });

  it('need a shared suite, one at a time, with the feature on', async () => {
    await expect(ask(t.asha)).rejects.toThrow(/no longer shared/);
    await save();
    await ask(t.asha);
    await expect(ask(t.asha)).rejects.toThrow(/already/);
    await set(t.ravi, t.kiran, 'apiSuites', false);
    await expect(ask(t.kiran)).rejects.toThrow(/switched off/);
    await expect(ask(t.sam)).rejects.toThrow();
  });
});
