// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { createSyncEngine, type Row, type TableAdapter } from '../../src/backend/sync';
import { db as local } from '../../src/storage/db';
import { pgliteClient } from './pgliteClient';
import { teamDb } from './team';

/** The extension's sync engine pulling from PGlite, through the same row-level security PostgREST uses. */

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
  await local.open();
  await local.outbox.clear();
  await local.syncCursors.clear();
}, 30_000);

/** Remembers the id of every suite row it is given. */
function collector(): TableAdapter & { seen: Set<string> } {
  const seen = new Set<string>();
  return { table: 'suites', seen, applyRemote: async (rows: Row[]) => { for (const r of rows) seen.add(String(r.id)); } };
}

const addSuites = (from: number, to: number) =>
  t.db.as(t.asha, `insert into public.suites (workspace_id, id, name, base_url, items)
    select $1, 'suite-' || lpad(n::text, 4, '0'), 'Suite ' || n, 'https://shop.test', '[]'::jsonb from generate_series($2::int, $3::int) as n`, [t.ws, from, to]);

describe('pulling many rows written in one statement', () => {
  it('a teammate gets all 600 suites in one pull, though they share one updated_at', async () => {
    await addSuites(1, 600);
    const times = await t.db.pg.query<{ n: number }>('select count(distinct updated_at)::int as n from public.suites');
    expect(times.rows[0]!.n).toBe(1);

    const kiran = collector();
    await createSyncEngine({ client: pgliteClient(t.db, t.kiran), adapters: [kiran] }).pull(t.ws);
    expect(kiran.seen.size).toBe(600);
  });

  it('a later pull gets new rows past more than a page inside the look-back window', async () => {
    await addSuites(1, 600);
    const kiran = collector();
    const engine = createSyncEngine({ client: pgliteClient(t.db, t.kiran), adapters: [kiran] });
    await engine.pull(t.ws);
    await addSuites(601, 610);
    await engine.pull(t.ws);
    expect(kiran.seen.size).toBe(610);
  });

  it('keeps the exact server time as the cursor, microseconds included', async () => {
    await addSuites(1, 3);
    await createSyncEngine({ client: pgliteClient(t.db, t.kiran), adapters: [collector()] }).pull(t.ws);
    const newest = await t.db.pg.query<{ at: string }>("select to_json(max(updated_at)) #>> '{}' as at from public.suites");
    expect((await local.syncCursors.get(`${t.ws}:suites`))?.since).toBe(newest.rows[0]!.at);
  });
});
