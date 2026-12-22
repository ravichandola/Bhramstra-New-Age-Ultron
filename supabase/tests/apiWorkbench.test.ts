// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await t.db.pg.exec(`
    create function public.test_workbench_access(
      p_workspace uuid,
      p_roles public.workspace_role[] default array['owner', 'admin', 'tester']::public.workspace_role[]
    ) returns boolean
    language plpgsql stable security definer set search_path = '' as $$
    begin
      perform private.require_api_workbench(p_workspace, p_roles);
      return true;
    end $$;
    revoke all on function public.test_workbench_access(uuid, public.workspace_role[]) from public;
    grant execute on function public.test_workbench_access(uuid, public.workspace_role[]) to authenticated;
  `);
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

const read = (user: TestUser, workspace = t.ws) =>
  t.db.as(user, 'select api_workbench from public.workspace_settings where workspace_id = $1', [workspace]);
const toggle = (user: TestUser | null, enabled: boolean, workspace = t.ws) =>
  t.db.as(user, 'update public.workspace_settings set api_workbench = $1 where workspace_id = $2 returning api_workbench', [enabled, workspace]);
const checkAccess = (user: TestUser | null, workspace = t.ws) =>
  t.db.as(user, 'select public.test_workbench_access($1) as allowed', [workspace]);

describe('Workbench workspace gate (WB-ACC-01)', () => {
  it('defaults off and checks the current setting on each call', async () => {
    expect(await read(t.ravi)).toEqual([{ api_workbench: false }]);
    await expect(checkAccess(t.ravi)).rejects.toThrow(/Workbench is disabled/);
    expect(await toggle(t.meera, true)).toEqual([{ api_workbench: true }]);
    expect(await checkAccess(t.asha)).toEqual([{ allowed: true }]);
    expect(await toggle(t.ravi, false)).toEqual([{ api_workbench: false }]);
    await expect(checkAccess(t.asha)).rejects.toThrow(/Workbench is disabled/);
  });

  it('checks membership and the operation role before revealing gate state', async () => {
    expect(await read(t.sam)).toEqual([]);
    expect(await toggle(t.kiran, true)).toEqual([]);
    expect(await toggle(t.asha, true)).toEqual([]);
    expect(await toggle(t.sam, true)).toEqual([]);
    await expect(toggle(null, true)).rejects.toThrow(/permission denied/);
    await expect(checkAccess(t.sam)).rejects.toThrow(/not a member/);
    await expect(checkAccess(t.kiran)).rejects.toThrow(/role in this workspace/);
    await expect(checkAccess(null)).rejects.toThrow(/permission denied/);
    await expect(t.db.as(t.ravi, "select private.require_api_workbench($1, array['owner']::public.workspace_role[])", [t.ws]))
      .rejects.toThrow(/permission denied/);
  });

  it('keeps workspaces independent even for the same owner', async () => {
    const [other] = await t.db.as<{ id: string }>(t.ravi, "select public.create_workspace('Other QA') as id");
    if (!other) throw new Error('Expected another workspace');
    await toggle(t.ravi, true, other.id);
    expect(await checkAccess(t.ravi, other.id)).toEqual([{ allowed: true }]);
    await expect(checkAccess(t.ravi)).rejects.toThrow(/Workbench is disabled/);
    expect(await toggle(t.meera, false, other.id)).toEqual([]);
    await expect(checkAccess(t.meera, other.id)).rejects.toThrow(/not a member/);
  });

  it('denies access if the operation supplies a null role list or a nonmatching list with null entries', async () => {
    await toggle(t.ravi, true);
    for (const roles of [null, '{owner,NULL}']) {
      await expect(t.db.as(t.asha, 'select public.test_workbench_access($1, $2)', [t.ws, roles]))
        .rejects.toThrow(/role in this workspace/);
    }
  });

  it('audits actual setting changes once with the actor (WB-ACC-03)', async () => {
    await toggle(t.meera, true);
    await toggle(t.meera, true);
    await toggle(t.ravi, false);
    const entries = await t.db.as(t.ravi, `
      select actor_id, detail->>'enabled' as enabled
      from public.activity_log
      where kind = 'workbench' and detail->>'event' = 'workbench.settings.updated'
        and detail->'fields' @> '["api_workbench"]'::jsonb
      order by id
    `);
    expect(entries).toEqual([
      { actor_id: t.meera.id, enabled: 'true' },
      { actor_id: t.ravi.id, enabled: 'false' },
    ]);
  });
});
