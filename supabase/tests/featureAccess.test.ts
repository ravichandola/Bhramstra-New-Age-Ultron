// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { FEATURES } from '../../src/shared/featureCatalog';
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
    await set(t.ravi, t.asha, 'metrics', false);
    expect(await mine(t.asha)).toEqual(['metrics', 'scan']);
    expect(await mine(t.kiran)).toEqual([]);
    await set(t.ravi, t.asha, 'scan', true);
    expect(await mine(t.asha)).toEqual(['metrics']);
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

describe('feature ids', () => {
  it('accepts every feature in the catalog, so the catalog and the database stay in step', async () => {
    for (const { id } of FEATURES) await set(t.meera, t.asha, id, false);
    expect(await mine(t.asha)).toEqual(FEATURES.map((f) => f.id).sort());
  });

  it('has no id that the catalog does not have', async () => {
    const { rows } = await t.db.pg.query<{ id: string }>('select id from private.features order by id');
    expect(rows.map((r) => r.id)).toEqual(FEATURES.map((f) => f.id).sort());
  });

  it('refuses an id that is not a feature, switching off or on, and stores and logs nothing', async () => {
    const logged = async () => (await t.db.as<{ n: number }>(t.ravi, "select count(*)::int as n from public.activity_log where workspace_id = $1", [t.ws]))[0]!.n;
    const before = await logged();
    await expect(set(t.ravi, t.asha, 'teleport', false)).rejects.toThrow(/not a feature/);
    await expect(set(t.ravi, t.asha, 'teleport', true)).rejects.toThrow(/not a feature/);
    await expect(set(t.ravi, t.asha, 'Scan', false)).rejects.toThrow(/not a feature/);
    expect(await mine(t.asha)).toEqual([]);
    expect(await logged()).toBe(before);
  });
});
