import Dexie, { type EntityTable, type Table } from 'dexie';
import type { ApiRun, ApiSuite } from '../apiRun/types';
import type { ScanRun } from '../scan/contracts';
import { sanitizeScanRun } from '../scan/redact';
import type { ManualRun, ManualSuite } from '../manual/types';
import type { RegressionRun, Suite } from '../regression/types';
import { snapshotRecording } from '../testcase/recording';
import type { TestCase } from '../testcase/types';
import type { OutboxEntry, SyncCursor } from '../backend/sync';
import type { SharedElement } from '../elements/types';
import type { ReusableBlock } from '../blocks/types';

/** An environment or page label shared by the open workspace (team vocabulary), kept per workspace. */
export interface SharedSetting {
  workspaceId: string;
  kind: 'environment' | 'page';
  id: string;
  value: { label: string; origin: string; entryRoute: string } | { name: string };
}
import type {
  ActionItem,
  CheckpointItem,
  RecordingRunSnapshot,
  RecordingSession,
  StoredVitalsEvent,
} from '../types/session';

class BhramastraDatabase extends Dexie {
  sessions!: EntityTable<RecordingSession, 'id'>;
  actions!: EntityTable<ActionItem, 'id'>;
  checkpoints!: EntityTable<CheckpointItem, 'id'>;
  scanRuns!: EntityTable<ScanRun, 'runId'>;
  vitalsEvents!: EntityTable<StoredVitalsEvent, 'id'>;
  sessionRuns!: EntityTable<RecordingRunSnapshot, 'id'>;
  testCases!: EntityTable<TestCase, 'id'>;
  suites!: EntityTable<Suite, 'id'>;
  regressionRuns!: EntityTable<RegressionRun, 'id'>;
  manualSuites!: EntityTable<ManualSuite, 'id'>;
  manualRuns!: EntityTable<ManualRun, 'id'>;
  outbox!: EntityTable<OutboxEntry, 'seq'>;
  syncCursors!: EntityTable<SyncCursor, 'key'>;
  sharedSettings!: Table<SharedSetting, [string, string, string]>;
  elements!: EntityTable<SharedElement, 'id'>;
  blocks!: EntityTable<ReusableBlock, 'id'>;
  apiSuites!: EntityTable<ApiSuite, 'id'>;
  apiRuns!: EntityTable<ApiRun, 'id'>;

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
    this.version(4).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
      vitalsEvents: 'id, sessionId, timestamp',
      sessionRuns: 'id, targetId, startedAt, stoppedAt',
    });
    this.version(5).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
      vitalsEvents: 'id, sessionId, timestamp',
      sessionRuns: 'id, targetId, startedAt, stoppedAt',
      testCases: 'id, sessionId, status, generatedAt',
    });
    this.version(6)
      .stores({
        sessions: 'id, startedAt, status, targetId',
        actions: 'id, sessionId, step, timestamp, kind',
        checkpoints: 'id, sessionId, createdAt, status',
        scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
        vitalsEvents: 'id, sessionId, timestamp',
        sessionRuns: 'id, targetId, startedAt, stoppedAt',
        testCases: 'id, sessionId, status, generatedAt',
        suites: 'id, createdAt',
        regressionRuns: 'id, suiteId, startedAt',
      })
      // Test cases authorized before this version have no recording copy yet. Copy it from the saved
      // run history while it still exists; the ones whose recording already rolled out stay un-runnable.
      .upgrade(async (transaction) => {
        const runs = transaction.table<RecordingRunSnapshot, string>('sessionRuns');
        const cases = transaction.table<TestCase, string>('testCases');
        for (const tc of await cases.toArray()) {
          if (tc.status !== 'approved' || tc.recording) continue;
          const run = await runs.get(tc.sessionId);
          if (run) await cases.put({ ...tc, recording: snapshotRecording(run.session, run.actions, run.checkpoints) });
        }
      });
    // Manual suites and their runs. Nothing to migrate: the tables start empty.
    this.version(7).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
      vitalsEvents: 'id, sessionId, timestamp',
      sessionRuns: 'id, targetId, startedAt, stoppedAt',
      testCases: 'id, sessionId, status, generatedAt',
      suites: 'id, createdAt',
      regressionRuns: 'id, suiteId, startedAt',
      manualSuites: 'id, createdAt',
      manualRuns: 'id, suiteId, startedAt',
    });
    // Team sync: changes waiting to be sent to the workspace, and how far each table was pulled.
    this.version(8).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
      vitalsEvents: 'id, sessionId, timestamp',
      sessionRuns: 'id, targetId, startedAt, stoppedAt',
      testCases: 'id, sessionId, status, generatedAt, workspaceId',
      suites: 'id, createdAt',
      regressionRuns: 'id, suiteId, startedAt',
      manualSuites: 'id, createdAt',
      manualRuns: 'id, suiteId, startedAt',
      outbox: '++seq, workspaceId, [table+key]',
      syncCursors: 'key',
    });
    // Environments and page labels shared by a workspace.
    this.version(9).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
      vitalsEvents: 'id, sessionId, timestamp',
      sessionRuns: 'id, targetId, startedAt, stoppedAt',
      testCases: 'id, sessionId, status, generatedAt, workspaceId',
      suites: 'id, createdAt',
      regressionRuns: 'id, suiteId, startedAt',
      manualSuites: 'id, createdAt',
      manualRuns: 'id, suiteId, startedAt',
      outbox: '++seq, workspaceId, [table+key]',
      syncCursors: 'key',
      sharedSettings: '[workspaceId+kind+id], workspaceId',
    });
    // The shared element library. Nothing to migrate: test cases link their elements when loaded.
    this.version(10).stores({
      sessions: 'id, startedAt, status, targetId',
      actions: 'id, sessionId, step, timestamp, kind',
      checkpoints: 'id, sessionId, createdAt, status',
      scanRuns: 'runId, requestId, windowId, mode, status, startedAt, updatedAt',
      vitalsEvents: 'id, sessionId, timestamp',
      sessionRuns: 'id, targetId, startedAt, stoppedAt',
      testCases: 'id, sessionId, status, generatedAt, workspaceId',
      suites: 'id, createdAt',
      regressionRuns: 'id, suiteId, startedAt',
      manualSuites: 'id, createdAt',
      manualRuns: 'id, suiteId, startedAt',
      outbox: '++seq, workspaceId, [table+key]',
      syncCursors: 'key',
      sharedSettings: '[workspaceId+kind+id], workspaceId',
      elements: 'id, origin, workspaceId',
    });
    // Reusable blocks (src/blocks). Only the new table is declared, so it merges with other versions that add tables.
    this.version(11).stores({
      blocks: 'id, updatedAt, workspaceId',
    });
    // Automated API suites and their runs (src/apiRun). New tables only.
    this.version(12).stores({
      apiSuites: 'id, createdAt',
      apiRuns: 'id, suiteId, startedAt',
    });
  }
}

