import type { EntityTable } from 'dexie';
import type { ManualRun, ManualSuite } from '../manual/types';
import { redactResult, redactSensitiveText } from '../regression/redact';
import type { RegressionResult, RegressionRun, Suite } from '../regression/types';
import { db } from '../storage/db';
import { enqueueShared, shareTarget } from './shareTarget';
import type { OutboxEntry, Row, SyncClient, SyncTable, TableAdapter } from './sync';

/**
 * Suites, manual suites and runs: plain records shared per workspace. A change made while a workspace is open is
 * tagged with it and queued as an upsert; a delete as a tombstone. Who and when are filled in by the database.
 */

type Shared = { id: string; workspaceId?: string };

interface RecordSpec<T extends Shared> {
  table: SyncTable;
  dexie: () => EntityTable<T, 'id'>;
  toRow: (record: T, workspaceId: string) => Row;
  fromRow: (row: Row, local: T | undefined) => T;
}

const iso = (ms: number | undefined) => (ms === undefined ? null : new Date(ms).toISOString());
const ms = (value: unknown) => (typeof value === 'string' ? Date.parse(value) : undefined);

export const suiteSpec: RecordSpec<Suite> = {
  table: 'suites',
  dexie: () => db.suites,
  toRow: (s, ws) => ({ workspace_id: ws, id: s.id, name: s.name, base_url: s.baseUrl, items: s.items, login: s.login ?? null }),
  fromRow: (r, local) => ({
    id: String(r.id),
    name: String(r.name ?? ''),
    baseUrl: String(r.base_url ?? ''),
    items: (r.items ?? []) as Suite['items'],
    ...(r.login ? { login: r.login as Suite['login'] } : {}),
    // The saved login state lives in this computer's companion.
    ...(local?.authProfile ? { authProfile: local.authProfile } : {}),
    createdAt: local?.createdAt ?? ms(r.created_at) ?? Date.now(),
    workspaceId: String(r.workspace_id),
  }),
};

export const manualSuiteSpec: RecordSpec<ManualSuite> = {
  table: 'manual_suites',
  dexie: () => db.manualSuites,
  toRow: (s, ws) => ({ workspace_id: ws, id: s.id, name: s.name, test_case_ids: s.testCaseIds }),
  fromRow: (r, local) => ({
    id: String(r.id),
    name: String(r.name ?? ''),
    testCaseIds: (r.test_case_ids ?? []) as string[],
    createdAt: local?.createdAt ?? ms(r.created_at) ?? Date.now(),
    workspaceId: String(r.workspace_id),
  }),
};

export const manualRunSpec: RecordSpec<ManualRun> = {
  table: 'manual_runs',
  dexie: () => db.manualRuns,
  toRow: (run, ws) => ({
    workspace_id: ws,
    id: run.id,
    suite_id: run.suiteId,
    suite_name: run.suiteName,
    started_at: iso(run.startedAt),
    finished_at: iso(run.finishedAt),
    results: run.results.map((r) => ({ ...r, ...(r.note ? { note: redactSensitiveText(r.note) } : {}) })),
  }),
  fromRow: (r) => ({
    id: String(r.id),
    suiteId: String(r.suite_id),
    suiteName: String(r.suite_name ?? ''),
    // The account that ran it, as the database recorded it.
    tester: String(r.tester_name ?? ''),
    startedAt: ms(r.started_at) ?? 0,
    ...(r.finished_at ? { finishedAt: ms(r.finished_at) } : {}),
    results: (r.results ?? []) as ManualRun['results'],
    workspaceId: String(r.workspace_id),
  }),
};

/** Only failure screenshots that reached the bucket travel; traces, videos and context files stay on this computer. */
function sharedResult(result: RegressionResult): RegressionResult {
  return { ...redactResult(result), artifacts: result.artifacts.filter((a) => a.kind === 'screenshot' && a.remotePath) };
}

export const regressionRunSpec: RecordSpec<RegressionRun> = {
  table: 'regression_runs',
  dexie: () => db.regressionRuns,
  toRow: (run, ws) => {
    const results = run.results.map(sharedResult);
    return {
      workspace_id: ws,
      id: run.id,
      suite_id: run.suiteId,
      started_at: iso(run.startedAt),
      duration_ms: Math.round(run.durationMs),
      base_url: redactSensitiveText(run.baseUrl),
      outcome: run.outcome,
      summary: run.summary,
      results,
      error_message: run.errorMessage ? redactSensitiveText(run.errorMessage) : null,
      screenshot_paths: results.flatMap((r) => r.artifacts.map((a) => a.remotePath!)),
    };
  },
  fromRow: (r, local) => ({
    // A run made on this computer keeps its local artifact paths (the companion still has the files).
    ...(local ?? {}),
    id: String(r.id),
    suiteId: String(r.suite_id),
    startedAt: ms(r.started_at) ?? 0,
    durationMs: Number(r.duration_ms ?? 0),
    baseUrl: String(r.base_url ?? ''),
    outcome: r.outcome as RegressionRun['outcome'],
    summary: r.summary as RegressionRun['summary'],
    results: local?.results ?? ((r.results ?? []) as RegressionResult[]),
    ...(r.error_message ? { errorMessage: String(r.error_message) } : {}),
    workspaceId: String(r.workspace_id),
  }),
};

