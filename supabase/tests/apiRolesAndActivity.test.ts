// @vitest-environment node
import { WORKBENCH_ACTIONS, WORKBENCH_ROLES, WORKBENCH_ROLE_MATRIX } from '@bhramastra/api-contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = true where workspace_id = $1', [t.ws]);
}, 30_000);

afterEach(async () => {
  await t?.db.pg.close();
});

async function call<T = unknown>(user: TestUser | null, fn: string, ...args: unknown[]): Promise<T> {
  const params = args.map((_, i) => `$${i + 1}`).join(', ');
  const [row] = await t.db.as<{ out: T }>(user, `select public.${fn}(${params}) as out`, args);
  return row!.out;
}

describe('Workbench roles matrix & activity log (WB-ACC-02, WB-ACC-03)', () => {
  it('matches packages/api-contracts WORKBENCH_ROLE_MATRIX for every role and action', async () => {
    for (const action of WORKBENCH_ACTIONS) {
      for (const role of WORKBENCH_ROLES) {
        const [{ allowed }] = (await t.db.pg.query<{ allowed: boolean }>(
          'select private.api_role_allows($1::public.workspace_role, $2::text) as allowed',
          [role, action],
        )).rows;
        expect(allowed, `${role} → ${action}`).toBe(WORKBENCH_ROLE_MATRIX[action].includes(role));
      }
    }
  });

  it('writes structured workbench.* activity entries without leaking request content (canary test)', async () => {
    const urlCanary = 'https://canary.example.test/secret-endpoint';
    const headerCanary = 'header-canary-xyz';
    const bodyCanary = 'body-canary-12345';
    const varCanary = 'var-canary-999';

    const folder = await call<{ id: string }>(t.asha, 'api_create_folder', t.ws, null, 'Billing');
    const created = await call<{ id: string }>(
      t.asha,
      'api_create_request',
      t.ws,
      folder.id,
      'Charge card',
      JSON.stringify({
        format: 1,
        definition: {
          method: 'POST',
          url: urlCanary,
          query: [],
          headers: [{ key: 'X-Custom', value: headerCanary, enabled: true }],
          auth: { type: 'none' },
          body: { kind: 'raw', mime: 'application/json', text: JSON.stringify({ note: bodyCanary }) },
          settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
        },
        variables: [{ key: 'tenant', value: varCanary }],
      }),
    );
    await call(t.kiran, 'api_move_request', t.ws, created.id, folder.id);
    await call(t.meera, 'api_delete_request', t.ws, created.id);
    await t.db.as(t.ravi, 'update public.workspace_settings set api_workbench = false where workspace_id = $1', [t.ws]);

    const rows = (await t.db.as<{ message: string; detail: Record<string, unknown> }>(
      t.ravi,
      "select message, detail from public.activity_log where kind = 'workbench' order by id",
    ));
    const events = rows.map((r) => r.detail.event);
    expect(events).toEqual([
      'workbench.settings.updated',
      'workbench.collection.created',
      'workbench.request.created',
      'workbench.request.moved',
      'workbench.request.deleted',
      'workbench.settings.updated',
    ]);

    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain(urlCanary);
    expect(serialized).not.toContain(headerCanary);
    expect(serialized).not.toContain(bodyCanary);
    expect(serialized).not.toContain(varCanary);
  });
});
