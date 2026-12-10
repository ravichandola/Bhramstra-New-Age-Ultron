import { buildScanReport, buildScanReportHtml, buildScanReportJson } from '../scan/report';
import type { ScanRun } from '../scan/contracts';
import { db, type SharedSetting } from '../storage/db';
import type { TargetApp } from '../types/session';
import { enqueueShared, shareTarget } from './shareTarget';
import type { Row, TableAdapter } from './sync';

/**
 * Phase 4: environments and page labels shared per workspace, and finished scans shared as a report.
 * The theme, the last environment picked and the current page stay on each computer.
 */

export const pageKey = (name: string) => name.trim().toLowerCase().slice(0, 120);
const safe = (id: string) => id.replace(/[^A-Za-z0-9._-]/g, '_');

export async function sharedEnvironments(workspaceId: string): Promise<TargetApp[]> {
  const rows = await db.sharedSettings.where('workspaceId').equals(workspaceId).filter((s) => s.kind === 'environment').toArray();
  return rows.map((s) => ({ id: s.id, ...(s.value as { label: string; origin: string; entryRoute: string }) }));
}

export async function sharedPages(workspaceId: string): Promise<string[]> {
  const rows = await db.sharedSettings.where('workspaceId').equals(workspaceId).filter((s) => s.kind === 'page').toArray();
  return rows.map((s) => (s.value as { name: string }).name);
}

/** Adds (or removes) an environment for the open workspace. Returns false when no workspace is open. */
export async function shareEnvironment(env: TargetApp, removed = false): Promise<boolean> {
  const target = shareTarget();
  if (!target) return false;
  const key: [string, string, string] = [target.workspaceId, 'environment', env.id];
  if (removed) await db.sharedSettings.delete(key);
  else await db.sharedSettings.put({ workspaceId: target.workspaceId, kind: 'environment', id: env.id, value: { label: env.label, origin: env.origin, entryRoute: env.entryRoute } });
  await enqueueShared({
    table: 'environments',
    key: env.id,
    op: removed ? 'tombstone' : 'upsert',
    payload: { workspace_id: target.workspaceId, id: env.id, label: env.label, origin: env.origin, entry_route: env.entryRoute, deleted_at: removed ? new Date().toISOString() : null },
  });
  return true;
}

export async function sharePage(name: string, removed = false): Promise<boolean> {
  const target = shareTarget();
  const id = pageKey(name);
  if (!target || !id) return false;
  const key: [string, string, string] = [target.workspaceId, 'page', id];
  if (removed) await db.sharedSettings.delete(key);
  else await db.sharedSettings.put({ workspaceId: target.workspaceId, kind: 'page', id, value: { name: name.trim() } });
  await enqueueShared({
    table: 'page_labels',
    key: id,
    op: removed ? 'tombstone' : 'upsert',
    payload: { workspace_id: target.workspaceId, id, name: name.trim(), deleted_at: removed ? new Date().toISOString() : null },
  });
  return true;
}

function settingAdapter(table: 'environments' | 'page_labels', afterApply: () => Promise<void>): TableAdapter {
  const kind: SharedSetting['kind'] = table === 'environments' ? 'environment' : 'page';
  return {
    table,
    async applyRemote(rows: Row[], ctx) {
      for (const row of rows) {
        const id = String(row.id);
        if (ctx.pending.has(id)) continue;
        const key: [string, string, string] = [ctx.workspaceId, kind, id];
        if (row.deleted_at) {
          await db.sharedSettings.delete(key);
          continue;
        }
        await db.sharedSettings.put({
          workspaceId: ctx.workspaceId,
          kind,
          id,
          value: kind === 'environment'
            ? { label: String(row.label), origin: String(row.origin), entryRoute: String(row.entry_route ?? '/') }
            : { name: String(row.name) },
        });
      }
      if (rows.length) await afterApply();
    },
    async onRejected() {
      await afterApply();
    },
  };
}

/** Where a shared scan's files go. */
export function scanReportPaths(workspaceId: string, runId: string) {
  return { json: `${workspaceId}/scans/${safe(runId)}.json`, html: `${workspaceId}/scans/${safe(runId)}.html` };
}

/** Queue a finished scan for the open workspace. The run is already sanitized when it is stored. */
export async function shareScan(run: ScanRun): Promise<boolean> {
  const target = shareTarget();
  if (!target) return false;
  await enqueueShared({ table: 'scan_reports', key: run.runId, op: 'upsert', payload: run });
  return true;
}

/** Uploads the report files, then the summary row. Only this computer has a scan, so nothing is pulled. */
function scanAdapter(): TableAdapter {
  return {
    table: 'scan_reports',
    pull: false,
    async pushBatch(client, entries) {
      const rows: Row[] = [];
      for (const entry of entries) {
        const run = entry.payload as ScanRun;
        const report = buildScanReport(run);
        const paths = scanReportPaths(entry.workspaceId, run.runId);
        await client.upload(paths.json, new Blob([buildScanReportJson(report)], { type: 'application/json' }), 'application/json');
        await client.upload(paths.html, new Blob([buildScanReportHtml(report)], { type: 'text/html' }), 'text/html');
        rows.push({
          workspace_id: entry.workspaceId,
          id: run.runId,
          origin: run.origin,
          target: run.sanitizedTarget,
          mode: run.mode,
          status: run.status,
          started_at: new Date(run.startedAt).toISOString(),
          finished_at: run.finishedAt ? new Date(run.finishedAt).toISOString() : null,
          summary: report.summary,
          issue_count: report.issues.length,
          report_path: paths.json,
          report_html_path: paths.html,
          deleted_at: null,
        });
      }
      await client.upsert('scan_reports', rows);
      return [];
    },
    async applyRemote() {},
  };
}

export function settingsAdapters(afterApply: () => Promise<void>): TableAdapter[] {
  return [settingAdapter('environments', afterApply), settingAdapter('page_labels', afterApply), scanAdapter()];
}
