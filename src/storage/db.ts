import Dexie, { type EntityTable } from 'dexie';
import type { ActionItem, CheckpointItem, RecordingSession } from '../types/session';

class BhramastraDatabase extends Dexie {
  sessions!: EntityTable<RecordingSession, 'id'>;
  actions!: EntityTable<ActionItem, 'id'>;
  checkpoints!: EntityTable<CheckpointItem, 'id'>;

  constructor() {
    super('bhramastra_panel_db');
    this.version(1).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
    });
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
