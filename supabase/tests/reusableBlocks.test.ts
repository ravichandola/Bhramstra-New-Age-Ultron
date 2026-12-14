// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

const block = (over: Record<string, unknown> = {}) => ({
  workspace_id: t.ws, id: 'blk-1', name: 'Sign in',
  steps: [{ id: 's1', step: 1, action: 'Type email', expected: 'Accepted' }],
  recording: { session: { id: 'blk-1', entryRoute: '/login' }, actions: [{ id: 'a1' }], checkpoints: [] },
  revision: 1700, ...over,
});

async function insert(user: TestUser, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  const values = cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]));
  return t.db.as(user, `insert into public.reusable_blocks (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, values);
}

const log = async () => (await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where detail ? 'block' order by id")).map((l) => l.message);

describe('reusable blocks', () => {
  it('members share and change a block; who and when come from the database; strangers see nothing', async () => {
    const [row] = await insert(t.asha, block({ created_by: t.ravi.id }));
    expect(row).toMatchObject({ name: 'Sign in', created_by: t.asha.id, updated_by: t.asha.id });
    await t.db.as(t.kiran, "update public.reusable_blocks set steps = '[]', revision = 1800");
    expect(await t.db.as(t.meera, 'select updated_by, revision::text as revision from public.reusable_blocks')).toEqual([{ updated_by: t.kiran.id, revision: '1800' }]);
    expect(await t.db.as(t.sam, 'select * from public.reusable_blocks')).toEqual([]);
    await expect(insert(t.sam, block({ id: 'x' }))).rejects.toThrow(/row-level security/);
    expect(await log()).toEqual(['Shared the block "Sign in"', 'Changed the steps of the block "Sign in"']);
  });

  it('refuses an empty name, a recording over 256 KB and a file outside the workspace folder', async () => {
    await expect(insert(t.asha, block({ name: '  ' }))).rejects.toThrow(/check constraint/);
    await expect(insert(t.asha, block({ recording: { session: {}, actions: [{ pad: 'x'.repeat(262_200) }], checkpoints: [] } }))).rejects.toThrow(/check constraint/);
    await expect(insert(t.asha, block({ recording: null, recording_path: 'other/blocks/b.json' }))).rejects.toThrow(/check constraint/);
    await insert(t.asha, block({ recording: null, recording_path: `${t.ws}/blocks/blk-1.json` }));
  });

  it('a block a shared test case uses cannot be deleted; an unused one is a tombstone and its file is queued for removal', async () => {
    await insert(t.asha, block({ recording: null, recording_path: `${t.ws}/blocks/blk-1.json` }));
    await t.db.as(t.asha, 'select * from public.submit_test_case($1, $2, $3, $4)', [
      t.ws,
      { id: 'tc-1', title: 'Checkout', objective: '', preconditions: '', steps: [{ id: 'b', step: 1, blockId: 'blk-1', action: 'Run block "Sign in"', expected: 'ok' }], author_checked: true, generated_at: 1 },
      null, null,
    ]);
    await expect(t.db.as(t.kiran, 'update public.reusable_blocks set deleted_at = now()')).rejects.toThrow(/used by the shared test case "Checkout"/);
    await expect(t.db.as(t.ravi, 'delete from public.reusable_blocks')).rejects.toThrow(/permission denied/);

    await t.db.as(t.asha, "select public.delete_test_case($1, 'tc-1')", [t.ws]);
    await t.db.as(t.kiran, 'update public.reusable_blocks set deleted_at = now()');
    const trash = await t.db.pg.query<{ path: string }>('select path from private.storage_trash');
    expect(trash.rows.map((r) => r.path)).toContain(`${t.ws}/blocks/blk-1.json`);
    expect((await log()).at(-1)).toBe('Deleted the block "Sign in"');
  });

  it('old tombstones are purged', async () => {
    await insert(t.asha, block());
    await t.db.pg.query("update public.reusable_blocks set deleted_at = now() - interval '100 days'");
    const [{ n }] = (await t.db.pg.query<{ n: number }>('select private.purge_block_tombstones() as n')).rows as [{ n: number }];
    expect(n).toBe(1);
  });

  it('is published to Realtime', async () => {
    const rows = await t.db.pg.query<{ tablename: string }>("select tablename from pg_publication_tables where pubname = 'supabase_realtime'");
    expect(rows.rows.map((r) => r.tablename)).toContain('reusable_blocks');
  });
});