export const db = new BhramastraDatabase();

export async function clearSessionDatabase(): Promise<void> {
  await db.transaction(
    'rw',
    db.sessions,
    db.actions,
    db.checkpoints,
    db.vitalsEvents,
    async () => {
      await db.sessions.clear();
      await db.actions.clear();
      await db.checkpoints.clear();
      await db.vitalsEvents.clear();
    }
  );
}

export async function saveSessionRunSnapshot(
  snapshot: RecordingRunSnapshot
): Promise<void> {
  await db.sessionRuns.put(snapshot);
  const all = await db.sessionRuns.orderBy('startedAt').reverse().toArray();
  if (all.length > 25) {
    const staleIds = all.slice(25).map((r) => r.id);
    await db.sessionRuns.bulkDelete(staleIds);
  }
}

export async function listSessionRunSnapshots(): Promise<RecordingRunSnapshot[]> {
  return db.sessionRuns.orderBy('startedAt').reverse().toArray();
}

export async function clearSessionRunsHistory(): Promise<void> {
  await db.sessionRuns.clear();
}

export async function clearScanDatabase(): Promise<void> {
  await db.scanRuns.clear();
}

/** Wipe every table this extension owns. Used by "Delete all data". */
export async function clearAllDatabases(): Promise<void> {
  await db.transaction(
    'rw',
    [db.sessions, db.actions, db.checkpoints, db.vitalsEvents, db.sessionRuns, db.scanRuns, db.testCases, db.suites, db.regressionRuns, db.manualSuites, db.manualRuns, db.outbox, db.syncCursors, db.sharedSettings, db.elements, db.blocks, db.apiSuites, db.apiRuns],
    async () => {
      await Promise.all([
        db.sessions.clear(),
        db.actions.clear(),
        db.checkpoints.clear(),
        db.vitalsEvents.clear(),
        db.sessionRuns.clear(),
        db.scanRuns.clear(),
        db.testCases.clear(),
        db.suites.clear(),
        db.regressionRuns.clear(),
        db.manualSuites.clear(),
        db.manualRuns.clear(),
        db.outbox.clear(),
        db.syncCursors.clear(),
        db.sharedSettings.clear(),
        db.elements.clear(),
        db.blocks.clear(),
        db.apiSuites.clear(),
        db.apiRuns.clear(),
      ]);
    }
  );
}
