import Dexie, { type EntityTable } from 'dexie';
import type { ScanRun } from '../scan/contracts';
import { sanitizeScanRun } from '../scan/redact';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

class BhramastraDatabase extends Dexie {
  sessions!: EntityTable<RecordingSession, 'id'>;
  actions!: EntityTable<ActionItem, 'id'>;
  checkpoints!: EntityTable<CheckpointItem, 'id'>;
  scanRuns!: EntityTable<ScanRun, 'runId'>;

  constructor() {
    super('bhramastra_panel_db');
    this.version(1).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
    });
    this.version(2).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
    });
    this.version(3).upgrade((transaction) =>
      transaction.table<ScanRun, string>('scanRuns').toCollection().modify((run, context) => {
        context.value = sanitizeScanRun(run);
      })
    );
  }
}

export const db = new BhramastraDatabase();

export async function clearSessionDatabase(): Promise<void> {
  await db.transaction('rw', db.sessions, db.actions, db.checkpoints, async () => {
    await db.sessions.clear();
    await db.actions.clear();
    await db.checkpoints.clear();
  });
}

export async function clearScanDatabase(): Promise<void> {
  await db.scanRuns.clear();
}
