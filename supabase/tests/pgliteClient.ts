import type { Row, SyncClient, SyncTable } from '../../src/backend/sync';
import { syncError } from '../../src/backend/syncClient';
import type { TestUser } from './db';
import type { Db } from './team';

/** Dates as the REST API returns them: ISO strings. */
function plain(row: Record<string, unknown>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Date ? v.toISOString() : v;
  return out;
}

/**
 * The extension's sync client, but talking to the PGlite database as one person, through the same row-level
 * security and functions PostgREST would use. Files are kept in memory behind the storage.objects policies.
 */
export function pgliteClient(db: Db, user: TestUser, files = new Map<string, Blob>()): SyncClient & { online: boolean } {
  const client = {
    online: true,
    async call<T>(work: () => Promise<T>): Promise<T> {
      if (!client.online) throw syncError({ message: 'TypeError: Failed to fetch' });
      try {
        return await work();
      } catch (err) {
        const e = err as { code?: string; message: string };
        if (e.code) throw syncError({ code: e.code, message: e.message });
        throw err;
      }
    },

    rpc(fn: string, args: Record<string, unknown>) {
      return client.call(async () => {
        const names = Object.keys(args);
        const sql = `select * from public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})`;
        const rows = await db.as(user, sql, names.map((n) => args[n]));
        const row = rows[0] as Record<string, unknown> | undefined;
        if (!row || Object.values(row).every((v) => v === null || v === '')) return null;
        return plain(row);
      });
    },

    upsert(table: SyncTable, rows: Row[]) {
      return client.call(async () => {
        const out: Row[] = [];
        for (const row of rows) {
          const cols = Object.keys(row);
          const updates = cols.filter((c) => c !== 'workspace_id' && c !== 'id').map((c) => `${c} = excluded.${c}`);
          const sql = `insert into public.${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})
            on conflict (workspace_id, id) do update set ${updates.join(', ')} returning *`;
          const values = cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]));
          out.push(...(await db.as(user, sql, values)).map((r) => plain(r as Record<string, unknown>)));
        }
        return out;
      });
    },

    changes(table: SyncTable, workspaceId: string, since: string | null, limit: number, afterId?: string) {
      return client.call(async () => {
        // Pages by (updated_at, id) like the real client, and returns updated_at with its microseconds, as
        // PostgREST does: the next page starts from that exact value.
        const rows = await db.as<Record<string, unknown> & { updated_at_text: string }>(
          user,
          `select t.*, to_json(t.updated_at) #>> '{}' as updated_at_text from public.${table} t
            where t.workspace_id = $1
              and ($2::timestamptz is null
                or ($4::text is null and t.updated_at >= $2::timestamptz)
                or ($4::text is not null and (t.updated_at, t.id) > ($2::timestamptz, $4::text)))
            order by t.updated_at, t.id limit $3`,
          [workspaceId, since, limit, afterId ?? null],
        );
        return rows.map(({ updated_at_text, ...r }) => ({ ...plain(r), updated_at: updated_at_text }));
      });
    },

    upload(path: string, body: Blob | string) {
      return client.call(async () => {
        await db.as(user, "insert into storage.objects (bucket_id, name) values ('workspace', $1) on conflict (bucket_id, name) do nothing", [path]);
        files.set(path, typeof body === 'string' ? new Blob([body]) : body);
      });
    },

    download(path: string) {
      return client.call(async () => {
        const rows = await db.as(user, "select name from storage.objects where bucket_id = 'workspace' and name = $1", [path]);
        const file = files.get(path);
        if (!rows.length || !file) throw syncError({ message: 'Object not found', status: 400 });
        return file;
      });
    },
  };
  return client;
}
