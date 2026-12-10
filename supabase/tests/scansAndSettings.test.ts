// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import type { TestUser } from './db';
import { teamDb } from './team';

let t: Awaited<ReturnType<typeof teamDb>>;

beforeEach(async () => {
  t = await teamDb();
}, 30_000);

async function insert(user: TestUser, table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  const values = cols.map((c) => (row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]));
  return t.db.as(user, `insert into public.${table} (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, values);
}

const scan = (over: Record<string, unknown> = {}) => ({
  workspace_id: t.ws, id: 'scan-1', origin: 'https://shop.test', target: 'https://shop.test/', mode: 'quick', status: 'completed',
  started_at: new Date().toISOString(), summary: { failedChecks: 3 }, issue_count: 3,
  report_path: `${t.ws}/scans/scan-1.json`, report_html_path: `${t.ws}/scans/scan-1.html`, ...over,
});

describe('scan reports', () => {
  it('members share and read a summary row; strangers see nothing', async () => {
    await insert(t.asha, 'scan_reports', scan());
    expect(await t.db.as(t.kiran, 'select origin, issue_count, created_by from public.scan_reports')).toEqual([
      { origin: 'https://shop.test', issue_count: 3, created_by: t.asha.id },
    ]);
    expect(await t.db.as(t.sam, 'select * from public.scan_reports')).toEqual([]);
    await expect(insert(t.sam, 'scan_reports', scan({ id: 'x' }))).rejects.toThrow(/row-level security/);
    const [log] = await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where kind = 'scans'");
    expect(log!.message).toBe('Shared a quick scan of https://shop.test with 3 issues');
  });

  it('a report file must be in the workspace folder', async () => {
    await expect(insert(t.asha, 'scan_reports', scan({ report_path: 'other/scans/x.json' }))).rejects.toThrow(/check constraint/);
  });

  it('only the person who shared it, an admin or the owner deletes it, and its files are queued for removal', async () => {
    await insert(t.asha, 'scan_reports', scan());
    expect(await t.db.as(t.kiran, "update public.scan_reports set deleted_at = now() returning id")).toEqual([]);
    await t.db.as(t.meera, 'update public.scan_reports set deleted_at = now()');
    const trash = await t.db.pg.query<{ path: string }>('select path from private.storage_trash order by path');
    expect(trash.rows.map((r) => r.path)).toEqual([`${t.ws}/scans/scan-1.html`, `${t.ws}/scans/scan-1.json`]);
  });

  it('follows keep_run_days', async () => {
    await insert(t.asha, 'scan_reports', scan({ started_at: new Date(Date.now() - 200 * 86_400_000).toISOString() }));
    await t.db.pg.query('select private.apply_retention()');
    expect(await t.db.as(t.ravi, 'select id from public.scan_reports where deleted_at is null')).toEqual([]);
  });
});

describe('environments and page labels', () => {
  it('are the shared vocabulary of the workspace', async () => {
    await insert(t.asha, 'environments', { workspace_id: t.ws, id: 'staging', label: 'Staging', origin: 'https://staging.shop.test', entry_route: '/' });
    await insert(t.kiran, 'page_labels', { workspace_id: t.ws, id: 'checkout', name: 'Checkout' });
    expect(await t.db.as(t.meera, 'select label from public.environments')).toEqual([{ label: 'Staging' }]);
    expect(await t.db.as(t.meera, 'select name from public.page_labels')).toEqual([{ name: 'Checkout' }]);
    expect(await t.db.as(t.sam, 'select * from public.environments')).toEqual([]);
    expect(await t.db.as(t.sam, 'select * from public.page_labels')).toEqual([]);
    const log = await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where kind = 'settings' order by id");
    expect(log.map((l) => l.message)).toEqual(['Added the environment "Staging"', 'Added the page label "Checkout"']);
  });

  it('refuse an address with credentials and a label that is not lower-case keyed', async () => {
    await expect(insert(t.asha, 'environments', { workspace_id: t.ws, id: 'x', label: 'X', origin: 'https://user:pw@shop.test' })).rejects.toThrow(/check constraint/);
    await expect(insert(t.asha, 'page_labels', { workspace_id: t.ws, id: 'Checkout', name: 'Checkout' })).rejects.toThrow(/check constraint/);
  });

  it('cannot be hard-deleted; removing is a tombstone', async () => {
    await insert(t.asha, 'page_labels', { workspace_id: t.ws, id: 'checkout', name: 'Checkout' });
    await expect(t.db.as(t.ravi, 'delete from public.page_labels')).rejects.toThrow(/permission denied/);
    await t.db.as(t.kiran, 'update public.page_labels set deleted_at = now()');
    const [log] = await t.db.as<{ message: string }>(t.ravi, "select message from public.activity_log where kind = 'settings' order by id desc limit 1");
    expect(log!.message).toBe('Removed the page label "Checkout"');
  });
});
