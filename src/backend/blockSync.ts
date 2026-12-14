import type { ReusableBlock } from '../blocks/types';
import { db } from '../storage/db';
import type { TestCaseRecording, TestCaseStep } from '../testcase/types';
import { redactRecordingForUpload, redactTestCaseForUpload } from './redactForUpload';
import { enqueueShared, shareTarget } from './shareTarget';
import type { OutboxEntry, Row, SyncClient, TableAdapter } from './sync';
import { INLINE_RECORDING_LIMIT } from './testCaseSync';

/**
 * Reusable blocks shared per workspace (`public.reusable_blocks`). A plain shared record like a suite: any member
 * changes it, last write wins, a delete is a tombstone. What leaves the computer goes through the same redaction
 * as a submitted test case; a large recording goes to the workspace bucket first, as a test case's does.
 *
 * `revision` is the block's own edit time. When a row comes back with the revision this computer last wrote, the
 * local (unredacted) copy is kept, so the author does not lose typed values to their own redacted upload.
 */

/**
 * A file name the bucket accepts, whatever characters the id has. One file per revision: only the uploader may
 * replace a file, so a fixed name would stop a teammate's edit of a large block from ever syncing.
 */
export function blockRecordingPath(workspaceId: string, id: string, revision: number): string {
  return `${workspaceId}/blocks/${id.replace(/[^A-Za-z0-9._-]/g, '_')}-${revision}.json`;
}

const ms = (iso: unknown): number | undefined => (typeof iso === 'string' ? Date.parse(iso) : undefined);
const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** The block as it travels: redacted name, steps and recording. */
export function redactBlockForUpload(block: ReusableBlock): { name: string; steps: TestCaseStep[]; recording: TestCaseRecording } {
  const wire = redactTestCaseForUpload(
    { id: block.id, sessionId: block.id, title: block.name, objective: '', preconditions: '', steps: block.steps, status: 'draft', generatedAt: block.updatedAt },
    block.recording
  );
  return { name: wire.title, steps: wire.steps, recording: redactRecordingForUpload(block.recording) };
}

/** The row for a block. The recording is inline here; pushBatch moves a large one to the bucket. */
export function blockToRow(block: ReusableBlock, workspaceId: string): Row {
  const { name, steps, recording } = redactBlockForUpload(block);
  return { workspace_id: workspaceId, id: block.id, name, steps, recording, recording_path: null, revision: block.updatedAt };
}

/** The local copy after a server row arrives. */
export function mergeRemoteBlock(local: ReusableBlock | undefined, row: Row): ReusableBlock {
  const revision = Number(row.revision ?? 0);
  const mine = !!local && local.updatedAt === revision;
  const recording = mine ? local!.recording : ((row.recording as TestCaseRecording | null) ?? undefined);
  return {
    id: String(row.id),
    name: mine ? local!.name : String(row.name ?? ''),
    steps: mine ? local!.steps : ((Array.isArray(row.steps) ? row.steps : []) as TestCaseStep[]),
    // A block whose recording is still a file keeps an empty one until it is downloaded.
    recording: recording ?? local?.recording ?? emptyRecording(String(row.id)),
    updatedAt: revision || ms(row.updated_at) || 0,
    workspaceId: String(row.workspace_id),
    ...(str(row.created_by) ? { createdBy: str(row.created_by) } : local?.createdBy ? { createdBy: local.createdBy } : {}),
    ...(str(row.updated_at) ? { remoteUpdatedAt: str(row.updated_at) } : {}),
    ...(!recording && str(row.recording_path) ? { recordingPath: str(row.recording_path) } : {}),
  };
}

function emptyRecording(id: string): TestCaseRecording {
  return {
    session: { id, targetId: '', targetLabel: '', origin: '', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: null, segments: [], gaps: [] } as unknown as TestCaseRecording['session'],
    actions: [],
    checkpoints: [],
  };
}