export const SPECS = { suites: suiteSpec, manual_suites: manualSuiteSpec, manual_runs: manualRunSpec, regression_runs: regressionRunSpec } as const;
type SpecTable = keyof typeof SPECS;
type RecordOf<K extends SpecTable> = (typeof SPECS)[K] extends RecordSpec<infer T> ? T : never;

/** Shown here: records of this computer only, and shared records of the open workspace. */
export function visibleHere<T extends Shared>(record: T): boolean {
  return !record.workspaceId || record.workspaceId === shareTarget()?.workspaceId;
}

/** The record as it should be stored: tagged with the open workspace when one is open and it has none yet. */
export function tagForWorkspace<T extends Shared>(record: T): T {
  const target = shareTarget();
  return target && !record.workspaceId ? { ...record, workspaceId: target.workspaceId } : record;
}

/** Queue a change for the workspace the record belongs to, if that workspace is open. */
export async function shareRecord<K extends SpecTable>(table: K, record: RecordOf<K>, deleted = false): Promise<void> {
  const target = shareTarget();
  if (!target || !record.workspaceId || record.workspaceId !== target.workspaceId) return;
  await enqueueShared({ table, key: record.id, workspaceId: record.workspaceId, op: deleted ? 'tombstone' : 'upsert', payload: record });
}

export interface RecordSyncHooks {
  /** Shared records changed: reload what the panel shows. */
  afterApply: () => Promise<void>;
  /** A failure screenshot of a run made on this computer, from the companion. Null when it is gone. */
  fetchArtifact?: (runId: string, path: string) => Promise<Blob | null>;
}

async function uploadScreenshots(client: SyncClient, entry: OutboxEntry, run: RegressionRun, fetchArtifact: RecordSyncHooks['fetchArtifact']): Promise<RegressionRun> {
  if (!fetchArtifact) return run;
  const results: RegressionResult[] = [];
  for (const result of run.results) {
    const artifacts = [];
    for (const a of result.artifacts) {
      if (a.kind !== 'screenshot' || a.remotePath) {
        artifacts.push(a);
        continue;
      }
      const blob = await fetchArtifact(run.id, a.path).catch(() => null);
      if (!blob) {
        artifacts.push(a);
        continue;
      }
      const name = a.path.split('/').pop()!.replace(/[^A-Za-z0-9._-]/g, '_');
      const remotePath = `${entry.workspaceId}/runs/${run.id.replace(/[^A-Za-z0-9._-]/g, '_')}/${a.attempt}-${name}`;
      await client.upload(remotePath, blob, blob.type || 'image/png');
      artifacts.push({ ...a, remotePath });
    }
    results.push({ ...result, artifacts });
  }
  const next = { ...run, results };
  // Remember where the copies are, so a retry does not upload them again.
  if (await db.regressionRuns.get(run.id)) await db.regressionRuns.update(run.id, { results });
  return next;
}

function recordAdapter<T extends Shared>(spec: RecordSpec<T>, hooks: RecordSyncHooks): TableAdapter {
  return {
    table: spec.table,

    async pushBatch(client, entries) {
      const rows: Row[] = [];
      for (const entry of entries) {
        let record = entry.payload as T;
        if (spec.table === 'regression_runs' && entry.op === 'upsert') {
          record = (await uploadScreenshots(client, entry, record as unknown as RegressionRun, hooks.fetchArtifact)) as unknown as T;
        }
        const row = spec.toRow(record, entry.workspaceId);
        rows.push(entry.op === 'tombstone' ? { ...row, deleted_at: new Date().toISOString() } : { ...row, deleted_at: null });
      }
      return client.upsert(spec.table, rows);
    },

    async applyRemote(rows, ctx) {
      // Every shared table is keyed by a string id.
      const table = spec.dexie() as unknown as { get(id: string): Promise<T | undefined>; delete(id: string): Promise<void>; put(r: T): Promise<unknown> };
      let changed = false;
      for (const row of rows) {
        const id = String(row.id);
        if (ctx.pending.has(id)) continue;
        const local = await table.get(id);
        if (local?.workspaceId && local.workspaceId !== ctx.workspaceId) continue;
        if (row.deleted_at) {
          if (local) {
            await table.delete(id);
            changed = true;
          }
          continue;
        }
        await table.put(spec.fromRow(row, local));
        changed = true;
      }
      if (changed) await hooks.afterApply();
    },

    async onRejected() {
      // The workspace refused (for example a run someone else made): fetch its copy again.
      await hooks.afterApply();
    },
  };
}

export function recordAdapters(hooks: RecordSyncHooks): TableAdapter[] {
  return [
    recordAdapter(suiteSpec, hooks),
    recordAdapter(manualSuiteSpec, hooks),
    recordAdapter(manualRunSpec, hooks),
    recordAdapter(regressionRunSpec, hooks),
  ];
}