/** Queue a change for the workspace the block belongs to, if that workspace is open. */
export async function shareBlock(block: ReusableBlock, deleted = false): Promise<void> {
  const target = shareTarget();
  if (!target || !block.workspaceId || block.workspaceId !== target.workspaceId) return;
  await enqueueShared({ table: 'reusable_blocks', key: block.id, workspaceId: block.workspaceId, op: deleted ? 'tombstone' : 'upsert', payload: block });
}

/**
 * Before a test case goes to a workspace, the blocks it runs go with it: a reviewer or teammate must see the same
 * steps. Returns why it cannot, or null when every block is shared (or queued to be).
 */
export async function shareBlocksFor(blockIds: readonly string[], workspaceId: string): Promise<string | null> {
  for (const id of new Set(blockIds)) {
    const block = await db.blocks.get(id);
    if (!block) return 'A block this test case uses is not on this computer. Remove it or add the block again.';
    if (block.workspaceId && block.workspaceId !== workspaceId) return `The block "${block.name}" belongs to another workspace.`;
    if (block.workspaceId) continue; // Already shared; its own edits are queued when they happen.
    const author = block.createdBy ?? shareTarget()?.userId;
    const tagged = { ...block, workspaceId, ...(author ? { createdBy: author } : {}) };
    await db.blocks.put(tagged);
    await shareBlock(tagged);
  }
  return null;
}

async function rowFor(client: SyncClient, entry: OutboxEntry): Promise<Row> {
  const block = entry.payload as ReusableBlock;
  if (entry.op === 'tombstone') {
    return { workspace_id: entry.workspaceId, id: block.id, name: block.name || 'Deleted block', steps: [], recording: null, recording_path: null, revision: block.updatedAt, deleted_at: new Date().toISOString() };
  }
  const row: Row = { ...blockToRow(block, entry.workspaceId), deleted_at: null };
  const json = JSON.stringify(row.recording);
  if (json.length <= INLINE_RECORDING_LIMIT) return row;
  const path = blockRecordingPath(entry.workspaceId, block.id, block.updatedAt);
  await client.upload(path, new Blob([json], { type: 'application/json' }), 'application/json');
  return { ...row, recording: null, recording_path: path };
}

async function downloadRecording(client: SyncClient, path: string): Promise<TestCaseRecording | undefined> {
  try {
    return JSON.parse(await (await client.download(path)).text()) as TestCaseRecording;
  } catch {
    return undefined; // Kept as recordingPath; fetched again on a later pull.
  }
}

export interface BlockSyncHooks {
  /** Blocks changed here: reload what the panel shows. */
  afterApply: () => Promise<void>;
  /** The workspace refused a change (for example deleting a block a shared test case uses). */
  onRejected?: (blockId: string, op: string, message: string) => Promise<void> | void;
}

export function blockAdapter(hooks: BlockSyncHooks): TableAdapter {
  return {
    table: 'reusable_blocks',

    async pushBatch(client, entries) {
      const rows: Row[] = [];
      for (const entry of entries) rows.push(await rowFor(client, entry));
      return client.upsert('reusable_blocks', rows);
    },

    async applyRemote(rows, ctx) {
      let changed = false;
      for (const row of rows) {
        const id = String(row.id);
        if (ctx.pending.has(id)) continue;
        const local = await db.blocks.get(id);
        if (local?.workspaceId && local.workspaceId !== ctx.workspaceId) continue;
        if (row.deleted_at) {
          if (local) {
            await db.blocks.delete(id);
            changed = true;
          }
          continue;
        }
        if (local?.remoteUpdatedAt && local.remoteUpdatedAt === row.updated_at && !local.recordingPath) continue;
        const next = mergeRemoteBlock(local, row);
        if (next.recordingPath) {
          const recording = await downloadRecording(ctx.client, next.recordingPath);
          if (recording) Object.assign(next, { recording, recordingPath: undefined });
        }
        await db.blocks.put(next);
        changed = true;
      }
      if (changed) await hooks.afterApply();
    },

    async onRejected(entry, message) {
      await hooks.afterApply();
      await hooks.onRejected?.(entry.key, entry.op, message);
    },
  };
}
